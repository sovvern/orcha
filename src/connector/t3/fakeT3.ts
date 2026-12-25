import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { PendingQuestion, Project, Thread, ThreadPullRequest, TimelineItem } from "./types";

/** A small stand-in for T3 Code's sign-in and MCP endpoint. Only tests use it. */

export interface FakeThread extends Thread {
  readonly branch: string | null;
  readonly worktreePath: string | null;
  readonly items: readonly TimelineItem[];
  readonly questions?: Readonly<Record<string, readonly PendingQuestion[]>>;
  /** T3 leaves some providers' questions out of the thread itself. */
  readonly hideQuestions?: boolean;
  readonly pulls?: readonly ThreadPullRequest[];
}

export const thread = (threadId: string, changes: Partial<FakeThread> = {}): FakeThread => ({
  threadId,
  projectId: "p1",
  title: `Title of ${threadId}`,
  status: "running",
  providerInstanceId: "claudeAgent",
  model: "claude-example",
  waitingForInput: false,
  parentThreadId: null,
  relationshipToParent: null,
  updatedAt: new Date().toISOString(),
  branch: null,
  worktreePath: `/work/${threadId}`,
  items: [],
  ...changes,
});

export const item = (position: number, changes: Partial<TimelineItem> = {}): TimelineItem => ({
  position,
  visibility: "local",
  itemId: `item-${position}`,
  createdBy: "user",
  creationSource: "web",
  type: "user_message",
  text: `Text ${position}`,
  textTruncated: false,
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...changes,
});

