import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Access, Agent, ConnectionState, OrchaClient, PullRequest, SignIn, Snapshot, UsageSummary } from "../../shared/contract";
import type { createGitReader } from "../git";
import type { createUsageReader, UsageResult } from "../usage";
import { buildTeam, type Details, type Team } from "./agents";
import { readMessages, readQuestions, sendAnswer } from "./conversation";
import { createMcpClient, type McpClient, RefusedError, SignedOutError } from "./mcp";
import { codeCommand, revoke, type SignInAttempt, startSignIn } from "./oauth";
import { type FindT3, NOT_RUNNING } from "./runtime";
import type { StoredSignIn, TokenStore } from "./tokenStore";
import type { Project, ProjectList, Thread, ThreadList, ThreadPullRequest, ThreadRead } from "./types";

export interface T3Options {
  readonly findT3: FindT3;
  readonly store: TokenStore;
  readonly usage: ReturnType<typeof createUsageReader>;
  readonly git: ReturnType<typeof createGitReader>;
  /** Shortest time between two looks at T3, in milliseconds. */
  readonly interval?: number;
}

export interface T3Client extends OrchaClient {
  /** Stops all timers and open sign-ins. */
  close(): void;
}

const USAGE_INTERVAL = 5_000;
const PROJECTS_INTERVAL = 60_000;
/** A working agent changes every second, but its branch and folder hardly ever do. */
const DETAILS_INTERVAL = 10_000;
const READERS = 6;
const READ_ONLY = "Orcha is connected as read-only.";

interface CachedDetails {
  readonly details: Details;
  readonly updatedAt: string;
  readonly state: string;
  readonly readAt: number;
}

