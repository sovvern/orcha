import type { Agent } from "../shared/contract";
import { everyoneIn, summarise, type Summary, type Tree } from "./folding";

/** Card sizes, matched by map.css. `anchor` is where lines meet the card, from its top. */
const SIZE = {
  lead: { width: 212, height: 168, anchor: 96 },
  other: { width: 236, height: 84, anchor: 54 },
} as const;

const COLUMN_GAP = 96;
const ROW_GAP = 20;
const TEAM_GAP = 56;

/** A folded card has one line for urgent agents and one for the others, and leaves out an empty one. */
const SUMMARY_LINE = 18;
const SUMMARY_SPACE = 12;

export const anchorOf = (agent: Pick<Agent, "role">) => (agent.role === "lead" ? SIZE.lead : SIZE.other).anchor;

function heightOf(agent: Agent, hidden: Summary | null): number {
  const { height } = agent.role === "lead" ? SIZE.lead : SIZE.other;
  if (!hidden) return height;
  const lines = (hidden.urgent.length > 0 ? 1 : 0) + (hidden.rest ? 1 : 0);
  // An open lead card already has a line there.
  return agent.role === "lead" ? height + (lines - 1) * (SUMMARY_LINE + 4) : height + SUMMARY_SPACE + lines * SUMMARY_LINE;
}

export interface Placed {
  readonly agent: Agent;
  readonly depth: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** Who is inside, when the team is folded. */
  readonly hidden: Summary | null;
}

/** Lead on the left, each level one column further right, parents level with the middle of their team. */
export function layout(tree: Tree, folded: ReadonlySet<string>): readonly Placed[] {
  const placed = new Map<string, Placed>();

  function shift(id: string, by: number): void {
    const at = placed.get(id);
    if (!at) return;
    placed.set(id, { ...at, y: at.y + by });
    for (const child of tree.get(id)!.team) shift(child, by);
  }

  /** Places a team with its top edge at `top` and returns its bottom edge. */
  function place(id: string, x: number, top: number): number {
    const { agent, depth, team: all } = tree.get(id)!;
    const isFolded = folded.has(id) && all.length > 0;
    const hidden = isFolded ? summarise(everyoneIn(tree, id)) : null;
    const { width } = agent.role === "lead" ? SIZE.lead : SIZE.other;
    const height = heightOf(agent, hidden);
    const card = { agent, depth, x, y: top, width, height, hidden };
    placed.set(id, card);
    if (isFolded || all.length === 0) return top + height;

    let next = top;
    for (const child of all) next = place(child, x + width + COLUMN_GAP, next) + ROW_GAP;
    let bottom = next - ROW_GAP;

    const lineAt = (child: string) => placed.get(child)!.y + anchorOf(tree.get(child)!.agent);
    let y = (lineAt(all[0]!) + lineAt(all.at(-1)!)) / 2 - anchorOf(agent);
    if (y < top) {
      const by = top - y;
      for (const child of all) shift(child, by);
      bottom += by;
      y = top;
    }
    placed.set(id, { ...card, y });
    return Math.max(bottom, y + height);
  }

  let top = 0;
  for (const [id, { parentId }] of tree) if (parentId === null) top = place(id, 0, top) + TEAM_GAP;
  return [...placed.values()];
}
