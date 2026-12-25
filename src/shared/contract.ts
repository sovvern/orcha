/**
 * The shared data format. The connector and server produce it, the interface consumes it.
 * Nothing here may depend on T3, Node or the browser. Only the lead changes this file.
 */

export type AgentStatus = "working" | "needs-you" | "done" | "failed" | "idle";
export type AgentRole = "lead" | "manager" | "worker";

export interface TokenUsage {
  /** Tokens processed for the first time: fresh input + cache writes + output. The headline number. */
  readonly fresh: number;
  /** Context read again from the cache. Usually far larger and far cheaper than `fresh`. */
  readonly cacheRead: number;
}

export interface PullRequest {
  readonly number: number;
  readonly title: string;
  readonly url: string;
  readonly state: "open" | "merged" | "closed";
}

export interface Agent {
  readonly id: string;
  readonly title: string;
  readonly role: AgentRole;
  readonly parentId: string | null;
  /** How the parent is known: reported by T3, worked out from who messaged it, or set by the person. */
  readonly parentSource: "reported" | "inferred" | "manual" | null;
  readonly status: AgentStatus;
  readonly project: string;
  readonly model: string;
  /** False for subagents that run inside their parent's session. Message the parent instead. */
  readonly canMessage: boolean;
  readonly branch: string | null;
  /** "shared": other agents use the same folder, so changes cannot be attributed to this one. */
  readonly changes: "own" | "shared" | "none";
  /** null when usage is not available for this agent. Never show null as zero. */
  readonly tokens: TokenUsage | null;
  readonly pullRequests: readonly PullRequest[];
  readonly updatedAt: string;
}

export interface UsageLimit {
  readonly label: string;
  readonly remainingPercent: number;
  readonly resetsAt: string | null;
}

export interface UsageSummary {
  /** null when no source could give a total. */
  readonly today: TokenUsage | null;
  /** Some agents could not be counted, so `today` is lower than the real total. */
  readonly partial: boolean;
  readonly limits: readonly UsageLimit[];
}

export interface Snapshot {
  readonly capturedAt: string;
  readonly access: "read-only" | "messaging";
  readonly agents: readonly Agent[];
  readonly usage: UsageSummary;
}

export type ConnectionState =
  | { readonly kind: "connecting" }
  | { readonly kind: "connected"; readonly snapshot: Snapshot }
  /** `last` keeps the map on screen while reconnecting. */
  | { readonly kind: "disconnected"; readonly reason: string; readonly last: Snapshot | null };

export interface Message {
  readonly id: string;
  readonly from: "you" | "agent" | "other-agent";
  /** Set for "other-agent". */
  readonly senderName: string | null;
  readonly text: string;
  readonly at: string;
}

export interface ChangedFile {
  readonly path: string;
  readonly additions: number;
  readonly deletions: number;
}

export interface Change {
  readonly id: string;
  readonly kind: "commit" | "uncommitted";
  readonly title: string;
  /** null for uncommitted work. */
  readonly at: string | null;
  readonly files: readonly ChangedFile[];
}

export interface DiffLine {
  readonly kind: "context" | "added" | "removed" | "hunk";
  readonly text: string;
}

export interface FileDiff {
  readonly path: string;
  readonly lines: readonly DiffLine[];
  /** The diff was cut because the file is too large. */
  readonly truncated: boolean;
}

/** Everything the interface may ask for. The fake client and the real one both implement it. */
export interface OrchaClient {
  /** Calls `listener` at once with the current state, then on every change. Returns an unsubscribe. */
  subscribe(listener: (state: ConnectionState) => void): () => void;
  messages(agentId: string): Promise<readonly Message[]>;
  /** Rejects when access is read-only or the agent cannot be messaged. */
  sendMessage(agentId: string, text: string): Promise<void>;
  /** Newest first, uncommitted work before commits. Compared with the parent's branch, not main. */
  changes(agentId: string): Promise<readonly Change[]>;
  diff(agentId: string, changeId: string, path: string): Promise<FileDiff>;
}
