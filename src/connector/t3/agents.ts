import type { Agent, AgentRole, AgentStatus, PullRequest } from "../../shared/contract";
import type { UsageRequest } from "../usage";
import type { Project, Thread } from "./types";

/** What the thread list does not say. Read once per thread, and again when the thread changes. */
export interface Details {
  /** Who sent the first message, which is who started a launched thread. */
  readonly sender: string | null;
  readonly branch: string | null;
  readonly worktreePath: string | null;
  readonly hasQuestion: boolean;
  readonly pullRequests: readonly PullRequest[];
}

export interface Team {
  /** Tokens are filled in by whoever has them. */
  readonly agents: readonly Agent[];
  readonly folders: ReadonlyMap<string, string>;
  readonly usage: UsageRequest;
}

/** Finished agents leave the map after this long without activity. */
const KEEP = 24 * 60 * 60_000;
/** Subagents inside a session are many and short-lived, so they leave sooner. */
const KEEP_INNER = 15 * 60_000;

const WORKING = new Set(["preparing", "queued", "starting", "running", "waiting"]);

export function buildTeam(
  threads: readonly Thread[],
  details: ReadonlyMap<string, Details>,
  projects: ReadonlyMap<string, Project>,
  /** The folder of the repository a folder is in. null when there is none. */
  repositoryOf: (folder: string) => string | null,
  now = Date.now(),
): Team {
  const parents = findParents(threads, details);

  const folders = new Map<string, string>();
  const repositories = new Map<string, string>();
  const users = new Map<string, number>();
  const use = (key: string) => users.set(key, (users.get(key) ?? 0) + 1);
  for (const thread of threads) {
    const folder = details.get(thread.threadId)?.worktreePath ?? projects.get(thread.projectId)?.workspaceRoot;
    if (!folder) continue;
    folders.set(thread.threadId, folder);
    const repository = repositoryOf(folder);
    if (repository !== null) repositories.set(thread.threadId, repository);
    if (thread.readOnly) continue;
    use(`folder ${folderKey(folder)}`);
    if (repository !== null) use(`repository ${folderKey(repository)}`);
  }
  // Tokens belong to a folder, changes to a whole repository.
  const alone = (thread: Thread, kind: "folder" | "repository") => {
    const place = (kind === "folder" ? folders : repositories).get(thread.threadId);
    return place !== undefined && !thread.readOnly && users.get(`${kind} ${folderKey(place)}`) === 1;
  };

  // Subagents inside a session do not turn their parent into a manager.
  const managing = new Set(threads.filter((thread) => !thread.readOnly).map((thread) => parents.get(thread.threadId)?.id));
  const roleOf = (id: string): AgentRole => {
    const parent = parents.get(id);
    if (!parent) return "lead";
    // An agent that was launched as its own thread leads a part of the work, even before it has workers.
    return parent.source === "inferred" || managing.has(id) ? "manager" : "worker";
  };

  const shown = new Set<string>();
  for (const thread of threads) {
    const active = statusOf(thread) === "working" || statusOf(thread) === "needs-you";
    if (!active && now - Date.parse(thread.updatedAt) > (thread.readOnly ? KEEP_INNER : KEEP)) continue;
    // Keep everyone above a visible agent, so that no line on the map leads nowhere.
    for (let id: string | undefined = thread.threadId; id !== undefined && !shown.has(id); id = parents.get(id)?.id) shown.add(id);
  }

  const agents = threads
    .filter((thread) => shown.has(thread.threadId))
    .map((thread): Agent => {
      const id = thread.threadId;
      const detail = details.get(id);
      const parent = parents.get(id);
      const status = statusOf(thread);
      return {
        id,
        title: thread.title,
        role: roleOf(id),
        parentId: parent?.id ?? null,
        parentSource: parent?.source ?? null,
        status,
        waitingFor: status !== "needs-you" ? null : detail?.hasQuestion ? "question" : "approval",
        project: projects.get(thread.projectId)?.title ?? "Unknown project",
        model: thread.model,
        canMessage: !thread.readOnly,
        branch: detail?.branch ?? null,
        changes: !repositories.has(id) ? "none" : alone(thread, "repository") ? "own" : "shared",
        tokens: null,
        pullRequests: detail?.pullRequests ?? [],
        updatedAt: thread.updatedAt,
      };
    });

  return {
    agents,
    folders,
    usage: {
      own: new Map(threads.filter((thread) => isClaude(thread) && alone(thread, "folder")).map((thread) => [thread.threadId, folders.get(thread.threadId)!])),
      folders: [...new Set(folders.values())],
    },
  };
}

interface Parent {
  readonly id: string;
  readonly source: "reported" | "inferred";
}

function findParents(threads: readonly Thread[], details: ReadonlyMap<string, Details>): Map<string, Parent> {
  const known = new Set(threads.map((thread) => thread.threadId));
  const parents = new Map<string, Parent>();
  // Reported parents first, so that a guess can never displace one.
  for (const thread of threads) {
    // A fork continues a conversation on its own. Nobody manages it.
    if (thread.parentThreadId !== null && thread.relationshipToParent !== "fork" && known.has(thread.parentThreadId)) {
      parents.set(thread.threadId, { id: thread.parentThreadId, source: "reported" });
    }
  }
  for (const thread of threads) {
    const sender = details.get(thread.threadId)?.sender;
    if (!sender || !known.has(sender) || parents.has(thread.threadId)) continue;
    let above: string | undefined = sender;
    while (above !== undefined && above !== thread.threadId) above = parents.get(above)?.id;
    if (above === undefined) parents.set(thread.threadId, { id: sender, source: "inferred" });
  }
  return parents;
}

/** T3 names providers after their kind, then a label. Only Claude Code writes the logs that tokens are counted from. */
export const isClaude = (thread: Thread) => /^claudeAgent(_|$)/.test(thread.providerInstanceId);

export function statusOf(thread: Thread): AgentStatus {
  if (thread.waitingForInput) return "needs-you";
  // "waiting" without a question means it waits for its own workers or commands.
  if (WORKING.has(thread.status)) return "working";
  if (thread.status === "completed") return "done";
  return thread.status === "failed" ? "failed" : "idle";
}

const folderKey = (folder: string) => {
  const plain = folder.replaceAll("\\", "/").replace(/\/+$/, "");
  return /^[a-z]:/i.test(plain) ? plain.toLowerCase() : plain;
};
