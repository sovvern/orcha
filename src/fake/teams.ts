import type { Agent, AgentStatus, Snapshot, TokenUsage } from "../shared/contract";

/** Made-up teams for building and testing the interface without T3. */
export const SCENARIOS = {
  team: "Small team",
  large: "36 agents",
  moving: "36 agents, changing",
  huge: "120 agents",
  projects: "Several projects",
  waiting: "Waiting for you",
  "read-only": "Read-only",
  empty: "No agents",
  "signed-out": "First run",
  "sign-in-problem": "First run, code expired",
  loading: "Connecting",
  disconnected: "Disconnected",
  "never-connected": "Disconnected from the start",
  errors: "Requests fail",
  "no-usage": "No usage data",
  "no-limits": "No usage limits",
} as const;
export type Scenario = keyof typeof SCENARIOS;

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

function agent(input: Partial<Agent> & Pick<Agent, "id" | "title" | "role" | "status">): Agent {
  return {
    parentId: null,
    parentSource: input.parentId ? "reported" : null,
    project: "shop-app",
    model: "Claude Opus 5.6",
    waitingFor: input.status === "needs-you" ? "question" : null,
    canMessage: true,
    branch: `work/${input.id}`,
    changes: "own",
    tokens: null,
    pullRequests: [],
    updatedAt: ago(2),
    ...input,
  };
}

const used = (fresh: number, cacheRead: number): TokenUsage => ({ fresh, cacheRead });

const SMALL: readonly Agent[] = [
  agent({ id: "lead", title: "Checkout rebuild", role: "lead", status: "working", tokens: used(48_200, 912_000) }),
  agent({ id: "payments", title: "Payments", role: "manager", parentId: "lead", parentSource: "inferred", status: "working", tokens: used(61_900, 1_204_000) }),
  agent({
    id: "storefront", title: "Storefront", role: "manager", parentId: "lead", parentSource: "inferred", status: "needs-you", tokens: used(54_300, 988_000),
    pullRequests: [{ number: 42, title: "New checkout page", url: "https://example.com/pull/42", state: "open" }],
  }),
  agent({ id: "refunds", title: "Refund flow", role: "worker", parentId: "payments", status: "done", tokens: used(18_100, 86_800), updatedAt: ago(26) }),
  agent({ id: "webhooks", title: "Card webhooks", role: "worker", parentId: "payments", status: "working", tokens: used(22_700, 143_000) }),
  agent({ id: "cart", title: "Cart summary", role: "worker", parentId: "storefront", status: "failed", tokens: used(9_400, 51_000), updatedAt: ago(8) }),
  agent({ id: "address", title: "Address form with postcode lookup and saved addresses", role: "worker", parentId: "storefront", status: "working", tokens: used(31_200, 177_000) }),
  agent({ id: "explore", title: "Find old checkout code", role: "worker", parentId: "storefront", status: "done", canMessage: false, branch: null, changes: "shared", updatedAt: ago(41) }),
];

/** One of each way an agent can wait for the person, plus agents that cannot be messaged. */
function waiting(): readonly Agent[] {
  return SMALL.map((a): Agent => {
    if (a.id === "webhooks") return { ...a, status: "needs-you", waitingFor: "approval" };
    if (a.id === "refunds" || a.id === "address") return { ...a, status: "needs-you", waitingFor: "question" };
    return a;
  });
}

function large(): readonly Agent[] {
  const areas = ["Accounts", "Search", "Inventory", "Shipping", "Reports"];
  const jobs = ["Data model", "API routes", "Screens", "Tests", "Migration", "Error states"];
  const statuses: readonly AgentStatus[] = ["working", "done", "working", "done", "idle", "needs-you", "done", "failed"];
  const agents: Agent[] = [
    agent({ id: "lead", title: "Platform upgrade", role: "lead", status: "working", tokens: used(131_000, 2_900_000) }),
  ];
  areas.forEach((area, a) => {
    agents.push(agent({ id: `m${a}`, title: area, role: "manager", parentId: "lead", parentSource: "inferred", status: a === 1 ? "needs-you" : "working", tokens: used(40_000 + a * 7_300, 700_000 + a * 90_000) }));
    jobs.forEach((job, j) => {
      const status = statuses[(a * 3 + j) % statuses.length]!;
      agents.push(agent({ id: `m${a}w${j}`, title: `${area}: ${job.toLowerCase()}`, role: "worker", parentId: `m${a}`, status, tokens: used(8_000 + ((a * 6 + j) * 1_370) % 26_000, 60_000 + j * 21_000) }));
    });
  });
  return agents;
}

