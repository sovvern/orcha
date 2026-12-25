import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { type RunningServer, startServer } from "../server/index";
import type { ConnectionState, OrchaClient, Snapshot } from "../shared/contract";
import { createHttpClient } from "./index";

const FAST = { silenceMs: 5_000, firstRetryMs: 20, longestRetryMs: 40 };
const STOPPED = "Orcha has stopped. Start it again from your terminal.";
const OPEN_LINK = "Open Orcha from the link in your terminal.";
const SNAPSHOT: Snapshot = { capturedAt: "Olá 👋", access: "messaging", agents: [], usage: { today: null, partial: false, limits: [] } };
const CONNECTED: ConnectionState = { kind: "connected", snapshot: SNAPSHOT };

const realFetch = globalThis.fetch;
let appFolder: string;
let server: RunningServer;
let origin: string;
let listeners: Set<(state: ConnectionState) => void>;
let subscriptions: number;
let fetches: string[];
let stored: Map<string, string>;
let unsubscribes: (() => void)[];

const backend: OrchaClient = {
  subscribe(listener) {
    subscriptions++;
    listeners.add(listener);
    listener(CONNECTED);
    return () => void listeners.delete(listener);
  },
  signIn: async () => {},
  cancelSignIn: async () => {
    throw new Error("Cancelled by the server.");
  },
  signOut: async () => {},
  questions: async () => [],
  answer: async () => {},
  messages: async (id) => [{ id, from: "you", senderName: null, text: "Hello", at: "" }],
  sendMessage: async () => {
    throw new Error("This agent can't be messaged.");
  },
  changes: async () => [],
  diff: async (_agent, _change, path) => ({ path, lines: [], truncated: false }),
};

/** Stands in for the browser page at `url`. */
function openPage(url: string) {
  const { hash, pathname, search, origin: pageOrigin } = new URL(url);
  origin = pageOrigin;
  const location = { hash, pathname, search, reload: vi.fn() };
  vi.stubGlobal("location", location);
  vi.stubGlobal("history", { state: null, replaceState: vi.fn(() => (location.hash = "")) });
  return location;
}

/** Records every state the client reports. */
function watch(client: OrchaClient) {
  const states: ConnectionState[] = [];
  const stop = client.subscribe((state) => states.push(state));
  unsubscribes.push(stop);
  return { states, stop, latest: () => states.at(-1) };
}

beforeAll(async () => {
  appFolder = await mkdtemp(join(tmpdir(), "orcha-client-"));
  await writeFile(join(appFolder, "index.html"), "");
});
afterAll(() => rm(appFolder, { recursive: true, force: true }));

beforeEach(async () => {
  listeners = new Set();
  subscriptions = 0;
  fetches = [];
  stored = new Map();
  unsubscribes = [];
  server = await startServer({ client: backend, appFolder });
  vi.stubGlobal("addEventListener", vi.fn());
  vi.stubGlobal("sessionStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value) });
  vi.stubGlobal("fetch", (path: string, init: RequestInit) => {
    fetches.push(path);
    return realFetch(origin + path, { ...init, headers: { ...(init.headers as Record<string, string>), Origin: origin } });
  });
  openPage(server.url);
});
afterEach(async () => {
  unsubscribes.forEach((stop) => stop());
  await server.close();
  vi.unstubAllGlobals();
});

it("takes the secret out of the address bar and survives a reload", async () => {
  createHttpClient(FAST);
  expect(location.hash).toBe("");
  expect(history.replaceState).toHaveBeenCalledWith(null, "", "/");
  openPage(origin);
  expect(await createHttpClient(FAST).messages("a")).toEqual([{ id: "a", from: "you", senderName: null, text: "Hello", at: "" }]);
});

it("works until a reload when storage is blocked", async () => {
  const blocked = () => {
    throw new Error("blocked");
  };
  vi.stubGlobal("sessionStorage", { getItem: blocked, setItem: blocked });
  expect(await createHttpClient().changes("a")).toEqual([]);
  expect(location.hash).toBe("");
  openPage(origin);
  await expect(createHttpClient().changes("a")).rejects.toThrow(OPEN_LINK);
});

it("loads the page again when a new link is opened in the same tab", () => {
  createHttpClient(FAST);
  const onHashChange = vi.mocked(addEventListener).mock.calls[0]?.[1] as unknown as () => void;
  onHashChange();
  expect(location.reload).not.toHaveBeenCalled();
  location.hash = "#secret=new";
  onHashChange();
  expect(location.reload).toHaveBeenCalledOnce();
});

it("reports connecting at once, then shares one stream between listeners", async () => {
  const client = createHttpClient(FAST);
  const first = watch(client);
  expect(first.states).toEqual([{ kind: "connecting" }]);
  await vi.waitFor(() => expect(first.latest()).toEqual(CONNECTED));
  const second = watch(client);
  expect(second.states).toEqual([CONNECTED]);
  expect(subscriptions).toBe(1);

  first.stop();
  first.stop();
  listeners.forEach((listener) => listener({ kind: "signed-out", signIn: null }));
  await vi.waitFor(() => expect(second.latest()).toEqual({ kind: "signed-out", signIn: null }));
  expect(first.latest()).toEqual(CONNECTED);
  second.stop();
  await vi.waitFor(() => expect(listeners.size).toBe(0));
});

it("works when React subscribes, unsubscribes and subscribes again", async () => {
  const client = createHttpClient(FAST);
  const first = watch(client);
  first.stop();
  const second = watch(client);
  await vi.waitFor(() => expect(second.latest()).toEqual(CONNECTED));
  await vi.waitFor(() => expect(listeners.size).toBe(1));
  expect(first.states).toEqual([{ kind: "connecting" }]);
  expect(second.states).toEqual([{ kind: "connecting" }, CONNECTED]);
});

it("reads events split at any byte", async () => {
  const bytes = new TextEncoder().encode(`: still here\n\ndata: ${JSON.stringify(CONNECTED)}\n\ndata: {"kind":"signed-out","signIn":null}\n\n`);
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
    },
  });
  vi.stubGlobal("fetch", async () => new Response(body));
  const { states } = watch(createHttpClient(FAST));
  await vi.waitFor(() => expect(states).toEqual([{ kind: "connecting" }, CONNECTED, { kind: "signed-out", signIn: null }]));
});