export async function startFakeT3() {
  const fake = {
    origin: "",
    threads: [] as FakeThread[],
    projects: [{ id: "p1", title: "Shop", workspaceRoot: "/work/shop" }] as Project[],
    scope: "orchestration:read orchestration:operate settings:write source-control:write",
    calls: [] as { tool: string; input: Record<string, unknown> }[],
    tokens: new Set<string>(),
    revoked: [] as string[],
    sessions: new Set<string>(),
    /** How many characters fit in one text page, and how many threads in one list page. */
    textPage: 20_000,
    listPage: 2,
    stream: false,
    /** Answers the next call as if the sign-in were invalid. */
    refuseOnce: false,
    /** How long MCP calls take, in milliseconds. */
    delay: 0,
    /** How long T3 takes to answer a request for access. */
    signInDelay: 0,
    /** Moves the last thread to the front after the first page, as an update there would. */
    moveOnce: false,
    /** Removes the first thread after the first page. */
    archiveOnce: false,
    sendFailure: null as { code: string; message: string } | null,
    respondFailure: null as { code: string; message: string } | null,
    /** What T3's own command does: makes a code that works once. */
    async createCode() {
      const code = `pairing-${randomUUID()}`;
      pairingCodes.add(code);
      fake.codesMade.push(code);
      return code;
    },
    codesMade: [] as string[],
    /** What T3's approval receives. */
    decisions: [] as { authorization: Record<string, string>; decision: Record<string, string> }[],
    /** Changes what T3 sends back after an approval. */
    answerWith: {} as Record<string, string>,
    newToken() {
      const token = `token-${randomUUID()}`;
      fake.tokens.add(token);
      return token;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
  const pairingCodes = new Set<string>();
  const codes = new Map<string, { challenge: string; clientId: string; redirect: string }>();

  const refuse = (code: string, message: string) => ({ isError: true, structuredContent: { _tag: "OrchestratorMcpFailure", code, message } });
  const runTool = (tool: string, input: Record<string, unknown>) => {
    fake.calls.push({ tool, input });
    const ok = (structuredContent: unknown) => ({ structuredContent, content: [{ type: "text", text: JSON.stringify(structuredContent) }] });
    if (tool === "t3_project_list") return ok({ projects: fake.projects, nextCursor: null });
    if (tool === "t3_thread_list") {
      const from = Number(input.cursor ?? 0);
      const rows = fake.threads.slice(from, from + fake.listPage);
      const next = from + fake.listPage;
      const answer = ok({ threads: rows, nextCursor: next < fake.threads.length ? next : null, total: fake.threads.length });
      if (fake.moveOnce) fake.threads.unshift(fake.threads.pop()!);
      if (fake.archiveOnce) fake.threads.shift();
      fake.archiveOnce = false;
      fake.moveOnce = false;
      return answer;
    }
    const found = fake.threads.find((candidate) => candidate.threadId === input.threadId);
    if (!found) return refuse("thread_not_found", "No such thread.");
    if (tool === "t3_thread_read") {
      const cut = (one: TimelineItem, offset = 0): TimelineItem => {
        const size = Math.min(fake.textPage, Number(input.maxCharsPerItem ?? 500));
        const rest = (one.text ?? "").slice(offset);
        const more = rest.length > size;
        return { ...one, text: rest.slice(0, size), textTruncated: more, ...(more ? { nextTextOffset: offset + size } : {}) };
      };
      const limit = Number(input.limit ?? 10);
      const detail = { ...found, archived: false, pendingQuestionRequestIds: found.hideQuestions ? [] : Object.keys(found.questions ?? {}) };
      if (input.itemId) return ok({ thread: detail, items: found.items.filter((one) => one.itemId === input.itemId).map((one) => cut(one, Number(input.textOffset ?? 0))) });
      if (input.afterPosition !== undefined) return ok({ thread: detail, items: found.items.slice(0, limit).map((one) => cut(one)) });
      const older = found.items.filter((one) => one.position < Number(input.beforePosition ?? Infinity));
      const page = older.slice(-Math.min(limit, 2));
      return ok({ thread: detail, items: page.map((one) => cut(one)), ...(older.length > page.length ? { earlierPosition: page[0]!.position } : {}) });
    }
    if (tool === "list_thread_pull_requests") return ok({ pullRequests: found.pulls ?? [], chains: [], nextCursor: null });
    if (tool === "t3_thread_send") return fake.sendFailure ? refuse(fake.sendFailure.code, fake.sendFailure.message) : ok({ threadId: found.threadId });
    if (tool === "t3_pending_request") {
      if (input.action === "list") return ok({ requestIds: Object.keys(found.questions ?? {}) });
      const questions = found.questions?.[String(input.requestId)];
      if (!questions) return refuse("invalid_request", "No such request.");
      if (input.action === "respond" && fake.respondFailure) return refuse(fake.respondFailure.code, fake.respondFailure.message);
      return ok(input.action === "read" ? { requestId: input.requestId, questions } : { sequence: 1 });
    }
    return refuse("invalid_request", "Unknown tool.");
  };

  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const reply = (status: number, value?: unknown, headers = {}) => {
      response.writeHead(status, { "content-type": "application/json", ...headers });
      response.end(value === undefined ? "" : JSON.stringify(value));
    };
    if (request.url === "/oauth/mcp/register") return reply(201, { client_id: randomUUID(), ...JSON.parse(body) });
    if (request.url === "/oauth/mcp/decision") {
      if (fake.signInDelay) await new Promise((resolve) => setTimeout(resolve, fake.signInDelay));
      const asked = JSON.parse(body) as (typeof fake.decisions)[number];
      fake.decisions.push(asked);
      if (!pairingCodes.delete(asked.decision.code!)) return reply(400, { _tag: "AuthMcpApprovalError", message: `Unknown code ${asked.decision.code}` });
      const code = randomUUID();
      const { client_id: clientId, redirect_uri: redirect, code_challenge: challenge, state } = asked.authorization;
      codes.set(code, { challenge: challenge!, clientId: clientId!, redirect: redirect! });
      return reply(200, { redirectTo: `${redirect}?${new URLSearchParams({ code, state: state!, iss: fake.origin, ...fake.answerWith })}` });
    }
    if (request.url === "/oauth/mcp/revoke") {
      const token = new URLSearchParams(body).get("token")!;
      fake.revoked.push(token);
      fake.tokens.delete(token);
      return reply(200, {});
    }
    if (request.url === "/oauth/mcp/token") {
      const form = new URLSearchParams(body);
      const pending = codes.get(form.get("code") ?? "");
      codes.delete(form.get("code") ?? "");
      const proof = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
      const valid = pending && pending.challenge === proof && pending.clientId === form.get("client_id") && pending.redirect === form.get("redirect_uri") && form.get("resource") === `${fake.origin}/mcp`;
      if (!valid) return reply(400, { error: "invalid_grant" });
      return reply(200, { access_token: fake.newToken(), token_type: "Bearer", expires_in: 3600, scope: fake.scope });
    }
    if (request.url !== "/mcp") return reply(404);
    if (fake.delay) await new Promise((resolve) => setTimeout(resolve, fake.delay));
    if (fake.refuseOnce) {
      fake.refuseOnce = false;
      return reply(401, {});
    }
    if (!fake.tokens.has((request.headers.authorization ?? "").replace("Bearer ", ""))) return reply(401, { error: "invalid_mcp_credential" });
    const message = JSON.parse(body);
    if (message.method === "initialize") {
      const session = randomUUID();
      fake.sessions.add(session);
      return reply(200, { jsonrpc: "2.0", id: message.id, result: { protocolVersion: "2025-06-18" } }, { "mcp-session-id": session });
    }
    if (!fake.sessions.has(String(request.headers["mcp-session-id"]))) return reply(404);
    if (message.method !== "tools/call") return reply(202);
    const result = { jsonrpc: "2.0", id: message.id, result: runTool(message.params.name, message.params.arguments) };
    if (!fake.stream) return reply(200, result);
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.end(`event: message\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}\n\nevent: message\ndata: ${JSON.stringify(result)}\n\n`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  fake.origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return fake;
}

export type FakeT3 = Awaited<ReturnType<typeof startFakeT3>>;
