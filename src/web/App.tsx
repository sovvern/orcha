import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AgentStatus, ConnectionState, OrchaClient } from "../shared/contract";
import { SCENARIOS, type Scenario } from "../fake/teams";
import { AgentMap, type MapHandle } from "./AgentMap";
import { AgentPanel, type Tab } from "./AgentPanel";
import { AccessMenu } from "./AccessMenu";
import { FirstRun } from "./FirstRun";
import { nextWith, steady, treeOf, withStatus } from "./folding";
import { STATUS_LABEL } from "./format";
import { TopBar } from "./TopBar";

/** The address holds what is open, so a reload or a shared link shows the same thing. */
function useAddress() {
  const [params, setParams] = useState(() => new URLSearchParams(location.search));
  useEffect(() => {
    const read = () => setParams(new URLSearchParams(location.search));
    addEventListener("popstate", read);
    return () => removeEventListener("popstate", read);
  }, []);
  const change = useCallback((values: Record<string, string | null>) => {
    const next = new URLSearchParams(location.search);
    for (const [key, value] of Object.entries(values)) value === null ? next.delete(key) : next.set(key, value);
    history.replaceState(null, "", next.size ? `?${next}` : location.pathname);
    setParams(next);
  }, []);
  return [params, change] as const;
}

/** When the panel that had the focus is gone, the notice that replaces it takes over. */
const catchFocus = (button: HTMLButtonElement | null) => {
  if (document.activeElement === document.body) button?.focus();
};

export function App({ createClient }: { createClient: (demo: Scenario | null) => OrchaClient }) {
  const [params, change] = useAddress();
  const wanted = params.get("demo");
  /** null outside the demo, where `createClient` gives the real client. */
  const demo = wanted === null ? null : ((Object.hasOwn(SCENARIOS, wanted) ? wanted : "team") as Scenario);
  const [client, setClient] = useState<OrchaClient | null>(null);
  const [connection, setConnection] = useState<ConnectionState>({ kind: "connecting" });

  const seen = useRef(new Map<string, number>());

  useEffect(() => {
    const next = createClient(demo);
    seen.current.clear();
    setClient(next);
    setConnection({ kind: "connecting" });
    return next.subscribe(setConnection);
  }, [createClient, demo]);

  const snapshot = connection.kind === "connected" ? connection.snapshot : connection.kind === "disconnected" ? connection.last : null;
  const agents = useMemo(() => steady(snapshot?.agents ?? [], seen.current), [snapshot]);
  const waiting = agents.filter((a) => a.status === "needs-you").length;
  useEffect(() => {
    document.title = waiting === 0 ? "Orcha" : `Orcha (${waiting} ${waiting === 1 ? "needs" : "need"} you)`;
  }, [waiting]);
  const wantedAgent = params.get("agent");
  const selected = agents.find((a) => a.id === wantedAgent) ?? null;
  const map = useRef<MapHandle>(null);
  /** Where the map should go. A new object each time, so going to the same agent again works. */
  const [target, setTarget] = useState(wantedAgent === null ? null : { id: wantedAgent });
  const [said, setSaid] = useState("");

  const select = useCallback((id: string) => {
    change({ agent: id });
    setTarget({ id });
  }, [change]);
  const close = useCallback(() => {
    // Focus on the map stays where it is. From anywhere else it returns to the agent that was open.
    if (wantedAgent !== null && !document.activeElement?.closest(".react-flow__node")) map.current?.focus(wantedAgent);
    change({ agent: null });
  }, [change, wantedAgent]);

  const visited = useRef<string | null>(null);
  function goToNext(status: AgentStatus) {
    const tree = treeOf(agents);
    const id = nextWith(tree, status, selected?.id ?? visited.current);
    if (id === null) return;
    visited.current = id;
    // Questions are in the chat.
    change({ tab: null });
    select(id);
    const all = withStatus(tree, status);
    setSaid(`${tree.get(id)!.agent.title}. ${STATUS_LABEL[status]}, ${all.indexOf(id) + 1} of ${all.length}.`);
  }

  useEffect(() => {
    if (wantedAgent === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      // Escape belongs to an open list, popover or dialog first.
      if (e.target instanceof HTMLSelectElement || document.querySelector(":popover-open, dialog[open]")) return;
      close();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [close, wantedAgent]);

  // Connecting replaces the whole screen, so the keyboard starts again at the map.
  const wasSignedOut = useRef(false);
  useEffect(() => {
    const connected = wasSignedOut.current && connection.kind === "connected";
    wasSignedOut.current = connection.kind === "signed-out";
    // The map needs a moment to measure itself before it is there.
    if (connected) requestAnimationFrame(() => document.activeElement === document.body && map.current?.focus(null));
  }, [connection.kind]);

  function showDemo(name: string) {
    change({ demo: name, agent: null });
    setTarget(null);
  }

  return (
    <div className="app">
      <TopBar snapshot={snapshot} demo={demo} onDemo={showDemo} onGo={goToNext} access={snapshot && client ? <AccessMenu snapshot={snapshot} client={client} /> : null} />
      <p className="sr-only" role="status">{said}</p>
      {connection.kind === "disconnected" && connection.last ? (
        <p className="banner" role="status">{connection.reason} Showing the last known state while Orcha keeps trying to reconnect.</p>
      ) : null}
      <main>
        <div className="map">
          {connection.kind === "signed-out" && client ? (
            <FirstRun signIn={connection.signIn} client={client} />
          ) : snapshot && snapshot.agents.length > 0 ? (
            <AgentMap key={demo ?? "live"} ref={map} name={demo ? `demo.${demo}` : "live"} agents={agents} selected={selected?.id ?? null} target={target} onSelect={select} />
          ) : (
            <div className="blank" role="status">
              {snapshot ? (
                <><h2>No agents yet</h2><p>Start a thread in T3 Code and it will appear here.</p></>
              ) : connection.kind === "disconnected" ? (
                <><h2>Not connected to T3 Code</h2><p>{connection.reason}</p><p>Orcha keeps trying by itself. Your agents appear here once it connects.</p></>
              ) : (
                <p>Connecting to T3 Code…</p>
              )}
            </div>
          )}
          {snapshot && wantedAgent !== null && !selected ? (
            <p className="note" role="status">This agent is no longer in T3 Code.<button ref={catchFocus} type="button" className="button" onClick={close}>Dismiss</button></p>
          ) : null}
        </div>
        {selected && snapshot && client ? (
          <AgentPanel agent={selected} snapshot={snapshot} client={client} tab={params.get("tab") === "changes" ? "changes" : "chat"} onTab={(tab: Tab) => change({ tab })} onSelect={select} onClose={close} />
        ) : null}
      </main>
    </div>
  );
}
