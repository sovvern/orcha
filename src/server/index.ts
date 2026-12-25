import { randomBytes, timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import { readdir, readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, relative, sep } from "node:path";
import type { Access, Answers, ConnectionState, OrchaClient } from "../shared/contract";

export interface ServerOptions {
  /** What the API exposes. Same interface the browser uses. */
  readonly client: OrchaClient;
  /** Folder with the built app (index.html, assets/). */
  readonly appFolder: string;
  /** Default 0: any free port. */
  readonly port?: number;
}

export interface RunningServer {
  /** Address to open, with the per-run secret in the fragment: http://127.0.0.1:PORT/#secret=... */
  readonly url: string;
  close(): Promise<void>;
}

const HOST = "127.0.0.1";
const BODY_LIMIT = 256 * 1024;
/** Only tests change these. */
const TIMING = { heartbeatMs: 15_000, requestTimeoutMs: 15_000 };

const HEADERS = {
  "Content-Security-Policy":
    "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; " +
    "connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cross-Origin-Opener-Policy": "same-origin",
};

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

type Body = Record<string, unknown>;

const isObject = (value: unknown): value is Body => typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown, max: number): value is string => typeof value === "string" && value.length <= max;

function text(body: Body, name: string, max = 500): string {
  const value = body[name];
  if (!isText(value, max) || value === "") throw new Error(`"${name}" is missing, too long or not text.`);
  return value;
}

function access(body: Body): Access {
  if (body.access !== "read-only" && body.access !== "messaging") throw new Error('"access" must be "read-only" or "messaging".');
  return body.access;
}

function answers(body: Body): Answers {
  const entries = isObject(body.answers) ? Object.entries(body.answers) : null;
  const valid = entries?.every(
    ([id, chosen]) =>
      // Harmless here, but it would change the prototype of any object it is copied into later.
      id !== "__proto__" && id.length <= 500 && Array.isArray(chosen) && chosen.length <= 100 && chosen.every((answer) => isText(answer, 20_000)),
  );
  if (!entries || !valid || entries.length > 100) throw new Error('"answers" must be lists of text by question part.');
  return Object.fromEntries(entries) as Answers;
}

/** Every POST the API accepts. A Map, so that names like "constructor" are not found. */
const METHODS = new Map<string, (client: OrchaClient, body: Body) => Promise<unknown>>([
  ["signIn", (client, body) => client.signIn(access(body))],
  ["cancelSignIn", (client) => client.cancelSignIn()],
  ["signOut", (client) => client.signOut()],
  ["questions", (client, body) => client.questions(text(body, "agentId"))],
  ["answer", (client, body) => client.answer(text(body, "agentId"), text(body, "questionId"), answers(body))],
  ["messages", (client, body) => client.messages(text(body, "agentId"))],
  ["sendMessage", (client, body) => client.sendMessage(text(body, "agentId"), text(body, "text", 100_000))],
  ["changes", (client, body) => client.changes(text(body, "agentId"))],
  ["diff", (client, body) => client.diff(text(body, "agentId"), text(body, "changeId"), text(body, "path", 4_096))],
]);

/** Only what is in the folder at the start can ever be served, so a request never becomes a file path. */
async function readApp(folder: string): Promise<Map<string, Buffer>> {
  const files = new Map<string, Buffer>();
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    files.set(`/${relative(folder, path).split(sep).join("/")}`, await readFile(path));
  }
  if (!files.has("/index.html")) throw new Error("The Orcha app has not been built: index.html is missing.");
  return files;
}

function sendJson(res: ServerResponse, status: number, value: unknown) {
  const body = JSON.stringify(value);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(body) }).end(body);
}

const refuse = (res: ServerResponse, status: number, error: string) => sendJson(res, status, { error });

/** The body as text, or null when it is over the limit. The rest of a large body is read and dropped. */
function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size <= BODY_LIMIT) return chunks.push(chunk);
      chunks.length = 0;
      resolve(null);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("close", () => reject(new Error("The request was cut off.")));
  });
}

