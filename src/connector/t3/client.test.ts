import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ConnectionState, Snapshot } from "../../shared/contract";
import { createT3Client, pauseAfter, type T3Client } from "./client";
import { type FakeT3, item, startFakeT3, thread } from "./fakeT3";
import { findT3, NOT_RUNNING } from "./runtime";
import { createTokenStore, orchaFolder } from "./tokenStore";

// The pause between looks grows on a busy computer.
vi.setConfig({ testTimeout: 20_000 });

let fake: FakeT3;
let folder: string;
let client: T3Client;
let states: ConnectionState[];
let running: boolean;
const usage = { read: vi.fn(async () => ({ tokens: new Map([["lead", { fresh: 5, cacheRead: 7 }]]), today: { fresh: 9, cacheRead: 9 }, partial: false })) };
const git = { changes: vi.fn(async () => []), diff: vi.fn(async () => ({ path: "a", lines: [], truncated: false })) };

const create = () =>
  createT3Client({
    findT3: async () => {
      if (!running) throw new Error(NOT_RUNNING);
      return fake.origin;
    },
    store: createTokenStore(folder),
    usage,
    git,
    interval: 10,
  });
const state = () => states.at(-1)!;
const until = <Kind extends ConnectionState["kind"]>(kind: Kind) =>
  vi.waitFor(() => {
    expect(state().kind).toBe(kind);
    return state() as Extract<ConnectionState, { kind: Kind }>;
  }, 15_000);
const start = () => client.subscribe((next) => states.push(next));
const link = () =>
  vi.waitFor(() => {
    const now = state();
    if (now.kind !== "signed-out" || !now.signIn) throw new Error("no link yet");
    return now.signIn;
  });
async function connect(access: "read-only" | "messaging" = "messaging"): Promise<Snapshot> {
  start();
  await until("signed-out");
  await client.signIn(access);
  await fetch(fake.decide((await link()).url, true));
  const { snapshot } = await until("connected");
  // The map does not wait for the file.
  await vi.waitFor(async () => expect(fake.tokens).toContain((await createTokenStore(folder).load())?.token));
  return snapshot;
}

beforeEach(async () => {
  fake = await startFakeT3();
  fake.threads = [thread("lead"), thread("manager", { items: [item(0, { senderThreadId: "lead", createdBy: "agent" })] }), thread("worker", { parentThreadId: "manager", relationshipToParent: "subagent" })];
  folder = await mkdtemp(join(tmpdir(), "orcha-test-"));
  states = [];
  running = true;
  vi.clearAllMocks();
  client = create();
});
afterEach(async () => {
  client.close();
  await fake.close();
  await rm(folder, { recursive: true, force: true });
});

test("signs in, shows the whole team over several pages, and remembers the sign-in", async () => {
  const snapshot = await connect();
  expect(snapshot.access).toBe("messaging");
  expect(snapshot.agents.map(({ id, parentId, role }) => [id, parentId, role])).toEqual([
    ["lead", null, "lead"],
    ["manager", "lead", "manager"],
    ["worker", "manager", "worker"],
  ]);
  await vi.waitFor(() => expect((state() as { snapshot: Snapshot }).snapshot.agents[0]!.tokens).toEqual({ fresh: 5, cacheRead: 7 }));
  expect((state() as { snapshot: Snapshot }).snapshot.usage).toEqual({ today: { fresh: 9, cacheRead: 9 }, partial: false, limits: [] });

  const [token] = fake.tokens;
  expect(JSON.stringify(states)).not.toContain(token);
  client.close();
  client = create();
  states = [];
  start();
  await until("connected");
});

test("reads answers sent as an event stream", async () => {
  fake.stream = true;
  expect((await connect()).agents).toHaveLength(3);
});

test("stays read-only when either side wants that", async () => {
  expect((await connect("read-only")).access).toBe("read-only");
  await expect(client.sendMessage("lead", "Hi")).rejects.toThrow("read-only");
  await expect(client.answer("lead", "q", {})).rejects.toThrow("read-only");
  fake.scope = "orchestration:read";
  await client.signIn("messaging");
  await fetch(fake.decide((await link()).url, true));
  expect((await until("connected")).snapshot.access).toBe("read-only");
  expect(fake.calls.filter((call) => call.tool === "t3_thread_send")).toEqual([]);
});

