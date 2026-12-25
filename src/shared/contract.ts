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
  /** What a "needs-you" agent is waiting for. Approvals can only be given inside T3 Code. */
  readonly waitingFor: "question" | "approval" | null;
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

export type Access = Snapshot["access"];

export type ConnectionState =
  /** First run, or the sign-in expired or was removed. */
  | { readonly kind: "signed-out"; readonly signIn: SignIn | null }
  | { readonly kind: "connecting" }
  | { readonly kind: "connected"; readonly snapshot: Snapshot }
  /** `last` keeps the map on screen while reconnecting. */
  | { readonly kind: "disconnected"; readonly reason: string; readonly last: Snapshot | null };

/** A sign-in the person still has to approve on T3 Code's own page. Orcha never handles the code. */
export interface SignIn {
  readonly access: Access;
  /** T3 Code's approval page on this computer. */
  readonly url: string;
  /** The command that prints the sign-in code, ready to paste into a terminal. */
  readonly codeCommand: string;
  /** Why the last attempt failed, in plain words. */
  readonly problem: string | null;
}

export interface QuestionOption {
  readonly label: string;
  readonly description: string | null;
}

export interface QuestionPart {
  readonly id: string;
  readonly text: string;
  readonly options: readonly QuestionOption[];
  readonly multiple: boolean;
}

/** One request from an agent, which may ask several things at once. All parts are answered together. */
export interface Question {
  readonly id: string;
  readonly parts: readonly QuestionPart[];
}

/** Chosen option labels, or typed text, by part id. */
export type Answers = Readonly<Record<string, readonly string[]>>;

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
  /** Starts signing in. Progress arrives through `subscribe`. Calling it again starts over. */
  signIn(access: Access): Promise<void>;
  /**
   * Stops the current sign-in. Goes back to the earlier sign-in if there is one, otherwise to
   * signed-out. Does nothing when no sign-in is under way or it was just approved.
   */
  cancelSignIn(): Promise<void>;
  /** Removes Orcha's access from T3 Code. */
  signOut(): Promise<void>;
  questions(agentId: string): Promise<readonly Question[]>;
  /** Rejects when access is read-only or the question was already answered. */
  answer(agentId: string, questionId: string, answers: Answers): Promise<void>;
  messages(agentId: string): Promise<readonly Message[]>;
  /** Rejects when access is read-only or the agent cannot be messaged. */
  sendMessage(agentId: string, text: string): Promise<void>;
  /** Newest first, uncommitted work before commits. Compared with the parent's branch, not main. */
  changes(agentId: string): Promise<readonly Change[]>;
  diff(agentId: string, changeId: string, path: string): Promise<FileDiff>;
}
