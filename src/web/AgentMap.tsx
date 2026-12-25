import { Background, BackgroundVariant, type CoordinateExtent, type Edge, Handle, type Node, type NodeProps, Position, ReactFlow, ReactFlowProvider, useReactFlow, useViewport } from "@xyflow/react";
import { createContext, type FocusEvent, type KeyboardEvent, memo, type Ref, useCallback, useContext, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Agent } from "../shared/contract";
import { above, type Choices, choose, everyoneIn, foldable, foldedIn, LARGE, readChoices, saveChoices, shownAs, type Summary, type Tree, treeOf } from "./folding";
import { roleLabel, STATUS_LABEL, tokens } from "./format";
import { anchorOf, layout, type Placed } from "./layout";
import { anyOnScreen, type Area, fitView, holdStill, limit, nearest, onScreenPart, openingView, reveal, scrollArea, type Size, stillCard, type View, zoomTo } from "./view";

/** Only what the card shows, so an update that changes nothing on a card does not draw it again. */
type Card = Pick<Agent, "title" | "status"> & {
  /** Role, and the project where it helps to tell teams apart. */
  label: string;
  head: boolean;
  tokens: string;
  /** Everyone below this agent. */
  agents: number;
  working: number;
  hidden: Summary | null;
  selected: boolean;
  /** The selected agent is inside this folded team. */
  holds: boolean;
};
type CardNode = Node<Card, "agent">;

const Actions = createContext<{ select: (id: string) => void; toggle: (id: string, animate: boolean) => void }>({ select: () => {}, toggle: () => {} });

const AgentCard = memo(function AgentCard({ id, data }: NodeProps<CardNode>) {
  const { select, toggle } = useContext(Actions);
  const { hidden } = data;
  const summary = hidden ? (
    <>
      {hidden.urgent.length > 0 ? (
        <span>{hidden.urgent.map((u, i) => <span key={u.status}>{i > 0 ? ", " : ""}<span className="status" data-status={u.status}>{u.text}</span></span>)}</span>
      ) : null}
      {hidden.rest ? <span>{hidden.rest}</span> : null}
    </>
  ) : null;
  const people = `${data.agents} ${data.agents === 1 ? "agent" : "agents"}`;
  const top = anchorOf(data.head);
  return (
    <div className="agent" data-status={data.status} data-holds={data.holds}>
      <Handle type="target" position={Position.Left} style={{ top }} isConnectable={false} />
      <div className="agent-role">
        <span className="dot" aria-hidden="true" />
        <span title={data.label}>{data.label}</span>
      </div>
      <button type="button" className="card nopan" data-head={data.head} aria-pressed={data.selected} onClick={() => select(id)}>
        <span className="card-title" title={data.title}>{data.title}</span>
        <span className="card-meta">
          <span className="status">{STATUS_LABEL[data.status]}</span>
          <span className="num">{data.tokens}</span>
        </span>
        {data.head ? (
          <span className="card-team">
            <span className="card-count">Agents<b className="num">{data.agents}</b></span>
            {summary ?? <span className="card-count">Working<b className="num">{data.working}</b></span>}
          </span>
        ) : summary ? (
          <span className="card-team">{summary}</span>
        ) : null}
        {data.holds ? <span className="sr-only">Contains the open agent</span> : null}
      </button>
      {data.agents > 0 ? (
        <button
          type="button"
          className="fold num nopan"
          aria-expanded={!hidden}
          aria-label={`${hidden ? "Unfold" : "Fold"} ${data.title}, ${people}`}
          title={`${hidden ? "Unfold" : "Fold"} ${people}`}
          // `detail` is 0 when the click came from the keyboard, which never animates.
          onClick={(e) => toggle(id, e.detail > 0)}
        >
          {hidden ? `+${data.agents}` : <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d="M2.5 6h7" /></svg>}
        </button>
      ) : null}
      <Handle type="source" position={Position.Right} style={{ top }} isConnectable={false} />
    </div>
  );
});

const nodeTypes = { agent: AgentCard };
const STEP = 80;
const MOVE_MS = 200;
const ZOOMS = [0.2, 0.3, 0.4, 0.5, 0.6, 0.8, 1, 1.25, 1.5];
const MIN_ZOOM = ZOOMS[0]!;
const MAX_ZOOM = ZOOMS.at(-1)!;

const easeOut = (t: number) => 1 - (1 - t) ** 3;
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Thin marks along the edges, like the ones a page shows while scrolling. */
function Extent({ cards, size }: { cards: readonly Placed[]; size: Size }) {
  const { x, y } = onScreenPart(cards, useViewport(), size);
  const percent = (n: number) => `${n * 100}%`;
  return (
    <div className="extent" aria-hidden="true">
      {x ? <i data-along="x" style={{ left: percent(x[0]), width: percent(x[1] - x[0]) }} /> : null}
      {y ? <i data-along="y" style={{ top: percent(y[0]), height: percent(y[1] - y[0]) }} /> : null}
    </div>
  );
}