test("a read-only sign-in asks for a code that cannot approve more", async () => {
  await client.signIn("read-only");
  start();
  expect((await link()).codeCommand).toMatch(/ auth pairing create --ttl 15m --scope orchestration:read$/);
});

test("ignores forged answers to the sign-in, then explains a refusal and offers a fresh link", async () => {
  start();
  await client.signIn("messaging");
  const first = await link();
  expect((await fetch(fake.decide(first.url, true, { state: "wrong" }))).status).toBe(400);
  expect((await fetch(fake.decide(first.url, true, { iss: "http://evil.example" }))).status).toBe(400);
  expect(state().kind).toBe("signed-out");
  expect(fake.tokens.size).toBe(0);
  await fetch(fake.decide(first.url, false));
  await vi.waitFor(async () => expect((await link()).problem).toBe("The sign-in was not approved."));
  expect((await link()).url).not.toBe(first.url);
  await fetch(fake.decide((await link()).url, true));
  await until("connected");
});

test("a code that T3 rejects does not sign in", async () => {
  start();
  await client.signIn("messaging");
  await fetch(fake.decide((await link()).url, true, { code: "invented" }));
  await vi.waitFor(async () => expect((await link()).problem).toContain("could not finish"));
  expect(await readdir(folder)).toEqual([]);
});

test("starting over closes the earlier sign-in address", async () => {
  start();
  await client.signIn("messaging");
  const first = await link();
  await client.signIn("messaging");
  await vi.waitFor(async () => expect((await link()).url).not.toBe(first.url));
  await expect(fetch(fake.decide(first.url, true))).rejects.toThrow();
});

test("signing in again replaces and revokes the earlier sign-in", async () => {
  await connect("read-only");
  const [old] = fake.tokens;
  await client.signIn("messaging");
  expect(fake.tokens.has(old!)).toBe(true);
  await fetch(fake.decide((await link()).url, true));
  expect((await until("connected")).snapshot.access).toBe("messaging");
  await vi.waitFor(() => expect(fake.revoked).toEqual([old]));
});

test("a sign-in that cannot start leaves the existing connection alone", async () => {
  await connect();
  running = false;
  await expect(client.signIn("messaging")).rejects.toThrow(NOT_RUNNING);
  await until("disconnected");
  running = true;
  await until("connected");
});

test("strange requests to the sign-in address are refused without harm", async () => {
  start();
  await client.signIn("messaging");
  const { url } = await link();
  const back = new URL(new URL(url).searchParams.get("redirect_uri")!);
  for (const path of ["//", `/callback?state=${encodeURIComponent("é".repeat(43))}`, "/callback"]) {
    const status = await new Promise((resolve, reject) => {
      request({ host: back.hostname, port: back.port, path }, (response) => resolve(response.resume().statusCode)).once("error", reject).end();
    });
    expect(status).toBeGreaterThanOrEqual(400);
  }
  await fetch(fake.decide(url, true));
  await until("connected");
});

test("a look at T3 under way when changing access does not replace the sign-in link", async () => {
  await connect("read-only");
  // The look ends, and plans the next one, while the link is being made.
  fake.delay = 20;
  fake.linkDelay = 200;
  const { length } = fake.calls;
  await vi.waitFor(() => expect(fake.calls.length).toBeGreaterThan(length), { interval: 2 });
  await client.signIn("messaging");
  const { url } = await link();
  await new Promise((resolve) => setTimeout(resolve, 700));
  expect((await link()).url).toBe(url);
  await client.cancelSignIn();
  fake.threads.push(thread("new"));
  await vi.waitFor(() => expect((state() as { snapshot: Snapshot }).snapshot.agents).toHaveLength(4), 4_000);
});

test("opening the page while the link is being made does not replace the link", async () => {
  const leave = start();
  await until("signed-out");
  await client.signIn("read-only");
  await fetch(fake.decide((await link()).url, true));
  await until("connected");
  leave();
  await new Promise((resolve) => setTimeout(resolve, 50));
  fake.delay = 30;
  const starting = client.signIn("messaging");
  start();
  await starting;
  const { url } = await link();
  await new Promise((resolve) => setTimeout(resolve, 250));
  expect((await link()).url).toBe(url);
});

