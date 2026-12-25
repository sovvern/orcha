import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agentsFor } from "../fake/teams";
import type { Agent, AgentStatus } from "../shared/contract";
import { above, choose, everyoneIn, foldable, foldedIn, isHead, nextWith, readChoices, saveChoices, shownAs, steady, summarise, treeOf, withStatus } from "./folding";

const base = agentsFor("team")[0]!;
const make = (id: string, parentId: string | null, status: AgentStatus = "done", role: Agent["role"] = "worker"): Agent => ({ ...base, id, role, parentId, status });
const chain = treeOf([make("lead", null, "working", "lead"), make("m", "lead", "working", "manager"), make("w", "m"), make("h1", "w", "needs-you"), make("h2", "w", "failed")]);

describe("tree", () => {
  it("counts everyone inside, all levels down", () => {
    expect(everyoneIn(chain, "lead").map((a) => a.id)).toEqual(["m", "w", "h1", "h2"]);
    expect(everyoneIn(chain, "w")).toHaveLength(2);
    expect(everyoneIn(chain, "h1")).toHaveLength(0);
  });

  it("finds the way up, and the card an agent is shown as", () => {
    expect(above(chain, "h1")).toEqual(["w", "m", "lead"]);
    expect(shownAs(chain, new Set(), "h1")).toBe("h1");
    expect(shownAs(chain, new Set(["w"]), "h1")).toBe("w");
    expect(shownAs(chain, new Set(["w", "m"]), "h1")).toBe("m");
    expect(shownAs(chain, new Set(["m"]), "m")).toBe("m");
  });

  it("ends when parents are circular", () => {
    const tree = treeOf([make("b", "c"), make("c", "b"), make("d", "c")]);
    expect([...tree.keys()]).toEqual(["b", "c", "d"]);
    expect(above(tree, "d")).toEqual(["c", "b"]);
    expect(everyoneIn(tree, "b")).toHaveLength(2);
  });
});

describe("several projects", () => {
  const tree = treeOf(agentsFor("projects"));
  it("shows teams first, then agents on their own, by project", () => {
    const roots = [...tree.values()].filter((m) => m.parentId === null);
    const alone = roots.findIndex((m) => m.team.length === 0);
    expect(roots.slice(0, alone).map((m) => m.agent.id)).toEqual(["p-export", "lead", "p-docs"]);
    expect(roots.slice(alone).every((m) => m.team.length === 0 && !isHead(m))).toBe(true);
    const projects = roots.slice(alone).map((m) => m.agent.project);
    expect(projects.filter((p, i) => p !== projects[i - 1])).toHaveLength(new Set(projects).size);
  });
  it("folds small teams beside others, but not a lead with managers or the only team", () => {
    expect(foldable(tree)).toEqual(["p-export", "payments", "storefront", "p-docs"]);
    expect(foldable(treeOf([make("a", null, "done", "lead"), make("b", "a")]))).toEqual([]);
  });
  it("keeps agents where they were when the list comes in another order", () => {
    const seen = new Map<string, number>();
    const [a, b, c] = [make("a", null), make("b", null), make("c", null)];
    steady([a, b], seen);
    expect(steady([c, b, a], seen).map((x) => x.id)).toEqual(["a", "b", "c"]);
  });
});

describe("summary", () => {
  const of = (...statuses: AgentStatus[]) => summarise(statuses.map((s, i) => make(`${i}`, null, s)));
  it("puts agents who need the person first, then failed ones", () => {
    expect(of("idle", "done", "failed", "working", "needs-you", "needs-you")).toEqual({
      urgent: [{ status: "needs-you", text: "2 need you" }, { status: "failed", text: "1 failed" }],
      rest: "1 working, 1 done, 1 idle",
    });
  });
  it("leaves out what is not there", () => {
    expect(of("done", "done")).toEqual({ urgent: [], rest: "2 done" });
    expect(of("needs-you")).toEqual({ urgent: [{ status: "needs-you", text: "1 needs you" }], rest: "" });
  });
});

describe("folding", () => {
  const tree = treeOf(agentsFor("large"));
  it("opens small teams unfolded and large ones with managers folded", () => {
    expect(foldedIn(tree, new Map(), false).size).toBe(0);
    expect([...foldedIn(tree, new Map(), true)]).toEqual(["m0", "m1", "m2", "m3", "m4"]);
  });
  it("lets a choice win over the start, both ways", () => {
    expect(foldedIn(tree, new Map([["m0", false], ["lead", true]]), true)).toEqual(new Set(["lead", "m1", "m2", "m3", "m4"]));
    expect(foldedIn(tree, new Map([["m0", true]]), false)).toEqual(new Set(["m0"]));
  });
  it("folds every team except a lead's", () => expect(foldable(chain)).toEqual(["m", "w"]));
  it("opens everything around an agent", () => {
    const all = choose(new Map(), ["m", "w"], true);
    expect(foldedIn(chain, choose(all, above(chain, "h1"), false), true).size).toBe(0);
  });
});

describe("remembered choices", () => {
  const saved = new Map<string, string>();
  beforeEach(() => vi.stubGlobal("localStorage", { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v) }));
  afterEach(() => {
    vi.unstubAllGlobals();
    saved.clear();
  });

  it("keeps demo and real agents apart, and adds to what is saved", () => {
    saveChoices("live", ["a"], true);
    saveChoices("live", ["b"], false);
    expect([...readChoices("live")]).toEqual([["a", true], ["b", false]]);
    expect(readChoices("demo.team").size).toBe(0);
  });
  it("drops only the oldest when there are very many", () => {
    saveChoices("live", Array.from({ length: 500 }, (_, i) => `${i}`), true);
    saveChoices("live", ["0", "new"], false);
    const choices = readChoices("live");
    expect(choices.size).toBe(500);
    expect(choices.get("0")).toBe(false);
    expect(choices.has("1")).toBe(false);
  });
  it("survives damaged or blocked storage", () => {
    saved.set("orcha.folded.live", "{oops");
    expect(readChoices("live").size).toBe(0);
    saved.set("orcha.folded.live", '[1,["a"],["b",true],{"c":1}]');
    expect([...readChoices("live")]).toEqual([["b", true]]);
    vi.stubGlobal("localStorage", undefined);
    expect(readChoices("live").size).toBe(0);
    expect(() => saveChoices("live", ["a"], true)).not.toThrow();
  });
});

describe("next agent that needs the person", () => {
  const tree = treeOf(agentsFor("waiting"));
  it("goes in tree order and starts again at the top", () => {
    const order = withStatus(tree, "needs-you");
    expect(order).toEqual(["refunds", "webhooks", "storefront", "address"]);
    const visited: (string | null)[] = [];
    for (let at: string | null = null, i = 0; i < 5; i++) visited.push((at = nextWith(tree, "needs-you", at)));
    expect(visited).toEqual([...order, "refunds"]);
  });
  it("continues from any agent, and copes with one that is gone", () => {
    expect(nextWith(tree, "needs-you", "cart")).toBe("address");
    expect(nextWith(tree, "needs-you", "explore")).toBe("refunds");
    expect(nextWith(tree, "needs-you", "gone")).toBe("refunds");
    expect(nextWith(tree, "failed", "cart")).toBe("cart");
    expect(nextWith(tree, "idle", null)).toBeNull();
  });
});
