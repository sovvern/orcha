import { useCallback, useEffect, useState } from "react";
import type { ConnectionState, OrchaClient } from "../shared/contract";
import { SCENARIOS, type Scenario } from "../fake/teams";
import { AgentMap } from "./AgentMap";
import { AgentPanel, type Tab } from "./AgentPanel";
import { AccessMenu } from "./AccessMenu";
import { FirstRun } from "./FirstRun";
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

export function App({ createClient }: { createClient: (demo: Scenario | null) => OrchaClient }) {
  const [params, change] = useAddress();
  const wanted = params.get("demo");
  /** null outside the demo, where `createClient` gives the real client. */
  const demo = wanted === null ? null : ((Object.hasOwn(SCENARIOS, wanted) ? wanted : "team") as Scenario);
  const [client, setClient] = useState<OrchaClient | null>(null);
  const [connection, setConnection] = useState<ConnectionState>({ kind: "connecting" });

  useEffect(() => {
    const next = createClient(demo);
    setClient(next);
    setConnection({ kind: "connecting" });
    return next.subscribe(setConnection);
  }, [createClient, demo]);

  const snapshot = connection.kind === "connected" ? connection.snapshot : connection.kind === "disconnected" ? connection.last : null;
  const selected = snapshot?.agents.find((a) => a.id === params.get("agent")) ?? null;
  const select = useCallback((id: string) => change({ agent: id }), [change]);
  const close = useCallback(() => change({ agent: null }), [change]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [close]);

  return (
    <div className="app">
      <TopBar snapshot={snapshot} demo={demo} onDemo={(s) => change({ demo: s, agent: null })} access={snapshot && client ? <AccessMenu snapshot={snapshot} client={client} /> : null} />
      {connection.kind === "disconnected" ? (
        <p className="banner" role="status">{connection.reason} {connection.last ? "Showing the last known state. " : ""}Start it and Orcha will reconnect.</p>
      ) : null}
      <main>
        <div className="map">
          {connection.kind === "signed-out" && client ? (
            <FirstRun signIn={connection.signIn} client={client} />
          ) : snapshot && snapshot.agents.length > 0 ? (
            <AgentMap key={demo ?? "live"} agents={snapshot.agents} selected={selected?.id ?? null} onSelect={select} />
          ) : (
            <div className="blank">
              {snapshot ? (
                <><h2>No agents yet</h2><p>Start a thread in T3 Code and it will appear here.</p></>
              ) : (
                <p>Connecting to T3 Code…</p>
              )}
            </div>
          )}
        </div>
        {selected && snapshot && client ? (
          <AgentPanel agent={selected} snapshot={snapshot} client={client} tab={params.get("tab") === "changes" ? "changes" : "chat"} onTab={(tab: Tab) => change({ tab })} onSelect={select} onClose={close} />
        ) : null}
      </main>
    </div>
  );
}
