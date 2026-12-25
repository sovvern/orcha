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

  it("marks the total as partial when an agent has no usage", () => {
    const agents = agentsFor("team");
    expect(snapshotOf(agents, "messaging").usage).toMatchObject({ partial: true, today: addTokens(agents) });
  });
});
