import type { Agent } from "../shared/contract";
import { everyoneIn, isHead, summarise, type Summary, type Tree } from "./folding";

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

export const anchorOf = (head: boolean) => (head ? SIZE.lead : SIZE.other).anchor;

function heightOf(head: boolean, hidden: Summary | null): number {
  const { height } = head ? SIZE.lead : SIZE.other;
  if (!hidden) return height;
  const lines = (hidden.urgent.length > 0 ? 1 : 0) + (hidden.rest ? 1 : 0);
  // An open lead card already has a line there.
  return head ? height + (lines - 1) * (SUMMARY_LINE + 4) : height + SUMMARY_SPACE + lines * SUMMARY_LINE;
}

export interface Placed {
  readonly agent: Agent;
  /** Leads a team, and has the larger card. */
  readonly head: boolean;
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
    const member = tree.get(id)!;
    const { agent, depth, team: all } = member;
    const head = isHead(member);
    const isFolded = folded.has(id) && all.length > 0;
    const hidden = isFolded ? summarise(everyoneIn(tree, id)) : null;
    const { width } = head ? SIZE.lead : SIZE.other;
    const height = heightOf(head, hidden);
    const card = { agent, head, depth, x, y: top, width, height, hidden };
    placed.set(id, card);
    if (isFolded || all.length === 0) return top + height;

    let next = top;
    for (const child of all) next = place(child, x + width + COLUMN_GAP, next) + ROW_GAP;
    let bottom = next - ROW_GAP;

    const lineAt = (child: string) => placed.get(child)!.y + anchorOf(placed.get(child)!.head);
    let y = (lineAt(all[0]!) + lineAt(all.at(-1)!)) / 2 - anchorOf(head);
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
  const roots = [...tree.values()].filter((m) => m.parentId === null);
  roots.forEach(({ agent, team }, i) => {
    const next = roots[i + 1];
    // Agents on their own in one project read as a list.
    const list = team.length === 0 && next?.team.length === 0 && next.agent.project === agent.project;
    top = place(agent.id, 0, top) + (list ? ROW_GAP : TEAM_GAP);
  });
  return [...placed.values()];
}
