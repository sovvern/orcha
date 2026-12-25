import { describe, expect, it } from "vitest";
import { agentsFor } from "../fake/teams";
import type { Agent } from "../shared/contract";
import { layout, type Placed, sizeOf } from "./layout";

const overlaps = (a: Placed, b: Placed) => {
  const s = sizeOf(a.agent);
  const t = sizeOf(b.agent);
  return a.x < b.x + t.width && b.x < a.x + s.width && a.y < b.y + t.height && b.y < a.y + s.height;
};

function expectClean(placed: readonly Placed[]) {
  placed.forEach((a, i) => placed.slice(i + 1).forEach((b) => expect(overlaps(a, b), `${a.agent.id} / ${b.agent.id}`).toBe(false)));
}

const base = agentsFor("team")[0]!;
const make = (id: string, role: Agent["role"], parentId: string | null): Agent => ({ ...base, id, role, parentId });

describe("layout", () => {
  it.each(["team", "large"] as const)("places every agent once without overlaps: %s", (scenario) => {
    const agents = agentsFor(scenario);
    const placed = layout(agents);
    expect(placed.map((p) => p.agent.id).sort()).toEqual(agents.map((a) => a.id).sort());
    expectClean(placed);
  });

  it("puts every agent to the right of its parent", () => {
    const placed = layout(agentsFor("large"));
    for (const p of placed) {
      const parent = placed.find((q) => q.agent.id === p.agent.parentId);
      if (parent) expect(p.x).toBeGreaterThan(parent.x);
    }
  });

  it("keeps separate teams, tall parents and loose agents apart", () => {
    expectClean(layout([make("a", "lead", null), make("a1", "worker", "a"), make("b", "lead", null), make("b1", "worker", "b"), make("c", "worker", null)]));
  });

  it("still shows agents whose parent is missing or circular", () => {
    const placed = layout([make("a", "worker", "gone"), make("b", "worker", "c"), make("c", "worker", "b")]);
    expect(placed).toHaveLength(3);
    expectClean(placed);
  });
});
