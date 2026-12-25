import type { Agent, AgentStatus, Snapshot, TokenUsage } from "../shared/contract";

/** Made-up teams for building and testing the interface without T3. */
export const SCENARIOS = {
  team: "Small team",
  large: "36 agents",
  moving: "36 agents, changing",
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

export function addTokens(agents: readonly Agent[]): TokenUsage {
  return agents.reduce(
    (sum, a) => used(sum.fresh + (a.tokens?.fresh ?? 0), sum.cacheRead + (a.tokens?.cacheRead ?? 0)),
    used(0, 0),
  );
}

export function snapshotOf(agents: readonly Agent[], access: Snapshot["access"]): Snapshot {
  const counted = agents.some((a) => a.tokens !== null);
  return {
    capturedAt: new Date().toISOString(),
    access,
    agents,
    usage: {
      today: counted ? addTokens(agents) : null,
      partial: counted && agents.some((a) => a.tokens === null),
      limits: !counted ? [] : [
        { label: "5-hour limit", remainingPercent: 64, resetsAt: new Date(Date.now() + 97 * 60_000).toISOString() },
        { label: "Weekly limit", remainingPercent: 81, resetsAt: new Date(Date.now() + 4 * 86_400_000).toISOString() },
      ],
    },
  };
}

export function agentsFor(scenario: Scenario): readonly Agent[] {
  if (scenario === "large" || scenario === "moving") return large();
  if (scenario === "empty") return [];
  if (scenario === "waiting") return waiting();
  if (scenario === "no-usage") return SMALL.map((a) => ({ ...a, tokens: null }));
  return SMALL;
}
