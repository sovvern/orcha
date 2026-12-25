/** The parts of T3 Code 0.1.17's answers that Orcha reads. */

export interface Thread {
  readonly threadId: string;
  readonly projectId: string;
  readonly title: string;
  readonly status: string;
  readonly providerInstanceId: string;
  readonly model: string;
  readonly waitingForInput?: boolean;
  readonly parentThreadId: string | null;
  readonly relationshipToParent: "fork" | "subagent" | null;
  /** Set for subagents that run inside their parent's session. */
  readonly readOnly?: boolean;
  readonly pullRequestCount?: number;
  readonly openPullRequestCount?: number;
  readonly updatedAt: string;
}

export interface ThreadPullRequest {
  readonly repository: string;
  readonly number: number;
  readonly url: string;
  readonly state: "open" | "closed" | "merged" | null;
  readonly title?: string | null;
}

export interface ThreadList {
  readonly threads: readonly Thread[];
  readonly nextCursor: number | null;
  readonly total: number;
}

export interface TimelineItem {
  readonly position: number;
  readonly visibility: "local" | "inherited" | "synthetic";
  readonly itemId: string;
  readonly createdBy: string | null;
  readonly creationSource: string | null;
  readonly senderThreadId?: string;
  readonly type: string;
  readonly text: string | null;
  readonly textTruncated: boolean;
  readonly nextTextOffset?: number | null;
  readonly updatedAt: string;
}

export interface ThreadRead {
  readonly thread: {
    readonly branch: string | null;
    readonly worktreePath: string | null;
    readonly archived: boolean;
    readonly pendingQuestionRequestIds?: readonly string[];
  };
  readonly items: readonly TimelineItem[];
  readonly earlierPosition?: number | null;
}

export interface Project {
  readonly id: string;
  readonly title: string;
  readonly workspaceRoot: string;
}

export interface ProjectList {
  readonly projects: readonly Project[];
  readonly nextCursor: number | null;
}

export interface PendingQuestion {
  readonly id: string;
  readonly question: string;
  readonly options: readonly { readonly label: string; readonly description: string; readonly value?: string }[];
  readonly multiSelect?: boolean;
  readonly minSelections?: number;
  readonly allowCustomAnswer?: boolean;
  readonly required?: boolean;
}
