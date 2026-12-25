import { describe, expect, it } from "vitest";
import { addTokens, agentsFor, snapshotOf } from "./teams";

describe("demo teams", () => {
  it.each(["team", "large"] as const)("has unique ids and real parents: %s", (scenario) => {
    const agents = agentsFor(scenario);
    const ids = new Set(agents.map((a) => a.id));
    expect(ids.size).toBe(agents.length);
    for (const a of agents) if (a.parentId) expect(ids.has(a.parentId)).toBe(true);
  });

  it("has 36 agents in the large team", () => expect(agentsFor("large")).toHaveLength(36));

  it("has 120 agents with the awkward cases in the huge team", () => {
    const agents = agentsFor("huge");
    const ids = new Set(agents.map((a) => a.id));
    expect(agents).toHaveLength(120);
    expect(ids.size).toBe(120);
    expect(agents.filter((a) => a.role === "lead")).toHaveLength(2);
    expect(agents.filter((a) => a.parentId !== null && !ids.has(a.parentId)).map((a) => a.id)).toEqual(["loose"]);
    expect(agents.some((a) => a.tokens === null)).toBe(true);
    expect(agents.some((a) => a.title.length > 60 && !a.title.includes(" "))).toBe(true);
    const inside = agents.filter((a) => a.id.startsWith("a-m0w"));
    expect(new Set(inside.map((a) => a.status)).size).toBe(5);
  });

  it("marks the total as partial when an agent has no usage", () => {
    const agents = agentsFor("team");
    expect(snapshotOf(agents, "messaging").usage).toMatchObject({ partial: true, today: addTokens(agents) });
  });
});
