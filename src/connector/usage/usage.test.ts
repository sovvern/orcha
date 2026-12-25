import { appendFile, mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createUsageReader } from "./index";

const WINDOWS = process.platform === "win32";
const SHOP = WINDOWS ? "C:\\work\\shop-app" : "/work/shop-app";
/** Encodes to the same name as SHOP. */
const TWIN = WINDOWS ? "C:\\work\\shop\\app" : "/work/shop/app";
const NOW = new Date(2026, 2, 10, 15, 0);
const TODAY = new Date(2026, 2, 10, 0, 0, 1).toISOString();
const YESTERDAY = new Date(2026, 2, 9, 23, 59, 59).toISOString();

const nameOf = (folder: string) => folder.replace(/[^a-zA-Z0-9]/g, "-");
const line = (record: object) => `${JSON.stringify(record)}\n`;
const user = (cwd: string, text = "hello") => line({ type: "user", cwd, message: { role: "user", content: text } });
const answer = (id: string, output: number, extra: { at?: string; cwd?: string; model?: string; text?: string } = {}) =>
  line({
    type: "assistant",
    cwd: extra.cwd ?? SHOP,
    timestamp: extra.at ?? TODAY,
    message: {
      id,
      model: extra.model ?? "a-model",
      content: [{ type: "text", text: extra.text ?? "ok" }],
      usage: { input_tokens: 1, cache_creation_input_tokens: 10, cache_read_input_tokens: 1000, output_tokens: output },
    },
  });

let logs: string;
beforeEach(async () => {
  logs = await mkdtemp(join(tmpdir(), "orcha-usage-"));
});
afterEach(() => rm(logs, { recursive: true, force: true }));

async function write(folder: string, file: string, text: string | Buffer): Promise<string> {
  const path = join(logs, nameOf(folder), file);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
  return path;
}
const request = (folder = SHOP) => ({ own: new Map([["a", folder]]), folders: [folder] });

