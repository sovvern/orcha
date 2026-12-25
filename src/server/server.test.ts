import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { request, type IncomingHttpHeaders } from "node:http";
import { connect } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConnectionState, OrchaClient } from "../shared/contract";
import { type RunningServer, startServer } from "./index";

let root: string;
let appFolder: string;
let server: RunningServer;
let port: number;
let secret: string;
let listeners: Set<(state: ConnectionState) => void>;
let client: { [Name in keyof OrchaClient]: ReturnType<typeof vi.fn<OrchaClient[Name]>> };

const stopped = (reason: string): ConnectionState => ({ kind: "disconnected", reason, last: null });

function createClient(): typeof client {
  return {
    subscribe: vi.fn<OrchaClient["subscribe"]>((listener) => {
      listeners.add(listener);
      listener({ kind: "connecting" });
      return () => void listeners.delete(listener);
    }),
    signIn: vi.fn<OrchaClient["signIn"]>(async () => {}),
    cancelSignIn: vi.fn<OrchaClient["cancelSignIn"]>(async () => {}),
    signOut: vi.fn<OrchaClient["signOut"]>(async () => {}),
    questions: vi.fn<OrchaClient["questions"]>(async () => []),
    answer: vi.fn<OrchaClient["answer"]>(async () => {}),
    messages: vi.fn<OrchaClient["messages"]>(async () => [{ id: "m1", from: "you", senderName: null, text: "Olá 👋", at: "" }]),
    sendMessage: vi.fn<OrchaClient["sendMessage"]>(async () => {}),
    changes: vi.fn<OrchaClient["changes"]>(async () => []),
    diff: vi.fn<OrchaClient["diff"]>(async (_agent, _change, path) => ({ path, lines: [], truncated: false })),
  };
}

async function start(timing?: Parameters<typeof startServer>[1]) {
  server = await startServer({ client, appFolder }, timing);
  const url = new URL(server.url);
  port = Number(url.port);
  secret = url.hash.replace("#secret=", "");
}

interface Reply {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}

/** node:http sends the path and the Host header exactly as given. */
function send(method: string, path: string, headers: Record<string, string> = {}, body?: string): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method, path, headers, agent: false }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => (text += chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: text }));
      res.on("error", reject);
    });
    req.on("error", reject);
    req.end(body);
  });
}

const good = () => ({ "X-Orcha-Secret": secret, Origin: `http://127.0.0.1:${port}`, "Content-Type": "application/json" });
const post = (name: string, body: unknown, headers: Record<string, string> = {}) =>
  send("POST", `/api/${name}`, { ...good(), ...headers }, typeof body === "string" ? body : JSON.stringify(body));

/** Sends bytes exactly as given and returns everything that comes back until the connection closes. */
function sendRaw(text: string): Promise<string> {
  return new Promise((resolve) => {
    const socket = connect(port, "127.0.0.1", () => socket.write(text));
    let received = "";
    socket.on("data", (chunk) => (received += chunk));
    socket.on("error", () => {});
    socket.on("close", () => resolve(received));
  });
}

function openEvents() {
  const req = request({ host: "127.0.0.1", port, path: "/api/events", headers: { "X-Orcha-Secret": secret }, agent: false });
  const stream = { text: "", closed: false, abort: () => req.destroy() };
  req.on("response", (res) => {
    res.setEncoding("utf8");
    res.on("data", (chunk: string) => (stream.text += chunk));
    res.on("error", () => {});
    res.on("close", () => (stream.closed = true));
  });
  req.on("error", () => {});
  req.end();
  return stream;
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "orcha-server-"));
  appFolder = join(root, "app");
  await mkdir(join(appFolder, "assets"), { recursive: true });
  await mkdir(join(root, "outside"));
  await writeFile(join(root, "package.json"), "PRIVATE");
  await writeFile(join(root, "outside", "private.txt"), "PRIVATE");
  await writeFile(join(appFolder, "index.html"), "<!doctype html>APP");
  await writeFile(join(appFolder, "assets", "index-a1b2.js"), "run()");
  await writeFile(join(appFolder, "assets", "font-a1b2.woff2"), "font");
  await symlink(join(root, "outside"), join(appFolder, "linked"), "junction");
});
afterAll(() => rm(root, { recursive: true, force: true }));

beforeEach(async () => {
  listeners = new Set();
  client = createClient();
  await start();
});
afterEach(() => server.close());