test("a sign-in file that cannot be deleted does no harm", async () => {
  client.close();
  const store = createTokenStore(folder);
  client = createT3Client({
    findT3: async () => fake.origin,
    store: { ...store, clear: () => Promise.reject(new Error("EPERM C:/private/path")) },
    usage,
    git,
    interval: 10,
  });
  await connect();
  await client.signOut();
  expect(state()).toEqual({ kind: "signed-out", signIn: null });
  expect(fake.tokens.size).toBe(0);
  await connect();
  fake.tokens.clear();
  await until("signed-out");
});

test("signing in right after signing out starts afresh", async () => {
  await connect();
  const leaving = client.signOut();
  await client.signIn("read-only");
  await leaving;
  await fetch(fake.decide((await link()).url, true));
  expect((await until("connected")).snapshot.access).toBe("read-only");
  await vi.waitFor(async () => expect(fake.tokens).toContain((await createTokenStore(folder).load())?.token));
  expect(fake.tokens.size).toBe(1);
});

test("a sign-in that cannot be saved keeps the earlier one for next time", async () => {
  await connect("read-only");
  client.close();
  const store = createTokenStore(folder);
  client = createT3Client({ findT3: async () => fake.origin, store: { ...store, save: () => Promise.reject(new Error("full")) }, usage, git, interval: 10 });
  states = [];
  start();
  await until("connected");
  await client.signIn("messaging");
  await fetch(fake.decide((await link()).url, true));
  await vi.waitFor(() => expect(state()).toMatchObject({ kind: "connected", snapshot: { access: "messaging" } }));
  expect(fake.tokens).toContain((await store.load())?.token);
});

test("a declined change of access while T3 is closed goes back to the earlier connection", async () => {
  await connect("read-only");
  await client.signIn("messaging");
  const { url } = await link();
  running = false;
  await fetch(fake.decide(url, false));
  await until("disconnected");
  running = true;
  expect((await until("connected")).snapshot.access).toBe("read-only");
});

test("signing out while a new sign-in is being saved ends signed out", async () => {
  const slow = createTokenStore(folder);
  let saving!: () => void;
  const started = new Promise<void>((resolve) => (saving = resolve));
  client.close();
  client = createT3Client({
    findT3: async () => fake.origin,
    store: { ...slow, save: (signIn) => (saving(), slow.save(signIn)) },
    usage,
    git,
    interval: 10,
  });
  start();
  await client.signIn("messaging");
  await fetch(fake.decide((await link()).url, true));
  await started;
  await client.signOut();
  expect(state()).toEqual({ kind: "signed-out", signIn: null });
  expect(await readdir(folder)).toEqual([]);
  expect(fake.tokens.size).toBe(0);
  await expect(client.changes("lead")).rejects.toThrow("no longer on the map");
});

test("one refused look is not the end of a sign-in", async () => {
  await connect();
  const [token] = fake.tokens;
  fake.refuseOnce = true;
  await vi.waitFor(() => expect(fake.refuseOnce).toBe(false));
  await new Promise((resolve) => setTimeout(resolve, 60));
  expect(state().kind).toBe("connected");
  expect([...fake.tokens]).toEqual([token]);
});

test("notices an agent that moved between two pages", async () => {
  fake.moveOnce = true;
  expect((await connect()).agents).toHaveLength(3);
  await client.signOut();
  fake.threads = ["a", "b", "c", "d", "e"].map((id) => thread(id));
  fake.archiveOnce = true;
  expect((await connect()).agents.map((agent) => agent.id).sort()).toEqual(["a", "b", "c", "d", "e"].slice(1));
});

test("notices a merged pull request although the agent itself did not change", async () => {
  const pull = { repository: "o/r", number: 4, title: "Basket", url: "https://example.com/4" };
  fake.threads[0] = { ...fake.threads[0]!, pullRequestCount: 1, openPullRequestCount: 1, pulls: [{ ...pull, state: "open" }] };
  await connect();
  fake.threads[0] = { ...fake.threads[0]!, openPullRequestCount: 0, pulls: [{ ...pull, state: "merged" }] };
  await vi.waitFor(() => expect((state() as { snapshot: Snapshot }).snapshot.agents[0]!.pullRequests[0]!.state).toBe("merged"));
});

test("signing out revokes the token and deletes it", async () => {
  await connect();
  const [token] = fake.tokens;
  await client.signOut();
  expect(state()).toEqual({ kind: "signed-out", signIn: null });
  expect(fake.revoked).toEqual([token]);
  expect(await readdir(folder)).toEqual([]);
});

