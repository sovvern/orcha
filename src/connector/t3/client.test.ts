import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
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
    createCode: () => fake.createCode(),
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
async function connect(): Promise<Snapshot> {
  start();
  await until("signed-out");
  await client.signIn();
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

test("connects with one request, for messaging access, and without anything from the person", async () => {
  await connect();
  expect(fake.codesMade).toHaveLength(1);
  expect(fake.decisions).toHaveLength(1);
  const [{ authorization, decision }] = fake.decisions as [(typeof fake.decisions)[number]];
  expect(decision).toEqual({ _tag: "pairing-code", access: "full-access", code: fake.codesMade[0] });
  expect(authorization).toMatchObject({ code_challenge_method: "S256", resource: `${fake.origin}/mcp` });
  expect(JSON.stringify(states)).not.toContain(fake.codesMade[0]);
});

test("never connects by itself", async () => {
  start();
  await until("signed-out");
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(fake.codesMade).toEqual([]);
  await connect();
  fake.tokens.clear();
  await until("signed-out");
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(fake.codesMade).toHaveLength(1);
});

test("pressing Connect twice is one sign-in, and none is made while connected", async () => {
  start();
  await until("signed-out");
  await Promise.all([client.signIn(), client.signIn()]);
  await until("connected");
  await client.signIn();
  expect(fake.codesMade).toHaveLength(1);
  expect(fake.tokens.size).toBe(1);
});

test("explains why it could not connect, without the code, and works the next time", async () => {
  start();
  await until("signed-out");
  running = false;
  await expect(client.signIn()).rejects.toThrow(NOT_RUNNING);
  expect(fake.codesMade).toEqual([]);
  running = true;
  const { createCode } = fake;
  fake.createCode = async () => "invented";
  const refused = await client.signIn().catch((error: Error) => error);
  expect(String(refused)).toContain("could not finish connecting");
  expect(JSON.stringify(refused, Object.getOwnPropertyNames(refused))).not.toContain("invented");
  fake.createCode = createCode;
  fake.answerWith = { state: "wrong" };
  await expect(client.signIn()).rejects.toThrow("could not finish connecting");
  fake.answerWith = { code: "wrong" };
  await expect(client.signIn()).rejects.toThrow("could not finish connecting");
  expect(state()).toEqual({ kind: "signed-out" });
  expect(await readdir(folder)).toEqual([]);
  fake.answerWith = {};
  await client.signIn();
  await until("connected");
});

test("gives back access that is too narrow for messaging", async () => {
  fake.scope = "orchestration:read";
  start();
  await until("signed-out");
  await expect(client.signIn()).rejects.toThrow("didn't allow Orcha to message");
  expect(fake.tokens.size).toBe(0);
  expect(state()).toEqual({ kind: "signed-out" });
});

test("disconnecting while a sign-in is under way wins, and connecting again right after works", async () => {
  start();
  await until("signed-out");
  fake.signInDelay = 100;
  const first = client.signIn();
  await vi.waitFor(() => expect(fake.codesMade).toHaveLength(1));
  await client.signOut();
  const second = client.signIn();
  await Promise.all([first, second]);
  await until("connected");
  expect(fake.tokens.size).toBe(1);
  await vi.waitFor(async () => expect(fake.tokens).toContain((await createTokenStore(folder).load())?.token));
});

test("a sign-in that cannot be saved works until Orcha stops", async () => {
  client.close();
  client = createT3Client({
    findT3: async () => fake.origin,
    createCode: () => fake.createCode(),
    store: { ...createTokenStore(folder), save: () => Promise.reject(new Error("full")) },
    usage,
    git,
    interval: 10,
  });
  start();
  await until("signed-out");
  await client.signIn();
  await until("connected");
});

test("keeps a messaging sign-in from version 0.1, but not a read-only one", async () => {
  const save = (access: string) => writeFile(join(folder, "sign-in.json"), JSON.stringify({ token: "t", access, full: true, expiresAt: Date.now() + 60_000 }));
  await save("messaging");
  expect(await createTokenStore(folder).load()).toMatchObject({ token: "t" });
  await save("read-only");
  expect(await createTokenStore(folder).load()).toBeNull();
});

test("reads answers sent as an event stream", async () => {
  fake.stream = true;
  expect((await connect()).agents).toHaveLength(3);
});

test("a sign-in file that cannot be deleted does no harm", async () => {
  client.close();
  const store = createTokenStore(folder);
  client = createT3Client({
    findT3: async () => fake.origin,
    createCode: () => fake.createCode(),
    store: { ...store, clear: () => Promise.reject(new Error("EPERM C:/private/path")) },
    usage,
    git,
    interval: 10,
  });
  await connect();
  await client.signOut();
  expect(state()).toEqual({ kind: "signed-out" });
  expect(fake.tokens.size).toBe(0);
  await connect();
  fake.tokens.clear();
  await until("signed-out");
});

test("signing in right after signing out starts afresh", async () => {
  await connect();
  const leaving = client.signOut();
  await client.signIn();
  await leaving;
  expect((await until("connected")).snapshot.agents).toHaveLength(3);
  await vi.waitFor(async () => expect(fake.tokens).toContain((await createTokenStore(folder).load())?.token));
  expect(fake.tokens.size).toBe(1);
});

test("signing out while a new sign-in is being saved ends signed out", async () => {
  const slow = createTokenStore(folder);
  let saving!: () => void;
  const started = new Promise<void>((resolve) => (saving = resolve));
  client.close();
  client = createT3Client({
    findT3: async () => fake.origin,
    createCode: () => fake.createCode(),
    store: { ...slow, save: (signIn) => (saving(), slow.save(signIn)) },
    usage,
    git,
    interval: 10,
  });
  start();
  await client.signIn();
  await started;
  await client.signOut();
  expect(state()).toEqual({ kind: "signed-out" });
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
  expect(state()).toEqual({ kind: "signed-out" });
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
  await client.signIn();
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
  fake.threads.push(thread("inner", { parentThreadId: "worker", relationshipToParent: "subagent", readOnly: true }));
  await connect();
  await client.sendMessage("lead", " Hello ");
  expect(fake.calls.findLast((call) => call.tool === "t3_thread_send")!.input).toMatchObject({ threadId: "lead", message: "Hello", mode: "auto" });
  await expect(client.sendMessage("inner", "Hi")).rejects.toThrow("inside its manager");
  fake.sendFailure = { code: "runtime_mode_escalation_denied", message: "nope" };
  await expect(client.sendMessage("lead", "Hi")).rejects.toThrow("connect it again");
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
  await createTokenStore(folder).save({ token: "t", expiresAt: Date.now() + 1_000 });
  expect(await readdir(folder)).toEqual(["sign-in.json"]);
  if (process.platform !== "win32") expect((await stat(join(folder, "sign-in.json"))).mode & 0o777).toBe(0o600);
  expect(JSON.parse(await readFile(join(folder, "sign-in.json"), "utf8")).token).toBe("t");
  await createTokenStore(folder).save({ token: "old", expiresAt: Date.now() - 1 });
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
  await expect(client.answer("lead", "r1", { many: ["A", "B"] })).rejects.toThrow("connect it again");
  fake.sendFailure = { code: "orchestration_error", message: "Unable to send to thread x-1" };
  await expect(client.sendMessage("lead", "Hi")).rejects.toThrow("Open T3 Code to see why");
  fake.sendFailure = { code: "thread_not_found", message: "x-1" };
  await expect(client.sendMessage("lead", "Hi")).rejects.toThrow("This agent no longer exists.");
});
