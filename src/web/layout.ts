import type { Agent } from "../shared/contract";

/** Card sizes, matched by styles.css. `anchor` is where lines meet the card, from its top. */
export const SIZE = {
  lead: { width: 212, height: 168, anchor: 96 },
  other: { width: 236, height: 84, anchor: 54 },
} as const;

const COLUMN_GAP = 96;
const ROW_GAP = 20;
const TEAM_GAP = 56;

export const sizeOf = (agent: Agent) => (agent.role === "lead" ? SIZE.lead : SIZE.other);

export interface Placed {
  readonly agent: Agent;
  readonly x: number;
  readonly y: number;
}

/** Lead on the left, each level one column further right, parents level with the middle of their team. */
export function layout(agents: readonly Agent[]): readonly Placed[] {
  const ids = new Set(agents.map((a) => a.id));
  const children = new Map<string, Agent[]>();
  const roots: Agent[] = [];
  for (const agent of agents) {
    if (agent.parentId === null || !ids.has(agent.parentId)) roots.push(agent);
    else children.set(agent.parentId, [...(children.get(agent.parentId) ?? []), agent]);
  }

  const placed = new Map<string, Placed>();

  function shift(agent: Agent, by: number): void {
    const at = placed.get(agent.id)!;
    placed.set(agent.id, { ...at, y: at.y + by });
    for (const child of children.get(agent.id) ?? []) shift(child, by);
  }

  /** Places a team with its top edge at `top` and returns its bottom edge. */
  function place(agent: Agent, x: number, top: number): number {
    const { width, height, anchor } = sizeOf(agent);
    placed.set(agent.id, { agent, x, y: top });
    const team = (children.get(agent.id) ?? []).filter((child) => !placed.has(child.id));
    if (team.length === 0) return top + height;

    let next = top;
    for (const child of team) next = place(child, x + width + COLUMN_GAP, next) + ROW_GAP;
    let bottom = next - ROW_GAP;

    const lineAt = (child: Agent) => placed.get(child.id)!.y + sizeOf(child).anchor;
    let y = (lineAt(team[0]!) + lineAt(team.at(-1)!)) / 2 - anchor;
    if (y < top) {
      const by = top - y;
      for (const child of team) shift(child, by);
      bottom += by;
      y = top;
    }
    placed.set(agent.id, { agent, x, y });
    return Math.max(bottom, y + height);
  }

  let top = 0;
  for (const root of roots) top = place(root, 0, top) + TEAM_GAP;
  // Agents that name each other as parent have no root. Show them rather than losing them.
  for (const agent of agents) if (!placed.has(agent.id)) top = place(agent, 0, top) + TEAM_GAP;
  return [...placed.values()];
}