test("signing out while T3 is closed still forgets the token, and says so", async () => {
  await connect();
  running = false;
  await expect(client.signOut()).rejects.toThrow("didn't confirm");
  expect(await readdir(folder)).toEqual([]);
});

test("goes back to signed out when T3 removed the access", async () => {
  await connect();
  fake.tokens.clear();
  await until("signed-out");
  // The file goes just after the screen changes. T3 has already ended this sign-in, so the order does not matter.
  await vi.waitFor(async () => expect(await readdir(folder)).toEqual([]));
});

test("keeps the last map while T3 is closed, and reconnects after a restart", async () => {
  await connect();
  running = false;
  const lost = await until("disconnected");
  expect(lost.reason).toBe(NOT_RUNNING);
  expect(lost.last?.agents).toHaveLength(3);
  fake.sessions.clear();
  running = true;
  await until("connected");
});

test("reads a thread again only when it changed", async () => {
  await connect();
  const reads = (id: string) => fake.calls.filter((call) => call.tool === "t3_thread_read" && call.input.threadId === id).length;
  const lists = () => fake.calls.filter((call) => call.tool === "t3_thread_list").length;
  const before = lists();
  await vi.waitFor(() => expect(lists()).toBeGreaterThan(before + 6));
  expect(reads("lead")).toBe(1);
  fake.threads[0] = { ...fake.threads[0]!, status: "completed", updatedAt: new Date(Date.now() + 1_000).toISOString() };
  await vi.waitFor(() => expect(reads("lead")).toBe(2));
  expect(reads("worker")).toBe(1);
});

test("stops looking when nobody is watching", async () => {
  const leave = start();
  await until("signed-out");
  await client.signIn("messaging");
  await fetch(fake.decide((await link()).url, true));
  await until("connected");
  leave();
  await new Promise((resolve) => setTimeout(resolve, 60));
  const count = fake.calls.length;
  await new Promise((resolve) => setTimeout(resolve, 60));
  expect(fake.calls.length).toBe(count);
});

test("shows a conversation in order, with whole texts and clear senders", async () => {
  fake.textPage = 10;
  fake.threads[2] = {
    ...fake.threads[2]!,
    items: [
      item(0, { senderThreadId: "manager", createdBy: "agent", creationSource: "mcp", text: "Build the basket page" }),
      item(1, { type: "assistant_message", createdBy: "agent", creationSource: "provider", text: "Done" }),
      item(2, { createdBy: "agent", creationSource: "mcp", text: "Thanks" }),
      item(3, { createdBy: "system", creationSource: "server", text: "Finished" }),
      item(4, { type: "proposed_plan", text: "x" }),
    ],
  };
  await connect();
  expect((await client.messages("worker")).map(({ from, senderName, text }) => [from, senderName, text])).toEqual([
    ["other-agent", "Title of manager", "Build the basket page"],
    ["agent", null, "Done"],
    ["you", null, "Thanks"],
    ["other-agent", "T3 Code", "Finished"],
  ]);
  await expect(client.messages("unknown")).rejects.toThrow("no longer on the map");
});

test("reads and answers a question with several parts", async () => {
  const options = [{ label: "Yes", description: "", value: "y" }, { label: "No", description: "Later" }];
  fake.threads[0] = {
    ...fake.threads[0]!,
    waitingForInput: true,
    questions: { r1: [{ id: "one", question: "Ship it?", options }, { id: "many", question: "Which?", options, multiSelect: true }, { id: "free", question: "Name?", options: [] }] },
  };
  const snapshot = await connect();
  expect(snapshot.agents[0]).toMatchObject({ status: "needs-you", waitingFor: "question" });
  const [question] = await client.questions("lead");
  expect(question!.parts.map((part) => [part.id, part.multiple])).toEqual([["one", false], ["many", true], ["free", false]]);
  expect(question!.parts[0]!.options).toEqual([{ label: "Yes", description: null }, { label: "No", description: "Later" }]);
  await expect(client.answer("lead", "r1", { one: ["Yes"] })).rejects.toThrow("every part");
  await client.answer("lead", "r1", { one: ["Yes"], many: ["Yes", "No"], free: ["Orcha"] });
  expect(fake.calls.findLast((call) => call.input.action === "respond")!.input.answers).toEqual({ one: "y", many: ["y", "No"], free: "Orcha" });
  await expect(client.answer("lead", "gone", {})).rejects.toThrow("can't be answered any more");
});

