import { NOT_RUNNING } from "./runtime";

const PROTOCOL = "2025-06-18";
const TIMEOUT = 15_000;

/** T3 no longer accepts the sign-in. */
export class SignedOutError extends Error {}
/** T3 could not be reached. */
export class UnreachableError extends Error {}
/** T3 understood the call and refused it. `message` is T3's own wording. */
export class RefusedError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface McpClient {
  call<T>(tool: string, input: object): Promise<T>;
}

/** The small part of MCP over HTTP that Orcha needs: open a session and call tools. */
export function createMcpClient(origin: string, token: string): McpClient {
  let session: Promise<string | null> | null = null;
  let nextId = 1;

  const send = async (message: object, sessionId: string | null) => {
    let response: Response;
    try {
      response = await fetch(`${origin}/mcp`, {
        method: "POST",
        redirect: "error",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": PROTOCOL,
          ...(sessionId === null ? {} : { "mcp-session-id": sessionId }),
        },
        body: JSON.stringify({ jsonrpc: "2.0", ...message }),
        signal: AbortSignal.timeout(TIMEOUT),
      });
      return { status: response.status, sessionId: response.headers.get("mcp-session-id"), type: response.headers.get("content-type") ?? "", body: await response.text() };
    } catch (error) {
      throw new UnreachableError((error as Error).name === "TimeoutError" ? "T3 Code isn't answering." : NOT_RUNNING);
    }
  };
  const check = (status: number) => {
    if (status === 401) throw new SignedOutError("Orcha is signed out of T3 Code.");
    if (status < 200 || status > 299) throw new UnreachableError("T3 Code gave an unexpected answer.");
  };
  const open = async () => {
    const reply = await send({ id: nextId++, method: "initialize", params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: "Orcha", version: "1" } } }, null);
    check(reply.status);
    check((await send({ method: "notifications/initialized" }, reply.sessionId)).status);
    return reply.sessionId;
  };
  const opened = () => {
    const opening = (session ??= open());
    opening.catch(() => {
      if (session === opening) session = null;
    });
    return opening;
  };

  return {
    async call<T>(tool: string, input: object) {
      const id = nextId++;
      const message = { id, method: "tools/call", params: { name: tool, arguments: input } };
      const used = opened();
      let reply = await send(message, await used);
      if (reply.status === 400 || reply.status === 404) {
        // T3 forgets sessions when it restarts. It refused the call unread, so it is safe to repeat.
        if (session === used) session = null;
        reply = await send(message, await opened());
      }
      check(reply.status);
      return readResult(reply.type.includes("text/event-stream") ? eventData(reply.body) : [reply.body], id) as T;
    },
  };
}

const eventData = (body: string) =>
  body.split(/\r?\n\r?\n/).map((event) =>
    event
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n"),
  );

interface ToolReply {
  readonly id?: number;
  readonly error?: { readonly message?: string };
  readonly result?: { readonly isError?: boolean; readonly structuredContent?: unknown; readonly content?: readonly { readonly text?: string }[] };
}

function readResult(messages: readonly string[], id: number): unknown {
  for (const text of messages) {
    const reply = parse(text) as ToolReply | null;
    if (reply === null || typeof reply !== "object" || reply.id !== id) continue;
    if (reply.error) throw new RefusedError("protocol", reply.error.message ?? "T3 Code refused the request.");
    const first = reply.result?.content?.[0]?.text ?? "";
    const value = (reply.result?.structuredContent ?? parse(first)) as { _tag?: string; code?: string; message?: string } | null;
    const failed = reply.result?.isError === true || value?._tag === "OrchestratorMcpFailure";
    if (failed) throw new RefusedError(value?.code ?? "unknown", value?.message ?? (first || "T3 Code refused the request."));
    if (value !== null && typeof value === "object") return value;
  }
  throw new UnreachableError("T3 Code gave an unexpected answer.");
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