it("keeps the last map when the server stops, and keeps trying", async () => {
  const { latest } = watch(createHttpClient(FAST));
  await vi.waitFor(() => expect(latest()).toEqual(CONNECTED));
  await server.close();
  await vi.waitFor(() => expect(latest()).toEqual({ kind: "disconnected", reason: STOPPED, last: SNAPSHOT }));
  const before = fetches.length;
  await vi.waitFor(() => expect(fetches.length).toBeGreaterThan(before + 2));
});

it("asks for the new link after a restart, and stops trying", async () => {
  const { latest } = watch(createHttpClient(FAST));
  await vi.waitFor(() => expect(latest()).toEqual(CONNECTED));
  await server.close();
  server = await startServer({ client: backend, appFolder, port: Number(new URL(origin).port) });
  await vi.waitFor(() => expect(latest()).toEqual({ kind: "disconnected", reason: OPEN_LINK, last: SNAPSHOT }));
  const before = fetches.length;
  await new Promise((resolve) => setTimeout(resolve, 150));
  expect(fetches.length).toBe(before);
});

it("asks for the link when there is no secret, without calling the server", async () => {
  openPage(origin);
  const client = createHttpClient(FAST);
  expect(watch(client).latest()).toEqual({ kind: "disconnected", reason: OPEN_LINK, last: null });
  await expect(client.signOut()).rejects.toThrow(OPEN_LINK);
  expect(fetches).toEqual([]);
});

it("treats a long silence as a lost connection and reconnects", async () => {
  const { states, latest } = watch(createHttpClient({ ...FAST, silenceMs: 200 }));
  await vi.waitFor(() => expect(states).toContainEqual({ kind: "disconnected", reason: STOPPED, last: SNAPSHOT }));
  await vi.waitFor(() => expect(latest()).toEqual(CONNECTED));
  expect(subscriptions).toBeGreaterThan(1);
});

it("returns results and rejects with plain messages", async () => {
  const client = createHttpClient(FAST);
  await client.signIn("read-only");
  await client.answer("a", "q", { p: ["Yes"] });
  expect(await client.questions("a")).toEqual([]);
  expect(await client.diff("a", "c", "src/a.ts")).toEqual({ path: "src/a.ts", lines: [], truncated: false });
  await expect(client.sendMessage("a", "Hi")).rejects.toThrow("This agent can't be messaged.");
  await server.close();
  await expect(client.messages("a")).rejects.toThrow(STOPPED);
});

it("passes a cancelled sign-in on to the server", async () => {
  openPage(server.url);
  await expect(createHttpClient(FAST).cancelSignIn()).rejects.toThrow("Cancelled by the server.");
});
