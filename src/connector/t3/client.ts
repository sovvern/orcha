import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Access, Agent, ConnectionState, OrchaClient, PullRequest, SignIn, Snapshot, UsageSummary } from "../../shared/contract";
import type { createGitReader } from "../git";
import type { createUsageReader, UsageResult } from "../usage";
import { buildTeam, type Details, isClaude, type Team } from "./agents";
import { readMessages, readQuestions, sendAnswer } from "./conversation";
import { createMcpClient, type McpClient, RefusedError, SignedOutError } from "./mcp";
import { codeCommand, revoke, type SignInAttempt, startSignIn } from "./oauth";
import type { FindT3 } from "./runtime";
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
const LONGEST_PAUSE = 30_000;
/** T3 also rejects a good sign-in when its own check fails for a moment. */
const REJECTIONS = 5;
/** Never keep T3 busy for more than about a tenth of the time, but never wait very long either. */
export const pauseAfter = (took: number, interval: number) => Math.min(LONGEST_PAUSE, Math.max(interval, took * 10));
const NO_TEAM: Team = { agents: [], folders: new Map(), usage: { own: new Map(), folders: [] } };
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
  let team = NO_TEAM;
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
  /** How often in a row T3 did not accept the sign-in. */
  let rejections = 0;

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
    rejections = 0;
    team = NO_TEAM;
    titles = new Map();
    used = null;
    usageReadAt = 0;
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
      rejections = 0;
      const known = threads.filter((thread) => details.has(thread.threadId));
      titles = new Map(threads.map((thread) => [thread.threadId, thread.title]));
      team = buildTeam(known, new Map([...details].map(([id, cached]) => [id, cached.details])), projects, repositoryOf);
      const today = new Date().setHours(0, 0, 0, 0);
      otherProviders = known.some((thread) => !thread.readOnly && !isClaude(thread) && Date.parse(thread.updatedAt) >= today);
      publishTeam(signedIn.access);
      // Large logs take a while the first time, and the map should not wait for them.
      void refreshUsage(started);
    } catch (error) {
      if (!current()) return;
      if (error instanceof SignedOutError) {
        const rejected = connection;
        if (rejected !== null && ++rejections < REJECTIONS) return;
        forget();
        publish({ kind: "signed-out", signIn: null });
        if (rejected !== null) {
          store.clear().catch(() => {});
          revoke(rejected.origin, rejected.signedIn.token).catch(() => {});
        }
      } else {
        rejections = 0;
        publish({ kind: "disconnected", reason: error instanceof RefusedError ? "T3 Code gave an unexpected answer." : (error as Error).message, last });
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
    // A timer can be left from before the sign-in link was ready.
    if (polling || attempt !== null) return;
    const began = Date.now();
    polling = poll().finally(() => {
      polling = null;
      schedule(pauseAfter(Date.now() - began, interval));
    });
  };
  /** Look again right after a change the person made, once any look already under way is over. */
  const refreshSoon = () => {
    void (polling ?? Promise.resolve()).then(() => schedule(0));
  };

  /** Leaves the sign-in screen: back to the earlier sign-in, or to signed-out without one. */
  const leaveSignIn = async () => {
    const started = era;
    const earlier = connection !== null || (await store.load()) !== null;
    if (started !== era || closed) return;
    if (state.kind === "signed-out") {
      if (!earlier) publish({ kind: "signed-out", signIn: null });
      else publish(last ? { kind: "connected", snapshot: last } : { kind: "connecting" });
    }
    refreshSoon();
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
      if (started === era) await leaveSignIn();
      throw error;
    }
    if (started !== era || closed) return next.cancel();
    attempt = next;
    // A look that began while the link was being made must not replace it.
    era++;
    const signIn: SignIn = { access, url: next.url, codeCommand: codeCommand(access), problem };
    publish({ kind: "signed-out", signIn });
    next.result.then(
      async (signedIn) => {
        if (attempt !== next) return void revoke(origin, signedIn.token).catch(() => {});
        const previous = connection ? Promise.resolve(connection.signedIn) : store.load();
        attempt = null;
        era++;
        forget();
        connection = { signedIn, origin, mcp: createMcpClient(origin, signedIn.token) };
        publish({ kind: "connecting" });
        refreshSoon();
        // If it cannot be saved, it works until Orcha stops, and the earlier one is still there after that.
        const saved = await store.save(signedIn).then(() => true, () => false);
        const old = await previous;
        if (old && saved) await revoke(origin, old.token);
      },
      async (error: Error) => {
        if (attempt === next) await beginSignIn(access, error.message);
      },
    ).catch(() => {
      // Either T3 is closed, which `beginSignIn` has shown, or an old sign-in stays listed in T3 until it expires.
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
    async cancelSignIn() {
      // If the approval was just accepted there is no attempt left, and its connection stays.
      era++;
      attempt?.cancel();
      attempt = null;
      await leaveSignIn();
    },
    async signOut() {
      era++;
      attempt?.cancel();
      attempt = null;
      clearTimeout(timer);
      // The store works in order: whatever is read or saved after this no longer meets the old sign-in.
      const found = connection ? Promise.resolve(connection.signedIn) : store.load();
      // A file that cannot be deleted holds a token that is about to be revoked.
      const cleared = store.clear().catch(() => {});
      forget();
      publish({ kind: "signed-out", signIn: null });
      const signedIn = await found;
      await cleared;
      if (signedIn === null) return;
      try {
        await revoke(await findT3(), signedIn.token);
      } catch {
        throw new Error("Orcha forgot its sign-in, but T3 Code didn't confirm. To be sure, remove Orcha in T3 Code under Settings, Sharing & access.");
      }
    },
    async questions(id) {
      return agent(id).waitingFor === "question" ? readQuestions(connected().mcp, id).catch(explain) : [];
    },
    async answer(id, questionId, answers) {
      const { mcp } = writable();
      await sendAnswer(mcp, agent(id).id, questionId, answers).catch(explain);
      refreshSoon();
    },
    async messages(id) {
      return readMessages(connected().mcp, agent(id).id, (sender) => titles.get(sender) ?? null).catch(explain);
    },
    async sendMessage(id, text) {
      const { mcp } = writable();
      if (!agent(id).canMessage) throw new Error("This agent runs inside its manager. Message the manager instead.");
      const message = text.trim();
      if (!message) throw new Error("Write a message first.");
      await mcp.call("t3_thread_send", { threadId: id, message, mode: "auto", clientRequestId: crypto.randomUUID() }).catch(explain);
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

/** T3's own wording is meant for agents and can contain ids. */
const explain = (error: unknown): never => {
  if (!(error instanceof RefusedError)) throw error;
  if (error.code.endsWith("escalation_denied")) {
    throw new Error("This agent has more access than Orcha was given. Sign in again and choose Full access on T3 Code's page.");
  }
  if (error.code === "thread_not_found") throw new Error("This agent no longer exists.");
  throw new Error("T3 Code didn't accept this for this agent right now. Open T3 Code to see why.");
};

async function listThreads(mcp: McpClient): Promise<readonly Thread[]> {
  const first = await listOnce(mcp);
  if (first.complete) return [...first.threads.values()];
  // An agent that changes between two pages moves to the first one and is missed. A second look finds it.
  const second = await listOnce(mcp);
  return [...new Map([...first.threads, ...second.threads]).values()];
}

async function listOnce(mcp: McpClient): Promise<{ threads: ReadonlyMap<string, Thread>; complete: boolean }> {
  const threads = new Map<string, Thread>();
  const totals = new Set<number>();
  let cursor: number | null = 0;
  while (cursor !== null) {
    const page: ThreadList = await mcp.call("t3_thread_list", { allProjects: true, includeSubagents: true, limit: 100, cursor });
    for (const thread of page.threads) threads.set(thread.threadId, thread);
    cursor = page.nextCursor;
    totals.add(page.total);
  }
  return { threads, complete: totals.size === 1 && totals.has(threads.size) };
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
            hasQuestion: thread.waitingForInput === true && (await asksQuestion(mcp, read, id)),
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

const stateOf = (thread: Thread) => [thread.status, thread.waitingForInput === true, thread.pullRequestCount, thread.openPullRequestCount].join(" ");

/** Some providers' questions are missing from the thread itself. Approvals are in neither place. */
async function asksQuestion(mcp: McpClient, read: ThreadRead, threadId: string): Promise<boolean> {
  if (read.thread.pendingQuestionRequestIds?.length) return true;
  return (await mcp.call<{ requestIds: readonly string[] }>("t3_pending_request", { action: "list", threadId })).requestIds.length > 0;
}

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

function repositoryOf(folder: string): string | null {
  const entry = gitEntry(folder);
  return entry === null ? null : dirname(entry);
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
