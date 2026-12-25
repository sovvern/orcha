import type { Agent, AgentStatus } from "../shared/contract";

/** One agent in its place in the organisation. */
export interface Member {
  readonly agent: Agent;
  /** null for the top of the map, also when the reported parent is missing or circular. */
  readonly parentId: string | null;
  readonly depth: number;
  readonly team: readonly string[];
}

/** Every agent by id, in the order the map shows them: each agent, then its whole team. */
export type Tree = ReadonlyMap<string, Member>;

export function treeOf(agents: readonly Agent[]): Tree {
  const ids = new Set(agents.map((a) => a.id));
  const reported = new Map<string | null, Agent[]>();
  for (const agent of agents) {
    const parent = agent.parentId !== null && ids.has(agent.parentId) ? agent.parentId : null;
    reported.set(parent, [...(reported.get(parent) ?? []), agent]);
  }
  const tree = new Map<string, Member>();

  function add(agent: Agent, parentId: string | null, depth: number): void {
    const team: string[] = [];
    tree.set(agent.id, { agent, parentId, depth, team });
    for (const child of reported.get(agent.id) ?? []) {
      if (tree.has(child.id)) continue;
      team.push(child.id);
      add(child, agent.id, depth + 1);
    }
  }

  for (const root of reported.get(null) ?? []) add(root, null, 0);
  // Agents that name each other as parent have no root. Show them rather than losing them.
  for (const agent of agents) if (!tree.has(agent.id)) add(agent, null, 0);
  return tree;
}

/** Everyone below an agent, all levels down. */
export function everyoneIn(tree: Tree, id: string): readonly Agent[] {
  return (tree.get(id)?.team ?? []).flatMap((child) => [tree.get(child)!.agent, ...everyoneIn(tree, child)]);
}

/** From the parent up to the top. */
export function above(tree: Tree, id: string): readonly string[] {
  const parent = tree.get(id)?.parentId;
  return parent ? [parent, ...above(tree, parent)] : [];
}

/** The card that shows an agent: its own, or the folded one it is hidden inside. */
export const shownAs = (tree: Tree, folded: ReadonlySet<string>, id: string): string =>
  above(tree, id).findLast((parent) => folded.has(parent)) ?? id;

export interface Summary {
  /** Who needs the person or has failed. Always shown first. */
  readonly urgent: readonly { readonly status: AgentStatus; readonly text: string }[];
  readonly rest: string;
}

/** Everyone hidden in a folded team, by status. */
export function summarise(agents: readonly Agent[]): Summary {
  const count = (status: AgentStatus) => agents.filter((a) => a.status === status).length;
  const say = (status: AgentStatus, words: string) => (count(status) > 0 ? [{ status, text: `${count(status)} ${words}` }] : []);
  return {
    urgent: [...say("needs-you", count("needs-you") === 1 ? "needs you" : "need you"), ...say("failed", "failed")],
    rest: [...say("working", "working"), ...say("done", "done"), ...say("idle", "idle")].map((s) => s.text).join(", "),
  };
}

/** What the person folded (true) or unfolded (false), oldest first. */
export type Choices = ReadonlyMap<string, boolean>;

/** Above this many agents the map opens with the managers' teams folded. */
export const LARGE = 12;
const REMEMBERED = 500;

/** A choice always wins. Without one, large maps fold everyone's team except a lead's. */
export function foldedIn(tree: Tree, choices: Choices, large: boolean): ReadonlySet<string> {
  const folded = [...tree.values()].filter(({ agent, team }) => team.length > 0 && (choices.get(agent.id) ?? (large && agent.role !== "lead")));
  return new Set(folded.map((m) => m.agent.id));
}

/** Teams "Fold all" folds. A lead stays open so its managers can be seen. */
export const foldable = (tree: Tree): readonly string[] =>
  [...tree.values()].filter((m) => m.team.length > 0 && m.agent.role !== "lead").map((m) => m.agent.id);

export function choose(choices: Choices, ids: readonly string[], fold: boolean): Choices {
  const next = new Map(choices);
  for (const id of ids) {
    next.delete(id);
    next.set(id, fold);
  }
  return next;
}

const keyFor = (map: string) => `orcha.folded.${map}`;

export function readChoices(map: string): Choices {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(keyFor(map)) ?? "[]");
    return new Map(Array.isArray(saved) ? saved.filter((e): e is [string, boolean] => Array.isArray(e) && typeof e[0] === "string" && typeof e[1] === "boolean") : []);
  } catch {
    return new Map();
  }
}

/** Agents that are gone for now keep their place. Only the oldest choices are dropped, when there are very many. */
export function saveChoices(map: string, ids: readonly string[], fold: boolean): void {
  try {
    localStorage.setItem(keyFor(map), JSON.stringify([...choose(readChoices(map), ids, fold)].slice(-REMEMBERED)));
  } catch {
    // Storage can be full or turned off. Folding still works until the page closes.
  }
}

/** Agents with a status, in the order the map shows them. */
export const withStatus = (tree: Tree, status: AgentStatus): readonly string[] =>
  [...tree.values()].filter((m) => m.agent.status === status).map((m) => m.agent.id);

/** The first agent with this status after `from`, starting again at the top after the last one. */
export function nextWith(tree: Tree, status: AgentStatus, from: string | null): string | null {
  const order = [...tree.keys()];
  const start = from === null ? -1 : order.indexOf(from);
  const matches = withStatus(tree, status);
  return matches.find((id) => order.indexOf(id) > start) ?? matches[0] ?? null;
}