test("sends a message, and explains why T3 refuses one", async () => {
  fake.scope = "orchestration:read orchestration:operate";
  fake.threads.push(thread("inner", { parentThreadId: "worker", relationshipToParent: "subagent", readOnly: true }));
  await connect();
  await client.sendMessage("lead", " Hello ");
  expect(fake.calls.findLast((call) => call.tool === "t3_thread_send")!.input).toMatchObject({ threadId: "lead", message: "Hello", mode: "auto" });
  await expect(client.sendMessage("inner", "Hi")).rejects.toThrow("inside its manager");
  fake.sendFailure = { code: "runtime_mode_escalation_denied", message: "nope" };
  await expect(client.sendMessage("lead", "Hi")).rejects.toThrow("choose Full access");
});

test("shows pull requests, but never an address that could run code", async () => {
  const pull = { repository: "o/r", number: 4, state: "merged" as const, title: "Basket" };
  fake.threads[0] = { ...fake.threads[0]!, pullRequestCount: 2, pulls: [{ ...pull, url: "https://example.com/4" }, { ...pull, url: "javascript:alert(1)" }] };
  expect((await connect()).agents[0]!.pullRequests).toEqual([{ number: 4, title: "Basket", url: "https://example.com/4", state: "merged" }]);
});

test("changes of agents that share a folder are not guessed", async () => {
  await connect();
  expect(await client.changes("lead")).toEqual([]);
  await expect(client.diff("lead", "x", "y")).rejects.toThrow("no longer exists");
  expect(git.changes).not.toHaveBeenCalled();
});

test("a worker is compared with the branch its parent is on", async () => {
  const [main, own] = [join(folder, "main"), join(folder, "own")];
  await mkdir(join(main, ".git"), { recursive: true });
  await mkdir(join(own, ".git"), { recursive: true });
  await writeFile(join(main, ".git", "HEAD"), "ref: refs/heads/team/shop\n");
  fake.projects = [{ id: "p1", title: "Shop", workspaceRoot: main }];
  fake.threads = [thread("lead", { worktreePath: null }), thread("a", { parentThreadId: "lead", relationshipToParent: "subagent", worktreePath: own, branch: "a" })];
  await connect();
  await client.changes("a");
  expect(git.changes).toHaveBeenCalledWith({ folder: own, parentBranch: "team/shop" });
});

test("the token file is private to its owner", async () => {
  await createTokenStore(folder).save({ token: "t", access: "read-only", full: false, expiresAt: Date.now() + 1_000 });
  expect(await readdir(folder)).toEqual(["sign-in.json"]);
  if (process.platform !== "win32") expect((await stat(join(folder, "sign-in.json"))).mode & 0o777).toBe(0o600);
  expect(JSON.parse(await readFile(join(folder, "sign-in.json"), "utf8")).token).toBe("t");
  await createTokenStore(folder).save({ token: "old", access: "read-only", full: false, expiresAt: Date.now() - 1 });
  expect(await createTokenStore(folder).load()).toBeNull();
});

test("each system has its own private folder", () => {
  expect(orchaFolder("win32", { LOCALAPPDATA: "L" }, "H")).toBe(join("L", "Orcha"));
  expect(orchaFolder("darwin", {}, "H")).toBe(join("H", "Library", "Application Support", "Orcha"));
  expect(orchaFolder("linux", {}, "H")).toBe(join("H", ".config", "orcha"));
});

test("finds T3's port, and only ever on this computer", async () => {
  await expect(findT3(folder)).rejects.toThrow(NOT_RUNNING);
  await mkdir(join(folder, "userdata"));
  const file = join(folder, "userdata", "server-runtime.json");
  await writeFile(file, JSON.stringify({ host: "evil.example", origin: "http://evil.example", port: 4000 }));
  expect(await findT3(folder)).toBe("http://127.0.0.1:4000");
  await writeFile(file, JSON.stringify({ port: "4000@evil.example" }));
  await expect(findT3(folder)).rejects.toThrow(NOT_RUNNING);
});