function ZoomButtons({ onZoom, onFit }: { onZoom: (zoom: number, animate: boolean) => void; onFit: (animate: boolean) => void }) {
  const { zoom } = useViewport();
  // Quick presses count from where the last one is going, not from where the movement has got to.
  const goal = useRef({ zoom: 1, until: 0 });
  const step = (find: (from: number) => number | undefined, animate: boolean) => {
    const to = find(performance.now() < goal.current.until ? goal.current.zoom : zoom);
    if (to === undefined) return;
    goal.current = { zoom: to, until: performance.now() + MOVE_MS + 50 };
    onZoom(to, animate);
  };
  const smaller = (from: number) => ZOOMS.findLast((z) => z < from - 0.01);
  const larger = (from: number) => ZOOMS.find((z) => z > from + 0.01);
  const percent = `${Math.round(zoom * 100)}%`;
  const icon = (path: string) => <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d={path} /></svg>;
  return (
    <div role="group" aria-label="Zoom">
      <button type="button" aria-label="Zoom out" aria-disabled={!smaller(zoom)} onClick={(e) => step(smaller, e.detail > 0)}>{icon("M4 8h8")}</button>
      <button type="button" className="zoom num" title="Back to 100%" aria-label={`Zoom is ${percent}. Back to 100%`} onClick={(e) => step(() => 1, e.detail > 0)}>{percent}</button>
      <button type="button" aria-label="Zoom in" aria-disabled={!larger(zoom)} onClick={(e) => step(larger, e.detail > 0)}>{icon("M4 8h8M8 4v8")}</button>
      <button type="button" onClick={(e) => onFit(e.detail > 0)}>Fit</button>
    </div>
  );
}

/** The next card for an arrow key. */
function neighbour(cards: readonly Placed[], tree: Tree, id: string, key: string): string | undefined {
  const from = cards.find((c) => c.agent.id === id);
  if (!from) return undefined;
  if (key === "ArrowLeft") return tree.get(id)?.parentId ?? undefined;
  if (key === "ArrowRight") return cards.find((c) => c.agent.id === tree.get(id)?.team[0])?.agent.id;
  const column = cards.filter((c) => c.depth === from.depth).sort((a, b) => a.y - b.y);
  return column[column.indexOf(from) + (key === "ArrowDown" ? 1 : -1)]?.agent.id;
}

/** Keeps the old value while the new one says the same. */
function useSame<T>(value: T): T {
  const last = useRef(value);
  if (last.current !== value && JSON.stringify(last.current) !== JSON.stringify(value)) last.current = value;
  return last.current;
}

export interface MapHandle {
  /** Focuses an agent's card, or the folded one it is inside. Without one, the map itself. */
  focus(id: string | null): void;
}

interface Props {
  /** Folding is remembered per map, so demo and real agents stay apart. */
  name: string;
  agents: readonly Agent[];
  selected: string | null;
  /** The agent to go to. A new object goes there again, even when the agent is the same. */
  target: { readonly id: string } | null;
  onSelect: (id: string) => void;
  ref?: Ref<MapHandle>;
}

export function AgentMap(props: Props) {
  return (
    <ReactFlowProvider>
      <MapView {...props} />
    </ReactFlowProvider>
  );
}