export function createT3Client({ findT3, store, usage, git, interval = 2_000 }: T3Options): T3Client {
  const listeners = new Set<(state: ConnectionState) => void>();
  let state: ConnectionState = { kind: "connecting" };
  let last: Snapshot | null = null;
  let connection: { readonly signedIn: StoredSignIn; readonly origin: string; readonly mcp: McpClient } | null = null;
  let attempt: SignInAttempt | null = null;
  let team: Team = { agents: [], folders: new Map(), usage: { own: new Map(), folders: [] } };
  let titles = new Map<string, string>();
  let details = new Map<string, CachedDetails>();
  let projects = new Map<string, Project>();
  let projectsReadAt = 0;
  let otherProviders = false;
  let used: UsageResult | null = null;
  let usageReadAt = 0;
  let readingUsage = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Goes up whenever the person signs in or out, so that older work in flight is dropped. */
  let era = 0;
  let polling: Promise<void> | null = null;
  let closed = false;

  const publish = (next: ConnectionState) => {
    if (JSON.stringify(comparable(next)) === JSON.stringify(comparable(state))) return;
    state = next;
    for (const listener of [...listeners]) listener(next);
  };

  const publishTeam = (access: Access) => {
    const summary: UsageSummary = { today: used?.today ?? null, partial: used !== null && (used.partial || otherProviders), limits: [] };
    const agents = team.agents.map((agent): Agent => ({ ...agent, tokens: used?.tokens.get(agent.id) ?? null }));
    last = { capturedAt: new Date().toISOString(), access, agents, usage: summary };
    publish({ kind: "connected", snapshot: last });
  };

  const forget = () => {
    connection = null;
    last = null;
    details = new Map();
    projects = new Map();
    projectsReadAt = 0;
  };

  /** Finds T3 again each time, because its port can change when it restarts. */
  const connect = async (current: () => boolean) => {
    const signedIn = connection?.signedIn ?? (await store.load());
    if (signedIn === null) throw new SignedOutError("Orcha is signed out of T3 Code.");
    const origin = await findT3();
    // Signing in or out in the meantime has already settled the connection.
    if (!current()) return null;
    if (connection?.origin !== origin || connection.signedIn !== signedIn) {
      connection = { signedIn, origin, mcp: createMcpClient(origin, signedIn.token) };
    }
    return connection;
  };

  const poll = async () => {
    const started = era;
    const current = () => started === era && !closed;
    try {
      const connected = await connect(current);
      if (connected === null) return;
      const { mcp, signedIn } = connected;
      const threads = await listThreads(mcp);
      if (Date.now() - projectsReadAt > PROJECTS_INTERVAL || threads.some((thread) => !projects.has(thread.projectId))) {
        projects = await listProjects(mcp);
        projectsReadAt = Date.now();
      }
      await refreshDetails(mcp, threads, details);
      if (!current()) return;
      const known = threads.filter((thread) => details.has(thread.threadId));
      titles = new Map(threads.map((thread) => [thread.threadId, thread.title]));
      team = buildTeam(known, new Map([...details].map(([id, cached]) => [id, cached.details])), projects, isRepository);
      const today = new Date().setHours(0, 0, 0, 0);
      otherProviders = known.some((thread) => !thread.readOnly && !/claude/i.test(thread.providerInstanceId) && Date.parse(thread.updatedAt) >= today);
      publishTeam(signedIn.access);
      // Large logs take a while the first time, and the map should not wait for them.
      void refreshUsage(started);
    } catch (error) {
      if (!current()) return;
      if (error instanceof SignedOutError) {
        // Only T3 itself refusing the sign-in ends it. Nothing saved means there is nothing to remove.
        if (connection !== null) await store.clear();
        forget();
        publish({ kind: "signed-out", signIn: null });
      } else {
        publish({ kind: "disconnected", reason: error instanceof Error ? error.message : NOT_RUNNING, last });
      }
    }
  };

  const refreshUsage = async (started: number) => {
    if (readingUsage || Date.now() - usageReadAt < USAGE_INTERVAL) return;
    readingUsage = true;
    try {
      const result = await usage.read(team.usage);
      if (started !== era || closed) return;
      used = result;
      if (state.kind === "connected") publishTeam(state.snapshot.access);
    } catch {
      // Usage is extra. The next round tries again, and until then the last numbers stay.
    } finally {
      readingUsage = false;
      usageReadAt = Date.now();
    }
  };

  const schedule = (delay: number) => {
    clearTimeout(timer);
    if (closed || listeners.size === 0 || attempt !== null || state.kind === "signed-out") return;
    timer = setTimeout(run, delay);
  };
  const run = () => {
    clearTimeout(timer);
    if (polling) return;
    const began = Date.now();
    polling = poll().finally(() => {
      polling = null;
      // Never keep T3 busy for more than about a tenth of the time.
      schedule(Math.max(interval, (Date.now() - began) * 10));
    });
  };
  /** Look again right after a change the person made, once any look already under way is over. */
  const refreshSoon = () => {
    void (polling ?? Promise.resolve()).then(() => schedule(0));
  };

  const beginSignIn = async (access: Access, problem: string | null) => {
    const started = ++era;
    attempt?.cancel();
    attempt = null;
    clearTimeout(timer);
    let origin: string;
    let next: SignInAttempt;
    try {
      origin = await findT3();
      next = await startSignIn(origin, access);
    } catch (error) {
      if (started === era) {
        // Nothing changed: an earlier connection carries on, and a cancelled link disappears.
        if (state.kind === "signed-out") publish({ kind: "signed-out", signIn: null });
        else schedule(0);
      }
      throw error;
    }
    if (started !== era || closed) return next.cancel();
    attempt = next;
    const signIn: SignIn = { access, url: next.url, codeCommand: codeCommand(access), problem };
    publish({ kind: "signed-out", signIn });
    next.result.then(
      async (signedIn) => {
        if (attempt !== next) return void revoke(origin, signedIn.token).catch(() => {});
        const previous = connection?.signedIn ?? (await store.load());
        // If it cannot be saved, it still works until Orcha stops.
        await store.save(signedIn).catch(() => {});
        attempt = null;
        era++;
        forget();
        connection = { signedIn, origin, mcp: createMcpClient(origin, signedIn.token) };
        publish({ kind: "connecting" });
        refreshSoon();
        if (previous) revoke(origin, previous.token).catch(() => {});
      },
      async (error: Error) => {
        if (attempt !== next) return;
        attempt = null;
        await beginSignIn(access, error.message);
      },
    ).catch(() => {
      attempt = null;
      publish({ kind: "signed-out", signIn: null });
    });
  };

  const agent = (id: string) => {
    const found = team.agents.find((candidate) => candidate.id === id);
    if (!found) throw new Error("This agent is no longer on the map.");
    return found;
  };
  const connected = () => {
    if (connection === null || state.kind !== "connected") throw new Error("Orcha isn't connected to T3 Code right now.");
    return connection;
  };
  const writable = () => {
    const current = connected();
    if (current.signedIn.access !== "messaging") throw new Error(READ_ONLY);
    return current;
  };
  /** What git needs to compare an agent with its parent. null when changes cannot be told apart. */
  const workspace = async (id: string) => {
    const found = agent(id);
    const folder = team.folders.get(id);
    if (found.changes !== "own" || folder === undefined) return null;
    const parent = team.agents.find((candidate) => candidate.id === found.parentId);
    // T3 names no branch for an agent that works in the project folder itself.
    const parentBranch = parent?.branch ?? (await currentBranch(team.folders.get(parent?.id ?? "")));
    return { folder, parentBranch };
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      listener(state);
      if (listeners.size === 1 && attempt === null) run();
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) clearTimeout(timer);
      };
    },
    signIn: (access) => beginSignIn(access, null),
    async signOut() {
      era++;
      attempt?.cancel();
      attempt = null;
      clearTimeout(timer);
      const signedIn = connection?.signedIn ?? (await store.load());
      await store.clear();
      forget();
      publish({ kind: "signed-out", signIn: null });
      if (signedIn === null) return;
      try {
        await revoke(await findT3(), signedIn.token);
      } catch {
        throw new Error("Orcha forgot its sign-in, but T3 Code didn't confirm. To be sure, remove Orcha in T3 Code under Settings, Sharing & access.");
      }
    },
    async questions(id) {
      return agent(id).waitingFor === "question" ? readQuestions(connected().mcp, id) : [];
    },
    async answer(id, questionId, answers) {
      const { mcp } = writable();
      await sendAnswer(mcp, agent(id).id, questionId, answers);
      refreshSoon();
    },
    async messages(id) {
      return readMessages(connected().mcp, agent(id).id, (sender) => titles.get(sender) ?? null);
    },
    async sendMessage(id, text) {
      const { mcp, signedIn } = writable();
      if (!agent(id).canMessage) throw new Error("This agent runs inside its manager. Message the manager instead.");
      const message = text.trim();
      if (!message) throw new Error("Write a message first.");
      try {
        await mcp.call("t3_thread_send", { threadId: id, message, mode: "auto", clientRequestId: crypto.randomUUID() });
      } catch (error) {
        if (error instanceof RefusedError && error.code.endsWith("escalation_denied") && !signedIn.full) {
          throw new Error("This agent has more access than Orcha was given. Sign in again and choose Full access on T3 Code's page to message it.");
        }
        throw error;
      }
      refreshSoon();
    },
    async changes(id) {
      const where = await workspace(id);
      return where === null ? [] : git.changes(where);
    },
    async diff(id, change, path) {
      const where = await workspace(id);
      if (where === null) throw new Error("This change no longer exists.");
      return git.diff(where, change, path);
    },
    close() {
      closed = true;
      clearTimeout(timer);
      attempt?.cancel();
      listeners.clear();
    },
  };
}