describe("usage reader", () => {
  it("leaves out agents without logs and has no total", async () => {
    const nothing = { tokens: new Map(), today: null, partial: false };
    expect(await createUsageReader(logs).read(request(), NOW)).toEqual(nothing);
    expect(await createUsageReader(join(logs, "missing")).read(request(), NOW)).toEqual(nothing);
  });

  it("counts an id once with the largest value of each field, also across files", async () => {
    await write(SHOP, "one.jsonl", user(SHOP) + answer("m1", 5) + answer("m1", 50) + answer("m1", 20) + answer("m2", 7));
    await write(SHOP, "two.jsonl", user(SHOP) + answer("m1", 60));
    const result = await createUsageReader(logs).read(request(), NOW);
    expect(result.tokens.get("a")).toEqual({ fresh: 71 + 18, cacheRead: 2000 });
    expect(result.today).toEqual({ fresh: 89, cacheRead: 2000 });
    expect(result.partial).toBe(false);
  });

  it("ignores synthetic records, records without usage, and usage quoted in text", async () => {
    await write(SHOP, "one.jsonl",
      user(SHOP, answer("quoted", 99)) + answer("m1", 5) + answer("fake", 99, { model: "<synthetic>" }) +
      line({ type: "assistant", message: { id: "m3", content: [] } }) +
      line({ type: "user", toolUseResult: { role: "assistant", usage: { input_tokens: 99 } } }));
    expect((await createUsageReader(logs).read(request(), NOW)).tokens.get("a")).toEqual({ fresh: 16, cacheRead: 1000 });
  });

  it("only puts today's answers in the total, by when they were first seen", async () => {
    await write(SHOP, "one.jsonl", user(SHOP) + answer("m1", 5, { at: YESTERDAY }) + answer("m1", 9, { at: TODAY }));
    const reader = createUsageReader(logs);
    const first = await reader.read(request(), NOW);
    expect(first.tokens.get("a")).toEqual({ fresh: 20, cacheRead: 1000 });
    expect(first.today).toEqual({ fresh: 0, cacheRead: 0 });
    await write(SHOP, "two.jsonl", user(SHOP) + answer("m2", 5));
    expect((await reader.read(request(), NOW)).today).toEqual({ fresh: 16, cacheRead: 1000 });
    expect((await reader.read(request(), new Date(2026, 2, 11))).today).toEqual({ fresh: 0, cacheRead: 0 });
  });

  it("counts what is appended, and half a line only once it is complete", async () => {
    const path = await write(SHOP, "one.jsonl", user(SHOP) + answer("m1", 5));
    const reader = createUsageReader(logs);
    await reader.read(request(), NOW);

    const next = Buffer.from(answer("m2-é😀", 7, { text: "😀 naïve" }));
    const split = next.indexOf(Buffer.from("😀")) + 2;
    await appendFile(path, next.subarray(0, split));
    expect((await reader.read(request(), NOW)).tokens.get("a")!.fresh).toBe(16);
    await appendFile(path, next.subarray(split));
    // The same id written whole elsewhere must match, so the characters survived.
    await write(SHOP, "two.jsonl", Buffer.concat([Buffer.from(user(SHOP)), next]));
    const result = await reader.read(request(), NOW);
    expect(result.tokens.get("a")).toEqual({ fresh: 16 + 18, cacheRead: 2000 });
    expect(result.partial).toBe(false);
  });

  it("handles lines longer than one chunk", async () => {
    await write(SHOP, "one.jsonl", user(SHOP, "é".repeat(1_500_000)) + answer("m1", 5, { text: "é".repeat(800_000) }) + answer("m2", 5));
    expect((await createUsageReader(logs).read(request(), NOW)).tokens.get("a")!.fresh).toBe(32);
  });

  it("starts a file again when it shrank or was replaced", async () => {
    const path = await write(SHOP, "one.jsonl", user(SHOP) + answer("m1", 5) + answer("m2", 5));
    const reader = createUsageReader(logs);
    await reader.read(request(), NOW);
    await writeFile(path, user(SHOP) + answer("m3", 8));
    expect((await reader.read(request(), NOW)).tokens.get("a")!.fresh).toBe(19);
    await writeFile(`${path}.new`, user(SHOP) + answer("m4", 1) + answer("m5", 1) + answer("m6", 1));
    await rename(`${path}.new`, path);
    expect((await reader.read(request(), NOW)).tokens.get("a")!.fresh).toBe(36);
  });

  it("tells folders with the same encoded name apart, and keeps a session where it started", async () => {
    await write(SHOP, "one.jsonl", line({ type: "title" }) + user(SHOP) + answer("m1", 5, { cwd: TWIN }));
    await write(TWIN, "two.jsonl", user(TWIN) + answer("m2", 6, { cwd: TWIN }));
    const result = await createUsageReader(logs).read({ own: new Map([["a", SHOP], ["b", TWIN]]), folders: [SHOP] }, NOW);
    expect(result.tokens.get("a")!.fresh).toBe(16);
    expect(result.tokens.get("b")!.fresh).toBe(17);
    expect(result.today!.fresh).toBe(16);
  });

  it("counts subagents towards their session, even when they start elsewhere", async () => {
    await write(SHOP, "one.jsonl", user(SHOP) + answer("m1", 5));
    await write(SHOP, "one/subagents/agent-x.jsonl", user(join(SHOP, "src")) + answer("m2", 6, { cwd: join(SHOP, "src") }));
    expect((await createUsageReader(logs).read(request(), NOW)).tokens.get("a")!.fresh).toBe(33);
  });

  it("finds very long folder names that were cut", async () => {
    const long = `${SHOP}${"-deep".repeat(60)}`;
    await mkdir(join(logs, `${nameOf(long).slice(0, 200)}-h4sh`));
    await writeFile(join(logs, `${nameOf(long).slice(0, 200)}-h4sh`, "one.jsonl"), user(long) + answer("m1", 5, { cwd: long }));
    const result = await createUsageReader(logs).read({ own: new Map([["a", long], ["b", `${long}-other`]]), folders: [long] }, NOW);
    expect([...result.tokens.keys()]).toEqual(["a"]);
  });

  it.runIf(WINDOWS)("ignores case and slash direction on Windows", async () => {
    await write(SHOP, "one.jsonl", user(SHOP) + answer("m1", 5));
    expect((await createUsageReader(logs).read(request("c:/Work/Shop-App/"), NOW)).tokens.has("a")).toBe(true);
  });

  it("survives a bad line and says the total may be too low", async () => {
    await write(SHOP, "one.jsonl", `${user(SHOP)}{"type":"assistant","message":{"usage":{\nnot json\n${answer("m1", 5)}`);
    const result = await createUsageReader(logs).read(request(), NOW);
    expect(result.tokens.get("a")!.fresh).toBe(16);
    expect(result.partial).toBe(true);
  });

  it("gives overlapping calls the same answer", async () => {
    await write(SHOP, "one.jsonl", user(SHOP) + answer("m1", 5) + answer("m2", 5));
    const reader = createUsageReader(logs);
    const results = await Promise.all([1, 2, 3].map(() => reader.read(request(), NOW)));
    for (const result of results) expect(result.tokens.get("a")!.fresh).toBe(32);
  });
});