function MapView({ name, agents, selected, target, onSelect, ref }: Props) {
  const flow = useReactFlow();
  const frame = useRef<HTMLDivElement>(null);
  const size = useRef<Size>({ width: 0, height: 0 });
  const [, redraw] = useState<Size>();
  const [opening, setOpening] = useState<View | null>(null);
  const [area, setArea] = useState<Area>([0, 0, 0, 0]);
  const [animating, setAnimating] = useState(false);

  const tree = useMemo(() => treeOf(agents), [agents]);
  // Decided once, so a live update that makes the team larger never folds anything.
  const [large] = useState(agents.length > LARGE);
  const [choices, setChoices] = useState<Choices>(() => choose(readChoices(name), target ? above(tree, target.id) : [], false));
  const folded = useMemo(() => foldedIn(tree, choices, large), [tree, choices, large]);

  /** The card whose fold button was pressed. It stays put while the rest moves. */
  const used = useRef<string | null>(null);
  const last = useRef<readonly Placed[]>([]);
  const placed = useMemo(() => {
    const next = layout(tree, folded);
    const still = stillCard(last.current, next, flow.getViewport(), size.current, used.current, selected);
    return (last.current = holdStill(last.current, next, still));
    // Selecting an agent changes no positions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tree, folded]);

  const extent = useMemo<CoordinateExtent>(() => [[area[0], area[1]], [area[2], area[3]]], [area]);

  const measure = () => (size.current = { width: frame.current!.clientWidth, height: frame.current!.clientHeight });
  const updateArea = useCallback((view: View) => {
    const next = scrollArea(last.current, view, size.current);
    setArea((now) => (next.every((n, i) => Math.abs(n - now[i]!) < 0.01) ? now : next));
  }, []);
  const go = useCallback((view: View, animate = false) => {
    const next = limit(view, size.current, scrollArea(last.current, flow.getViewport(), size.current));
    void flow.setViewport(next, animate && !calm() ? { duration: MOVE_MS, ease: easeOut, interpolate: "linear" } : undefined);
  }, [flow]);

  // The first view needs the real size, before anything is painted.
  useLayoutEffect(() => {
    const view = openingView(last.current, measure(), target?.id ?? null);
    updateArea(view);
    setOpening(view);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Stops before the map leaves the page, which also changes its size.
  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => {
      redraw(measure());
      updateArea(flow.getViewport());
    });
    observer.observe(frame.current!);
    return () => observer.disconnect();
  }, [flow, updateArea]);

  /** "Fold all" can leave the view on an empty part of the map. */
  const checkEmpty = useRef(false);
  useLayoutEffect(() => {
    used.current = null;
    if (opening === null) return;
    const view = flow.getViewport();
    updateArea(view);
    if (checkEmpty.current && !anyOnScreen(placed, view, size.current)) go(reveal(nearest(placed, view, size.current)!, view, size.current));
    checkEmpty.current = false;
    // Not on `opening`: the map has no view of its own yet at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placed]);

  // Goes to an agent: opens the teams around it, then moves just far enough to show it.
  const reached = useRef(target);
  useLayoutEffect(() => {
    if (target === null || reached.current === target) return;
    const around = above(tree, target.id).filter((id) => folded.has(id));
    // Opened for now, not remembered: the person's own choice comes back after a reload.
    if (around.length > 0) return setChoices((now) => choose(now, around, false));
    reached.current = target;
    const card = placed.find((c) => c.agent.id === target.id);
    // Opening the panel has just made the map narrower.
    if (card) go(reveal(card, flow.getViewport(), measure()), true);
  }, [target, tree, folded, placed, flow, go]);

  const fold = useCallback((ids: readonly string[], on: boolean, animate: boolean) => {
    saveChoices(name, ids, on);
    setChoices((now) => choose(now, ids, on));
    setAnimating(animate);
  }, [name]);
  useEffect(() => {
    if (!animating) return;
    const timer = setTimeout(() => setAnimating(false), MOVE_MS + 50);
    return () => clearTimeout(timer);
  }, [animating, choices]);

  const now = useRef(folded);
  now.current = folded;
  const toggle = useCallback((id: string, animate: boolean) => {
    used.current = id;
    fold([id], !now.current.has(id), animate);
  }, [fold]);
  const actions = useMemo(() => ({ select: onSelect, toggle }), [onSelect, toggle]);

  const holder = selected === null ? null : shownAs(tree, folded, selected);
  const drawn = useRef(new Map<string, { says: string; node: CardNode }>());
  const nodes = useMemo(() => {
    const next = new Map<string, { says: string; node: CardNode }>();
    const manyProjects = new Set(placed.map((p) => p.agent.project)).size > 1;
    for (const { agent, head, depth, x, y, width, height, hidden } of placed) {
      const team = everyoneIn(tree, agent.id);
      const data: Card = {
        title: agent.title,
        label: roleLabel(agent.role, team.length > 0) + (manyProjects && depth === 0 ? `, ${agent.project}` : ""),
        head,
        status: agent.status,
        tokens: agent.tokens ? tokens(agent.tokens.fresh) : "No token data",
        agents: team.length,
        working: head ? team.filter((a) => a.status === "working").length : 0,
        hidden,
        selected: agent.id === selected,
        holds: agent.id === holder && agent.id !== selected,
      };
      const says = JSON.stringify([x, y, height, data]);
      const before = drawn.current.get(agent.id);
      const middle = anchorOf(head);
      next.set(agent.id, before?.says === says ? before : {
        says,
        node: {
          id: agent.id, type: "agent", position: { x, y }, width, height, measured: { width, height }, data,
          // The same points as the two handles on the card. Without them, lines vanish until a changed card is measured.
          handles: [
            { type: "target", position: Position.Left, x: -3, y: middle, width: 0, height: 0 },
            { type: "source", position: Position.Right, x: width + 3, y: middle, width: 0, height: 0 },
          ],
        },
      });
    }
    drawn.current = next;
    return [...next.values()].map((d) => d.node);
  }, [placed, tree, selected, holder]);

  const onPath = new Set(holder === null ? [] : [holder, ...above(tree, holder)]);
  const edges = useSame<Edge[]>(
    placed.flatMap(({ agent: { id } }) => {
      const parentId = tree.get(id)!.parentId;
      return parentId === null ? [] : [{ id: `${parentId}-${id}`, source: parentId, target: id, className: onPath.has(id) ? "on-path" : "", focusable: false }];
    }),
  );

  const cardOf = (id: string) => frame.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"] .card`);
  useImperativeHandle(ref, () => ({
    focus(id) {
      const card = id === null ? null : cardOf(shownAs(tree, folded, id));
      (card ?? frame.current?.querySelector<HTMLElement>(".react-flow"))?.focus({ preventScroll: true });
    },
  }), [tree, folded]);

  function onFocus(e: FocusEvent) {
    const id = e.target.closest<HTMLElement>("[data-id]")?.dataset.id;
    const card = placed.find((c) => c.agent.id === id);
    if (card && e.target.matches(":focus-visible")) go(reveal(card, flow.getViewport(), size.current));
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    const from = (e.target as HTMLElement).closest<HTMLElement>("[data-id]")?.dataset.id;
    if (from === undefined && e.target !== e.currentTarget) return;
    if (from !== undefined && e.key.startsWith("Arrow")) {
      e.preventDefault();
      const to = neighbour(placed, tree, from, e.key);
      if (to) cardOf(to)?.focus({ preventScroll: true });
      else if (e.key === "ArrowRight" && folded.has(from)) toggle(from, false);
      return;
    }
    const page = size.current.height * 0.9;
    const move = { ArrowUp: [0, STEP], ArrowDown: [0, -STEP], ArrowLeft: [STEP, 0], ArrowRight: [-STEP, 0], PageUp: [0, page], PageDown: [0, -page], Home: [0, Infinity], End: [0, -Infinity] }[e.key];
    if (!move) return;
    e.preventDefault();
    const { x, y, zoom } = flow.getViewport();
    go({ x: x + move[0]!, y: y + move[1]!, zoom });
  }

  const teams = foldable(tree);
  const open = teams.filter((id) => !folded.has(id) && placed.some((c) => c.agent.id === id));
  const foldAll = (ids: readonly string[], on: boolean, animate: boolean) => {
    if (ids.length === 0) return;
    checkEmpty.current = true;
    fold(ids, on, animate);
  };

  return (
    <Actions.Provider value={actions}>
      <div className="map-view" data-animating={animating}>
        <div className="map-frame" ref={frame}>
          {opening ? (
            <ReactFlow
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              className="dark"
              defaultViewport={opening}
              translateExtent={extent}
              onMoveEnd={(_, view) => updateArea(view)}
              minZoom={MIN_ZOOM}
              maxZoom={MAX_ZOOM}
              panOnScroll
              panOnScrollSpeed={1}
              zoomOnDoubleClick={false}
              nodesDraggable={false}
              nodesFocusable={false}
              nodesConnectable={false}
              elementsSelectable={false}
              disableKeyboardA11y
              deleteKeyCode={null}
              selectionKeyCode={null}
              multiSelectionKeyCode={null}
              panActivationKeyCode={null}
              zoomActivationKeyCode={null}
              tabIndex={0}
              aria-label="Agent map. Scroll with the arrow keys, or press Tab to reach the agents."
              onKeyDown={onKeyDown}
              onFocus={onFocus}
            >
              <Background variant={BackgroundVariant.Dots} gap={20} size={1} />
              <Extent cards={placed} size={size.current} />
            </ReactFlow>
          ) : null}
        </div>
        <div className="map-bar">
          {teams.length > 0 || folded.size > 0 ? (
            <div role="group" aria-label="Teams">
              <button type="button" aria-disabled={open.length === 0} onClick={(e) => foldAll(open, true, e.detail > 0)}>Fold all</button>
              <button type="button" aria-disabled={folded.size === 0} onClick={(e) => foldAll([...folded], false, e.detail > 0)}>Unfold all</button>
            </div>
          ) : null}
          <ZoomButtons onZoom={(zoom, animate) => go(zoomTo(flow.getViewport(), size.current, zoom), animate)} onFit={(animate) => go(fitView(last.current, size.current), animate)} />
        </div>
      </div>
    </Actions.Provider>
  );
}