function parseObject(json: string): Body | null {
  try {
    const value: unknown = JSON.parse(json);
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

function sendEvents(res: ServerResponse, client: OrchaClient, heartbeatMs: number) {
  let waiting: ConnectionState | null = null;
  let blocked = false;
  // While the reader is slow, only the newest state is kept.
  const flush = () => {
    if (blocked || !waiting) return;
    const data = JSON.stringify(waiting);
    waiting = null;
    blocked = !res.write(`data: ${data}\n\n`);
  };
  res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8" });
  res.on("drain", () => {
    blocked = false;
    flush();
  });
  const unsubscribe = client.subscribe((state) => {
    waiting = state;
    flush();
  });
  const heartbeat = setInterval(() => {
    if (!blocked) blocked = !res.write(": still here\n\n");
  }, heartbeatMs);
  res.on("close", () => {
    clearInterval(heartbeat);
    unsubscribe();
  });
}

export async function startServer({ client, appFolder, port = 0 }: ServerOptions, timing = TIMING): Promise<RunningServer> {
  const app = await readApp(appFolder);
  const secret = randomBytes(32).toString("base64url");
  const expected = Buffer.from(secret);
  let host = "";

  const hasSecret = (req: IncomingMessage) => {
    const given = Buffer.from(String(req.headers["x-orcha-secret"] ?? ""));
    return given.length === expected.length && timingSafeEqual(given, expected);
  };

  const handleApi = async (req: IncomingMessage, res: ServerResponse, path: string) => {
    res.setHeader("Cache-Control", "no-store");
    const site = req.headers["sec-fetch-site"];
    if (site !== undefined && site !== "same-origin" && site !== "none") return refuse(res, 403, "Other websites can't use Orcha.");
    if (!hasSecret(req)) return refuse(res, 401, "This page is out of date. Open Orcha again.");

    const name = path.slice("/api/".length);
    const method = METHODS.get(name);
    if (!method && name !== "events") return refuse(res, 404, "Not found.");
    const verb = method ? "POST" : "GET";
    if (req.method !== verb) {
      res.setHeader("Allow", verb);
      return refuse(res, 405, "This can't be used that way.");
    }
    if (!method) return sendEvents(res, client, timing.heartbeatMs);

    if (req.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !== "application/json") return refuse(res, 415, "The request must be JSON.");
    const json = await readBody(req);
    if (json === null) return refuse(res, 413, "That is too long to send.");
    const body = parseObject(json);
    if (!body) return refuse(res, 400, "The request must be a JSON object.");

    let result: unknown;
    try {
      result = await method(client, body);
    } catch (error) {
      return refuse(res, 400, error instanceof Error && error.message ? error.message : "That didn't work.");
    }
    sendJson(res, 200, result ?? null);
  };

  // The app files are the only thing served without the secret: a browser cannot send a header
  // while opening a page, and these files are the same for everyone and contain nothing private.
  const handleApp = (req: IncomingMessage, res: ServerResponse, path: string) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.setHeader("Allow", "GET, HEAD");
      return refuse(res, 405, "This can't be used that way.");
    }
    const name = path === "/" ? "/index.html" : path;
    const file = app.get(name);
    if (!file) return refuse(res, 404, "Not found.");
    res.writeHead(200, {
      "Content-Type": CONTENT_TYPES[extname(name)] ?? "application/octet-stream",
      "Content-Length": file.length,
      // The build puts a hash of the content in every name under assets/.
      "Cache-Control": name.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache",
    });
    res.end(req.method === "HEAD" ? undefined : file);
  };

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    for (const [name, value] of Object.entries(HEADERS)) res.setHeader(name, value);
    // Stops DNS rebinding, where another website's name is pointed at this computer.
    if (req.headers.host !== host) return refuse(res, 403, "This page is out of date. Open Orcha again.");
    const { origin } = req.headers;
    if (origin === undefined ? req.method === "POST" : origin !== `http://${host}`) return refuse(res, 403, "Other websites can't use Orcha.");

    // Compared exactly as sent. Nothing is decoded or normalised.
    const url = req.url ?? "";
    if (/^\/api(?![^/?])/.test(url)) return handleApi(req, res, url);
    handleApp(req, res, url.split("?")[0] ?? "");
  };

  const server = createServer(
    {
      requestTimeout: timing.requestTimeoutMs,
      connectionsCheckingInterval: Math.min(5_000, timing.requestTimeoutMs),
      requireHostHeader: false, // Checked above, with the same answer as a wrong one.
    },
    (req, res) => {
      // A browser that goes away mid-request must not stop the server.
      req.on("error", () => {});
      res.on("error", () => {});
      handle(req, res).catch(() => {
        if (res.headersSent) res.destroy();
        else refuse(res, 500, "Something went wrong in Orcha.");
      });
    },
  );
  server.listen(port, HOST);
  await once(server, "listening");
  server.on("error", () => {});
  host = `${HOST}:${(server.address() as AddressInfo).port}`;

  return {
    url: `http://${host}/#secret=${secret}`,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