test("cancelling a first sign-in goes back to signed out, twice too, and closes its address", async () => {
  start();
  await client.signIn("messaging");
  const { url } = await link();
  await Promise.all([client.cancelSignIn(), client.cancelSignIn()]);
  expect(state()).toEqual({ kind: "signed-out", signIn: null });
  await client.cancelSignIn();
  expect(state()).toEqual({ kind: "signed-out", signIn: null });
  await expect(fetch(fake.decide(url, true))).rejects.toThrow();
  expect(fake.tokens.size).toBe(0);
});

test("cancelling a change of access goes back to the earlier connection and keeps it live", async () => {
  await connect("read-only");
  const tokens = [...fake.tokens];
  await client.signIn("messaging");
  await link();
  await client.cancelSignIn();
  expect(state()).toMatchObject({ kind: "connected", snapshot: { access: "read-only" } });
  fake.threads.push(thread("new"));
  await vi.waitFor(() => expect((state() as { snapshot: Snapshot }).snapshot.agents).toHaveLength(4));
  expect([...fake.tokens]).toEqual(tokens);
  expect(fake.revoked).toEqual([]);
});

test("cancelling while the link is still being made leaves no link behind", async () => {
  await connect("read-only");
  const starting = client.signIn("messaging");
  await client.cancelSignIn();
  await starting;
  await new Promise((resolve) => setTimeout(resolve, 60));
  expect(state()).toMatchObject({ kind: "connected", snapshot: { access: "read-only" } });
});

test("cancelling before the first look finds a saved sign-in again", async () => {
  await connect("read-only");
  client.close();
  client = create();
  states = [];
  await client.signIn("messaging");
  start();
  await link();
  await client.cancelSignIn();
  expect((await until("connected")).snapshot.access).toBe("read-only");
});

test("cancelling as the approval arrives ends in one clear state with one valid token", async () => {
  // The delay decides whether the cancel lands before, during or after the exchange of the code.
  for (const delay of [0, 1, 2, 4, 8, 16]) {
    await connect("read-only");
    await client.signIn("messaging");
    const approved = fetch(fake.decide((await link()).url, true)).catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, delay));
    await client.cancelSignIn();
    await approved;
    const { snapshot } = await until("connected");
    await vi.waitFor(() => expect(fake.tokens.size).toBe(1));
    const saved = JSON.parse(await readFile(join(folder, "sign-in.json"), "utf8"));
    expect(fake.tokens.has(saved.token)).toBe(true);
    expect(saved.access).toBe(snapshot.access);
    await client.signOut();
  }
});

test("finds questions that the thread itself does not mention", async () => {
  fake.threads[0] = { ...fake.threads[0]!, waitingForInput: true, hideQuestions: true, questions: { r1: [{ id: "one", question: "Ship it?", options: [] }] } };
  fake.threads[1] = { ...fake.threads[1]!, waitingForInput: true };
  const { agents } = await connect();
  expect(agents[0]!.waitingFor).toBe("question");
  expect(agents[1]!.waitingFor).toBe("approval");
  expect(await client.questions("lead")).toHaveLength(1);
});

test("waits longer when T3 is slow, but never more than half a minute", () => {
  expect(pauseAfter(5, 2_000)).toBe(2_000);
  expect(pauseAfter(1_000, 2_000)).toBe(10_000);
  expect(pauseAfter(3_600_000, 2_000)).toBe(30_000);
});

test("explains refusals without T3's own wording, and asks for enough choices", async () => {
  const options = [{ label: "A", description: "" }, { label: "B", description: "" }];
  fake.threads[0] = { ...fake.threads[0]!, waitingForInput: true, questions: { r1: [{ id: "many", question: "Which?", options, multiSelect: true, minSelections: 2 }] } };
  await connect();
  await expect(client.answer("lead", "r1", { many: ["A"] })).rejects.toThrow("Choose at least 2 answers.");
  fake.respondFailure = { code: "runtime_mode_escalation_denied", message: "Thread x-1 is above" };
  await expect(client.answer("lead", "r1", { many: ["A", "B"] })).rejects.toThrow("choose Full access");
  fake.sendFailure = { code: "orchestration_error", message: "Unable to send to thread x-1" };
  await expect(client.sendMessage("lead", "Hi")).rejects.toThrow("Open T3 Code to see why");
  fake.sendFailure = { code: "thread_not_found", message: "x-1" };
  await expect(client.sendMessage("lead", "Hi")).rejects.toThrow("This agent no longer exists.");
});