/** The time of capture alone is not news. */
const comparable = (state: ConnectionState) => {
  if (state.kind === "connected") return { ...state, snapshot: { ...state.snapshot, capturedAt: "" } };
  if (state.kind === "disconnected" && state.last) return { ...state, last: { ...state.last, capturedAt: "" } };
  return state;
};

async function listThreads(mcp: McpClient): Promise<readonly Thread[]> {
  const found = new Map<string, Thread>();
  let cursor: number | null = 0;
  while (cursor !== null) {
    const page: ThreadList = await mcp.call("t3_thread_list", { allProjects: true, includeSubagents: true, limit: 100, cursor });
    for (const thread of page.threads) found.set(thread.threadId, thread);
    cursor = page.nextCursor;
  }
  return [...found.values()];
}

async function listProjects(mcp: McpClient): Promise<Map<string, Project>> {
  const found = new Map<string, Project>();
  let cursor: number | null = 0;
  while (cursor !== null) {
    const page: ProjectList = await mcp.call("t3_project_list", { limit: 100, cursor });
    for (const project of page.projects) found.set(project.id, project);
    cursor = page.nextCursor;
  }
  return found;
}

/** Reads what the list leaves out, only for threads that are new or changed. */
async function refreshDetails(mcp: McpClient, threads: readonly Thread[], cache: Map<string, CachedDetails>): Promise<void> {
  const now = Date.now();
  const listed = new Set(threads.map((thread) => thread.threadId));
  for (const id of cache.keys()) if (!listed.has(id)) cache.delete(id);

  const stale = threads.filter((thread) => {
    const known = cache.get(thread.threadId);
    if (!known || known.state !== stateOf(thread)) return true;
    return known.updatedAt !== thread.updatedAt && (thread.waitingForInput === true || now - known.readAt > DETAILS_INTERVAL);
  });
  const readNext = async () => {
    for (let thread = stale.shift(); thread; thread = stale.shift()) {
      const id = thread.threadId;
      const known = cache.get(id)?.details;
      try {
        const read = await mcp.call<ThreadRead>("t3_thread_read", { threadId: id, afterPosition: -1, limit: 1, maxCharsPerItem: 1 });
        if (read.thread.archived) {
          cache.delete(id);
          continue;
        }
        const first = read.items[0];
        cache.set(id, {
          updatedAt: thread.updatedAt,
          state: stateOf(thread),
          readAt: now,
          details: {
            // An inherited message was sent to the thread this one was copied from.
            sender: known?.sender ?? (first?.type === "user_message" && first.visibility === "local" ? (first.senderThreadId ?? null) : null),
            branch: read.thread.branch,
            worktreePath: read.thread.worktreePath,
            hasQuestion: (read.thread.pendingQuestionRequestIds ?? []).length > 0,
            pullRequests: await readPullRequests(mcp, thread, known?.pullRequests ?? []),
          },
        });
      } catch (error) {
        // The thread can disappear between the list and this call.
        if (!(error instanceof RefusedError)) throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: READERS }, readNext));
}

