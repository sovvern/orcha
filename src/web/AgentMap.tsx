import { Background, BackgroundVariant, Controls, type Edge, Handle, type Node, type NodeProps, Position, ReactFlow, useReactFlow } from "@xyflow/react";
import { createContext, type RefObject, useContext, useEffect, useMemo, useRef } from "react";
import type { Agent } from "../shared/contract";
import { ROLE_LABEL, STATUS_LABEL, tokens } from "./format";
import { layout, sizeOf } from "./layout";

type AgentNode = Node<{ agent: Agent; team: readonly Agent[] }, "agent">;

const Selection = createContext<{ selected: string | null; select: (id: string) => void }>({ selected: null, select: () => {} });

function AgentCard({ data: { agent, team } }: NodeProps<AgentNode>) {
  const { selected, select } = useContext(Selection);
  const top = sizeOf(agent).anchor;
  return (
    <div className="agent" data-status={agent.status}>
      <Handle type="target" position={Position.Left} style={{ top }} isConnectable={false} />
      <div className="agent-role">
        <span className="dot" aria-hidden="true" />
        {ROLE_LABEL[agent.role]}
      </div>
      <button type="button" className="card nopan" data-role={agent.role} aria-pressed={selected === agent.id} onClick={() => select(agent.id)}>
        <span className="card-title" title={agent.title}>{agent.title}</span>
        <span className="card-meta">
          <span className="status">{STATUS_LABEL[agent.status]}</span>
          <span className="num">{agent.tokens ? tokens(agent.tokens.fresh) : "No token data"}</span>
        </span>
        {agent.role === "lead" ? (
          <span className="card-team">
            <span>Agents<b className="num">{team.length}</b></span>
            <span>Working<b className="num">{team.filter((a) => a.status === "working").length}</b></span>
          </span>
        ) : null}
      </button>
      <Handle type="source" position={Position.Right} style={{ top }} isConnectable={false} />
    </div>
  );
}

const nodeTypes = { agent: AgentCard };
const EDGE_SPACE = 24;

/** Moves the map just far enough to show the selected agent, for example when the panel opens over it. */
function KeepInView({ selected, map }: { selected: string | null; map: RefObject<HTMLDivElement | null> }) {
  const { getNode, getViewport, setViewport } = useReactFlow();
  useEffect(() => {
    if (selected === null) return;
    // Wait for the map to take its new size after the panel opens.
    const timer = setTimeout(() => {
      const node = getNode(selected);
      if (!node || !map.current) return;
      const { clientWidth: width, clientHeight: height } = map.current;
      const { x, y, zoom } = getViewport();
      const nudge = (start: number, size: number, space: number) =>
        start < EDGE_SPACE ? EDGE_SPACE - start : Math.min(0, space - EDGE_SPACE - (start + size));
      const dx = nudge(node.position.x * zoom + x, (node.width ?? 0) * zoom, width);
      const dy = nudge(node.position.y * zoom + y, (node.height ?? 0) * zoom, height);
      if (dx === 0 && dy === 0) return;
      const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
      void setViewport({ x: x + dx, y: y + dy, zoom }, { duration: calm ? 0 : 200 });
    }, 50);
    return () => clearTimeout(timer);
  }, [selected, getNode, getViewport, setViewport, map]);
  return null;
}

function teamOf(lead: Agent, agents: readonly Agent[]): readonly Agent[] {
  const team = new Set([lead.id]);
  for (let before = 0; before !== team.size; ) {
    before = team.size;
    for (const a of agents) if (a.parentId !== null && team.has(a.parentId)) team.add(a.id);
  }
  return agents.filter((a) => a.id !== lead.id && team.has(a.id));
}

export function AgentMap({ agents, selected, onSelect }: { agents: readonly Agent[]; selected: string | null; onSelect: (id: string) => void }) {
  const nodes = useMemo<AgentNode[]>(
    () =>
      layout(agents).map(({ agent, x, y }) => {
        const { width, height } = sizeOf(agent);
        return { id: agent.id, type: "agent", position: { x, y }, width, height, data: { agent, team: agent.role === "lead" ? teamOf(agent, agents) : [] } };
      }),
    [agents],
  );
  const edges = useMemo<Edge[]>(() => {
    const byId = new Map(agents.map((a) => [a.id, a]));
    const path = new Set<string>();
    for (let a = selected ? byId.get(selected) : undefined; a && !path.has(a.id); a = a.parentId ? byId.get(a.parentId) : undefined) path.add(a.id);
    return agents
      .filter((a) => a.parentId !== null && byId.has(a.parentId))
      .map((a) => ({ id: `${a.parentId}-${a.id}`, source: a.parentId!, target: a.id, className: path.has(a.id) ? "on-path" : "", focusable: false }));
  }, [agents, selected]);
  const selection = useMemo(() => ({ selected, select: onSelect }), [selected, onSelect]);

  const map = useRef<HTMLDivElement>(null);

  return (
    <Selection.Provider value={selection}>
      <ReactFlow
        ref={map}
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        className="dark"
        fitView
        fitViewOptions={{ padding: 0.12, maxZoom: 1, minZoom: 0.45 }}
        minZoom={0.2}
        maxZoom={1.5}
        nodesDraggable={false}
        nodesFocusable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        panOnScroll
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1} />
        <Controls showInteractive={false} />
        <KeepInView selected={selected} map={map} />
      </ReactFlow>
    </Selection.Provider>
  );
}
