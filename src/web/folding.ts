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

  // Teams first, then agents on their own, each kept together by project.
  const roots = reported.get(null) ?? [];
  const projects = [...new Set(roots.map((r) => r.project))];
  const rank = (r: Agent) => (reported.has(r.id) ? 0 : projects.length) + projects.indexOf(r.project);
  for (const root of roots.toSorted((a, b) => rank(a) - rank(b))) add(root, null, 0);
  // Agents that name each other as parent have no root. Show them rather than losing them.
  for (const agent of agents) if (!tree.has(agent.id)) add(agent, null, 0);
  return tree;
}

/** Agents in the order they were first seen. T3 may list them by latest activity, and cards must not swap places for that. */
export function steady(agents: readonly Agent[], seen: Map<string, number>): readonly Agent[] {
  for (const { id } of agents) if (!seen.has(id)) seen.set(id, seen.size);
  return agents.toSorted((a, b) => seen.get(a.id)! - seen.get(b.id)!);
}

/** The first agent of a team. Someone working alone has no team to lead. */
export const isHead = ({ agent, team }: Member) => agent.role === "lead" && team.length > 0;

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

/** Teams "Fold all" folds. A lead stays open to show its managers, or when nothing else is on the map. */
export function foldable(tree: Tree): readonly string[] {
  const teams = [...tree.values()].filter((m) => m.team.length > 0);
  const alone = teams.filter((m) => m.parentId === null).length === 1;
  return teams.filter((m) => !isHead(m) || (!alone && !m.team.some((id) => tree.get(id)!.team.length > 0))).map((m) => m.agent.id);
}

/** A choice always wins. Without one, large maps open as "Fold all" leaves them. */
export function foldedIn(tree: Tree, choices: Choices, large: boolean): ReadonlySet<string> {
  const start = new Set(large ? foldable(tree) : []);
  const folded = [...tree.values()].filter(({ agent, team }) => team.length > 0 && (choices.get(agent.id) ?? start.has(agent.id)));
  return new Set(folded.map((m) => m.agent.id));
}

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