const stateOf = (thread: Thread) => `${thread.status} ${thread.waitingForInput === true} ${thread.pullRequestCount ?? 0}`;

async function readPullRequests(mcp: McpClient, thread: Thread, known: readonly PullRequest[]): Promise<readonly PullRequest[]> {
  if (!thread.pullRequestCount) return [];
  try {
    const { pullRequests } = await mcp.call<{ pullRequests: readonly ThreadPullRequest[] }>("list_thread_pull_requests", { threadId: thread.threadId });
    return pullRequests
      .filter((pull) => /^https?:\/\//i.test(pull.url))
      .map((pull) => ({ number: pull.number, title: pull.title ?? `Pull request ${pull.number}`, url: pull.url, state: pull.state ?? "open" }));
  } catch (error) {
    if (!(error instanceof RefusedError)) throw error;
    return known;
  }
}

function isRepository(folder: string): boolean {
  return gitEntry(folder) !== null;
}

function gitEntry(folder: string): string | null {
  for (let at = folder; ; at = dirname(at)) {
    if (existsSync(join(at, ".git"))) return join(at, ".git");
    if (dirname(at) === at) return null;
  }
}

async function currentBranch(folder: string | undefined): Promise<string | null> {
  const entry = folder === undefined ? null : gitEntry(folder);
  if (entry === null) return null;
  // In a worktree .git is a file that names the real folder. T3 reports the branch of those itself.
  const head = await readFile(join(entry, "HEAD"), "utf8").catch(() => "");
  return /^ref: refs\/heads\/(.+)$/m.exec(head)?.[1] ?? null;
}