/** Two leads, three levels below them, and the awkward cases: long names, no usage, a missing parent. */
function huge(): readonly Agent[] {
  const areas = [["Accounts", "Search", "Inventory", "Shipping", "Reports"], ["Mobile app", "Notifications", "Partner integrations and data exports", "Billing", "Design system"]];
  const jobs = ["Data model", "API routes", "Screens", "Tests"];
  const checks = ["Find old code", "Compare options", "Review edge cases", "Check accessibility"];
  const statuses: readonly AgentStatus[] = ["working", "done", "needs-you", "failed", "idle", "done", "working", "done", "working"];
  const names: Record<string, string> = {
    "a-m0w1": "Move every account route to the new permission checks without breaking old sessions",
    "a-m0w2": "src/accounts/settings/NotificationPreferencesAndQuietHoursForm.test.tsx",
    "b-m2": "Partner integrations, nightly data exports and the import history screen",
  };
  const agents: Agent[] = [];
  const add = (id: string, title: string, role: Agent["role"], parentId: string | null, status?: AgentStatus) => {
    const n = agents.length;
    agents.push(agent({ id, title: names[id] ?? title, role, parentId, status: status ?? statuses[n % statuses.length]!, tokens: n % 6 === 4 ? null : used(6_000 + ((n * 3_170) % 48_000), 70_000 + n * 9_000) }));
  };
  ["a", "b"].forEach((side, s) => {
    add(side, s === 0 ? "Platform upgrade" : "Mobile launch", "lead", null, "working");
    areas[s]!.forEach((area, m) => {
      const manager = `${side}-m${m}`;
      add(manager, area, "manager", side, m === 3 ? "needs-you" : "working");
      jobs.forEach((job, w) => {
        const worker = `${manager}w${w}`;
        add(worker, `${area}: ${job.toLowerCase()}`, "worker", manager);
        const helpers = w > 1 ? 0 : (s * 10 + m * 2 + w) < 7 ? 4 : 3;
        for (let h = 0; h < helpers; h++) add(`${worker}h${h}`, `${job}: ${checks[h]!.toLowerCase()}`, "worker", worker);
      });
    });
  });
  // Started by an agent that has since been removed.
  add("loose", "Upgrade build tools", "worker", "removed", "done");
  return agents;
}

/** What a busy T3 Code looks like: teams in three projects, and many agents without a team. */
function projects(): readonly Agent[] {
  const other = (id: string, project: string, title: string, status: AgentStatus, input: Partial<Agent> = {}) =>
    agent({ id, project, title, status, role: "lead", changes: "shared", tokens: null, branch: "main", ...input });
  const worker = (id: string, project: string, parentId: string, title: string, status: AgentStatus, input: Partial<Agent> = {}) =>
    agent({ id, project, parentId, title, status, role: "worker", tokens: used(7_000 + title.length * 610, 90_000), ...input });
  return [
    other("p-notes", "field-notes", "Fix the search box on small screens", "done"),
    ...SMALL,
    other("p-docs", "company-handbook-and-onboarding-documents", "Rewrite the onboarding pages", "working", { changes: "own", tokens: used(38_400, 410_000) }),
    worker("p-docs1", "company-handbook-and-onboarding-documents", "p-docs", "First week checklist", "done"),
    worker("p-docs2", "company-handbook-and-onboarding-documents", "p-docs", "Laptop setup", "needs-you", { waitingFor: "approval" }),
    worker("p-docs3", "company-handbook-and-onboarding-documents", "p-docs", "Holiday policy", "working"),
    other("p-export", "field-notes", "Export notes as PDF", "working"),
    worker("p-export1", "field-notes", "p-export", "Page layout", "failed"),
    worker("p-export2", "field-notes", "p-export", "Compare PDF libraries", "done", { canMessage: false, branch: null, tokens: null }),
    other("p-crash", "field-notes", "Why does sync crash after sleep?", "needs-you"),
    other("p-price", "shop-app", "Check the price rounding bug", "done"),
    other("p-deps", "shop-app", "Update dependencies", "failed"),
    other("p-log", "field-notes", "Change log for 2.4", "idle"),
    other("p-logo", "company-handbook-and-onboarding-documents", "Replace the old logo", "done"),
  ];
}

export function addTokens(agents: readonly Agent[]): TokenUsage {
  return agents.reduce(
    (sum, a) => used(sum.fresh + (a.tokens?.fresh ?? 0), sum.cacheRead + (a.tokens?.cacheRead ?? 0)),
    used(0, 0),
  );
}

export function snapshotOf(agents: readonly Agent[], access: Snapshot["access"], hasLimits = true): Snapshot {
  const counted = agents.some((a) => a.tokens !== null);
  return {
    capturedAt: new Date().toISOString(),
    access,
    agents,
    usage: {
      today: counted ? addTokens(agents) : null,
      partial: counted && agents.some((a) => a.tokens === null),
      // The 120 agents also have the most limits, with one nearly used up.
      limits: !counted || !hasLimits ? [] : [
        ...(agents.length > 100 ? [{ label: "Weekly limit, Opus", remainingPercent: 5, resetsAt: null }] : []),
        { label: "5-hour limit", remainingPercent: 64, resetsAt: new Date(Date.now() + 97 * 60_000).toISOString() },
        { label: "Weekly limit", remainingPercent: 81, resetsAt: new Date(Date.now() + 4 * 86_400_000).toISOString() },
      ],
    },
  };
}

export function agentsFor(scenario: Scenario): readonly Agent[] {
  if (scenario === "large" || scenario === "moving") return large();
  if (scenario === "huge") return huge();
  if (scenario === "projects") return projects();
  if (scenario === "empty") return [];
  if (scenario === "waiting") return waiting();
  if (scenario === "no-usage") return SMALL.map((a) => ({ ...a, tokens: null }));
  return SMALL;
}
