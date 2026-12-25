import { describe, expect, it } from "vitest";
import { agentsFor } from "../fake/teams";
import type { Agent } from "../shared/contract";
import { foldedIn, treeOf } from "./folding";
import { layout, type Placed } from "./layout";

const overlaps = (a: Placed, b: Placed) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

function expectClean(placed: readonly Placed[]) {
  placed.forEach((a, i) => placed.slice(i + 1).forEach((b) => expect(overlaps(a, b), `${a.agent.id} / ${b.agent.id}`).toBe(false)));
}

const base = agentsFor("team")[0]!;
const make = (id: string, role: Agent["role"], parentId: string | null): Agent => ({ ...base, id, role, parentId });
const place = (agents: readonly Agent[], ...folded: string[]) => layout(treeOf(agents), new Set(folded));
const idsOf = (placed: readonly Placed[]) => placed.map((p) => p.agent.id);

describe("layout", () => {
  it.each(["team", "large", "huge", "projects"] as const)("places every agent once without overlaps: %s", (scenario) => {
    const agents = agentsFor(scenario);
    const placed = place(agents);
    expect(idsOf(placed).sort()).toEqual(agents.map((a) => a.id).sort());
    expectClean(placed);
  });

  it("puts every agent to the right of its parent", () => {
    const placed = place(agentsFor("huge"));
    for (const p of placed) {
      const parent = placed.find((q) => q.agent.id === p.agent.parentId);
      if (parent) expect(p.x).toBeGreaterThan(parent.x);
    }
  });

  it("keeps separate teams, tall parents and loose agents apart", () => {
    expectClean(place([make("a", "lead", null), make("a1", "worker", "a"), make("b", "lead", null), make("b1", "worker", "b"), make("c", "worker", null)]));
  });

  it("still shows agents whose parent is missing or circular", () => {
    const placed = place([make("a", "worker", "gone"), make("b", "worker", "c"), make("c", "worker", "b"), make("self", "worker", "self")]);
    expect(idsOf(placed)).toEqual(["a", "b", "c", "self"]);
    expectClean(placed);
  });

  it("lists cards in tree order, which is also the Tab order", () => {
    expect(idsOf(place(agentsFor("team")))).toEqual(["lead", "payments", "refunds", "webhooks", "storefront", "cart", "address", "explore"]);
  });
});

describe("layout with folded teams", () => {
  it("hides a team at each level", () => {
    const agents = agentsFor("huge");
    expect(idsOf(place(agents, "a-m0w0"))).toHaveLength(agents.length - 4);
    expect(idsOf(place(agents, "a-m0")).filter((id) => id.startsWith("a-m0"))).toEqual(["a-m0"]);
    expect(idsOf(place(agents, "a")).filter((id) => id.startsWith("a"))).toEqual(["a"]);
    expect(idsOf(place(agents, "a", "b"))).toEqual(["a", "b", "loose"]);
  });

  it.each([["a"], ["a-m0"], ["a-m0w0", "b-m1"], ["a", "b"]])("has no overlaps with %s folded", (...ids) => expectClean(place(agentsFor("huge"), ...ids)));

  it("has no overlaps when a large team opens folded", () => {
    const tree = treeOf(agentsFor("huge"));
    expectClean(layout(tree, foldedIn(tree, new Map(), true)));
  });

  it("makes a folded card as tall as its summary", () => {
    const team = (...statuses: Agent["status"][]) => [make("m", "manager", null), ...statuses.map((status, i) => ({ ...make(`w${i}`, "worker", "m"), status }))];
    const height = (agents: readonly Agent[]) => place(agents, "m")[0]!.height;
    expect(height(team("done", "working"))).toBe(114);
    expect(height(team("failed"))).toBe(114);
    expect(height(team("failed", "done"))).toBe(132);
    expect(place(team("done"))[0]).toMatchObject({ height: 84, hidden: null });
  });

  it("ignores a fold on an agent without a team", () => expect(place([make("a", "worker", null)], "a")[0]).toMatchObject({ height: 84, hidden: null }));
});