describe("who may connect", () => {
  it("makes a new 32-byte secret for every run", async () => {
    const first = secret;
    expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/#secret=[\w-]{43}$/);
    await server.close();
    await start();
    expect(secret).not.toBe(first);
  });

  it("listens on 127.0.0.1 only", async () => {
    const others = Object.values(networkInterfaces()).flatMap((list) => list ?? []).filter((a) => a.family === "IPv4" && !a.internal);
    for (const host of ["::1", ...others.map((a) => a.address)]) {
      const connected = await new Promise<boolean>((resolve) => {
        const socket = connect({ port, host, timeout: 1_000 });
        const finish = (result: boolean) => () => {
          socket.destroy();
          resolve(result);
        };
        socket.on("connect", finish(true)).on("error", finish(false)).on("timeout", finish(false));
      });
      expect(connected, host).toBe(false);
    }
  });

  it("refuses any other Host, for the app files too", async () => {
    for (const host of [`localhost:${port}`, "127.0.0.1", "127.0.0.1:1", `evil.example:${port}`, `127.0.0.1:${port}.evil.example`]) {
      expect((await send("GET", "/", { Host: host })).status, host).toBe(403);
      expect((await post("signOut", {}, { Host: host })).status, host).toBe(403);
    }
    expect(await sendRaw("GET / HTTP/1.1\r\nConnection: close\r\n\r\n")).toMatch(/^HTTP\/1\.1 403 /);
    expect(client.signOut).not.toHaveBeenCalled();
  });

  it("refuses any other Origin, and needs one for POST", async () => {
    for (const Origin of ["https://evil.example", "null", `http://localhost:${port}`, `https://127.0.0.1:${port}`, "http://127.0.0.1:1"]) {
      expect((await post("signOut", {}, { Origin })).status, Origin).toBe(403);
      expect((await send("GET", "/api/events", { "X-Orcha-Secret": secret, Origin })).status, Origin).toBe(403);
      expect((await send("GET", "/", { Origin })).status, Origin).toBe(403);
    }
    expect((await send("POST", "/api/signOut", { "X-Orcha-Secret": secret, "Content-Type": "application/json" }, "{}")).status).toBe(403);
    expect(client.signOut).not.toHaveBeenCalled();
  });

  it("refuses API requests that the browser says come from another site", async () => {
    for (const site of ["cross-site", "same-site"]) expect((await post("signOut", {}, { "Sec-Fetch-Site": site })).status).toBe(403);
    for (const site of ["same-origin", "none"]) expect((await post("signOut", {}, { "Sec-Fetch-Site": site })).status).toBe(200);
  });

  it("needs the secret in the header for every API request", async () => {
    for (const wrong of ["", "x", "A".repeat(43), `${secret}x`, secret.slice(1)]) {
      expect((await post("signOut", {}, { "X-Orcha-Secret": wrong })).status).toBe(401);
      expect((await send("GET", "/api/events", { "X-Orcha-Secret": wrong })).status).toBe(401);
    }
    for (const path of ["/api", "/api/", "/api/nothing", "/api/events", `/api/events?secret=${secret}`, `/api/events?X-Orcha-Secret=${secret}`]) {
      expect((await send("GET", path)).status, path).toBe(401);
    }
    expect(client.signOut).not.toHaveBeenCalled();
    expect(client.subscribe).not.toHaveBeenCalled();
  });

  it("sends the security headers and never CORS headers", async () => {
    const replies = [
      await send("GET", "/"),
      await send("GET", "/missing"),
      await send("GET", "/", { Host: "evil.example" }),
      await post("messages", { agentId: "a" }),
      await send("GET", "/api/events"),
      await send("OPTIONS", "/api/signOut", { Origin: "https://evil.example", "Access-Control-Request-Method": "POST" }),
    ];
    for (const { headers } of replies) {
      expect(headers["content-security-policy"]).toBe(
        "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      );
      expect(headers["x-content-type-options"]).toBe("nosniff");
      expect(headers["referrer-policy"]).toBe("no-referrer");
      expect(headers["cross-origin-resource-policy"]).toBe("same-origin");
      expect(headers["cross-origin-opener-policy"]).toBe("same-origin");
      expect(Object.keys(headers).filter((name) => name.startsWith("access-control-"))).toEqual([]);
    }
    expect(replies[3]?.headers["cache-control"]).toBe("no-store");
    expect(replies[4]?.headers["cache-control"]).toBe("no-store");
  });
});

describe("app files", () => {
  it("serves the app with the right types and caching", async () => {
    const page = await send("GET", "/?view=map");
    expect(page).toMatchObject({ status: 200, body: "<!doctype html>APP" });
    expect(page.headers).toMatchObject({ "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" });
    const script = await send("GET", "/assets/index-a1b2.js");
    expect(script.headers).toMatchObject({ "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=31536000, immutable" });
    expect((await send("GET", "/assets/font-a1b2.woff2")).headers["content-type"]).toBe("font/woff2");
    expect(await send("HEAD", "/")).toMatchObject({ status: 200, body: "", headers: { "content-length": "18" } });
  });

  it("allows only GET and HEAD", async () => {
    for (const method of ["POST", "PUT", "DELETE", "OPTIONS"]) expect((await send(method, "/", good())).status, method).toBe(405);
  });

  it("never serves anything outside the app folder", async () => {
    const paths = [
      "/../package.json", "/assets/../../package.json", "/assets/../index.html", "/./index.html", "//index.html",
      "/%2e%2e/package.json", "/%2e%2e%2fpackage.json", "/..%2fpackage.json", "/%252e%252e/package.json",
      "/..\\package.json", "\\..\\package.json", "/..%5cpackage.json", "/%5c..%5cpackage.json",
      "/index.html%00", "/index.html%00.js", "/index.html\0", "/%", "/%zz", "/%c0%ae%c0%ae/package.json",
      join(root, "package.json"), `/${join(root, "package.json")}`, `/${join(root, "package.json").replaceAll("\\", "/")}`,
      "/C:/Windows/win.ini", "/C:%5cWindows%5cwin.ini", "\\\\127.0.0.1\\c$\\Windows\\win.ini", "file:///C:/Windows/win.ini",
      "http://evil.example/index.html", "/linked/private.txt", "/assets", "/assets/", "/index.html::$DATA", "/index.html.", "/INDEX.HTML",
      "/__proto__", "/constructor", "../package.json", "",
    ];
    for (const path of paths) {
      const reply = await sendRaw(`GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`);
      expect(reply, JSON.stringify(path)).toMatch(/^HTTP\/1\.1 40[04] /);
      expect(reply, JSON.stringify(path)).not.toMatch(/PRIVATE|APP|\[fonts\]/);
    }
    expect((await send("GET", "/")).status).toBe(200);
  });

  it("says so when the app has not been built", async () => {
    await expect(startServer({ client, appFolder: join(root, "outside") })).rejects.toThrow("has not been built");
  });
});

describe("methods", () => {
  it("passes each call to the client and returns its result", async () => {
    expect(await post("messages", { agentId: "a" })).toMatchObject({ status: 200, body: expect.stringContaining("Olá 👋") as string });
    expect(await post("signIn", { access: "read-only" })).toMatchObject({ status: 200, body: "null" });
    await post("cancelSignIn", {});
    expect(client.cancelSignIn).toHaveBeenCalledOnce();
    await post("signOut", {});
    await post("questions", { agentId: "a" });
    await post("answer", { agentId: "a", questionId: "q", answers: { p1: ["Yes", "No"], p2: [] } });
    await post("sendMessage", { agentId: "a", text: "Hello" }, { "Content-Type": "application/json; charset=utf-8" });
    await post("changes", { agentId: "a" });
    expect(JSON.parse((await post("diff", { agentId: "a", changeId: "c", path: "src/a.ts" })).body)).toEqual({ path: "src/a.ts", lines: [], truncated: false });
    expect(client.signIn).toHaveBeenCalledWith("read-only");
    expect(client.signOut).toHaveBeenCalledOnce();
    expect(client.questions).toHaveBeenCalledWith("a");
    expect(client.answer).toHaveBeenCalledWith("a", "q", { p1: ["Yes", "No"], p2: [] });
    expect(client.sendMessage).toHaveBeenCalledWith("a", "Hello");
    expect(client.changes).toHaveBeenCalledWith("a");
    expect(client.diff).toHaveBeenCalledWith("a", "c", "src/a.ts");
  });

  it("refuses bodies with wrong, missing or oversized fields", async () => {
    const answer = (answers: unknown) => ["answer", { agentId: "a", questionId: "q", answers }] as const;
    const bad: (readonly [string, unknown])[] = [
      ["signIn", {}], ["signIn", { access: "full" }], ["signIn", { access: ["messaging"] }], ["signIn", '{"__proto__":{"access":"messaging"}}x'],
      ["messages", {}], ["messages", { agentId: 1 }], ["messages", { agentId: "" }], ["messages", { agentId: "a".repeat(501) }],
      ["messages", []], ["messages", "null"], ["messages", '"a"'], ["messages", ""], ["messages", "{"],
      ["sendMessage", { agentId: "a", text: "a".repeat(100_001) }], ["sendMessage", { agentId: "a", text: { a: 1 } }],
      ["diff", { agentId: "a", changeId: "c" }], ["diff", { agentId: "a", changeId: "c", path: "a".repeat(4_097) }],
      answer(null), answer([]), answer("x"), answer({ p: "yes" }), answer({ p: [1] }), answer({ p: ["a".repeat(20_001)] }),
      answer({ p: Array(101).fill("a") }), answer(Object.fromEntries(Array.from({ length: 101 }, (_, i) => [i, []]))),
      ["answer", '{"agentId":"a","questionId":"q","answers":{"__proto__":["x"]}}'],
    ];
    for (const [name, body] of bad) {
      const reply = await post(name, body);
      expect(reply.status, `${name} ${JSON.stringify(body).slice(0, 80)}`).toBe(400);
      expect(JSON.parse(reply.body)).toEqual({ error: expect.any(String) as string });
    }
    for (const [name, method] of Object.entries(client)) expect(method, name).not.toHaveBeenCalled();
  });

  it("has no other paths or verbs", async () => {
    for (const name of ["subscribe", "constructor", "__proto__", "toString", "signout", "signOut/", "signOut?x=1", ""]) {
      expect((await post(name, {})).status, name).toBe(404);
    }
    expect((await send("GET", "/api/signOut", good())).status).toBe(405);
    expect((await post("events", {})).status).toBe(405);
    expect(client.signOut).not.toHaveBeenCalled();
  });

  it("accepts only JSON", async () => {
    for (const type of ["text/plain", "application/x-www-form-urlencoded", "application/jsonp", ""]) {
      expect((await post("signOut", {}, { "Content-Type": type })).status, type).toBe(415);
    }
  });

  it("limits the body size, with or without a stated length", async () => {
    const body = JSON.stringify({ agentId: "a", text: "a".repeat(300_000) });
    expect((await post("sendMessage", body)).status).toBe(413);
    expect((await post("sendMessage", body, { "Transfer-Encoding": "chunked" })).status).toBe(413);
    expect(client.sendMessage).not.toHaveBeenCalled();
  });

  it("gives up on a request that never finishes", async () => {
    await server.close();
    await start({ heartbeatMs: 15_000, requestTimeoutMs: 100 });
    const headers = Object.entries({ ...good(), Host: `127.0.0.1:${port}`, "Content-Length": "100" }).map(([name, value]) => `${name}: ${value}\r\n`);
    expect(await sendRaw(`POST /api/signOut HTTP/1.1\r\n${headers.join("")}\r\n{`)).toMatch(/^HTTP\/1\.1 408 /);
    expect(client.signOut).not.toHaveBeenCalled();
  });

  it("passes on the client's message, but not details of its own faults", async () => {
    client.sendMessage.mockRejectedValueOnce(new Error("This agent can't be messaged."));
    expect(await post("sendMessage", { agentId: "a", text: "Hi" })).toMatchObject({ status: 400, body: '{"error":"This agent can\'t be messaged."}' });
    client.messages.mockResolvedValueOnce([1n] as never);
    expect(await post("messages", { agentId: "a" })).toMatchObject({ status: 500, body: '{"error":"Something went wrong in Orcha."}' });
  });
});

describe("events", () => {
  it("sends the current state at once, then every change", async () => {
    const stream = openEvents();
    await vi.waitFor(() => expect(stream.text).toBe('data: {"kind":"connecting"}\n\n'));
    listeners.forEach((listener) => listener(stopped("line\nbreak")));
    await vi.waitFor(() => expect(stream.text).toContain('data: {"kind":"disconnected","reason":"line\\nbreak","last":null}\n\n'));
  });

  it("sends a heartbeat", async () => {
    await server.close();
    await start({ heartbeatMs: 20, requestTimeoutMs: 15_000 });
    const stream = openEvents();
    await vi.waitFor(() => expect(stream.text).toContain("\n\n: still here\n\n"));
  });

  it("unsubscribes when the browser goes away, and keeps running", async () => {
    const stream = openEvents();
    await vi.waitFor(() => expect(listeners.size).toBe(1));
    stream.abort();
    await vi.waitFor(() => expect(listeners.size).toBe(0));
    expect((await send("GET", "/")).status).toBe(200);
  });

  it("keeps only the newest state for a slow reader", async () => {
    let received = "";
    const socket = connect(port, "127.0.0.1");
    socket.on("error", () => {});
    socket.write(`GET /api/events HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nX-Orcha-Secret: ${secret}\r\n\r\n`);
    socket.pause();
    await vi.waitFor(() => expect(listeners.size).toBe(1));
    const filler = "x".repeat(1_000_000);
    for (let i = 0; i < 100; i++) {
      listeners.forEach((listener) => listener(stopped(`<${i}>${filler}`)));
      await new Promise((resolve) => setImmediate(resolve));
    }
    socket.on("data", (chunk) => (received += chunk));
    socket.resume();
    await vi.waitFor(() => expect(received).toContain("<99>"), 5_000);
    expect(received.match(/<\d+>/g)?.length).toBeLessThan(20);
    socket.destroy();
  });

  it("ends open streams when the server closes", async () => {
    const stream = openEvents();
    await vi.waitFor(() => expect(stream.text).not.toBe(""));
    const before = Date.now();
    await server.close();
    expect(Date.now() - before).toBeLessThan(1_000);
    await vi.waitFor(() => expect(stream.closed).toBe(true));
    expect(listeners.size).toBe(0);
  });
});
