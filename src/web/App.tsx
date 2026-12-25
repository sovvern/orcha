import { useCallback, useEffect, useState } from "react";
import type { ConnectionState, OrchaClient, Snapshot } from "../shared/contract";
import { SCENARIOS, type Scenario } from "../fake/teams";
import { AgentMap } from "./AgentMap";
import { AgentPanel, type Tab } from "./AgentPanel";
import { timeFromNow, tokens } from "./format";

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

function TopBar({ snapshot, demo, onDemo }: { snapshot: Snapshot | null; demo: Scenario; onDemo: (s: string) => void }) {
  const usage = snapshot?.usage;
  const waiting = snapshot?.agents.filter((a) => a.status === "needs-you").length ?? 0;
  const working = snapshot?.agents.filter((a) => a.status === "working").length ?? 0;
  return (
    <header className="top">
      <h1 translate="no">Orcha</h1>
      <label className="demo">Demo data
        <select name="demo" value={demo} onChange={(e) => onDemo(e.target.value)}>
          {Object.entries(SCENARIOS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      {usage ? (
        <dl className="stats">
          <div title={usage.today ? `Plus ${tokens(usage.today.cacheRead)} re-read from cache` : undefined}>
            <dt>{usage.partial ? "New tokens today, at least" : "New tokens today"}</dt>
            <dd className="num">{usage.today ? tokens(usage.today.fresh) : "Not available"}</dd>
          </div>
          {usage.limits.map((limit) => (
            <div key={limit.label} title={limit.resetsAt ? `Resets ${timeFromNow(limit.resetsAt)}` : undefined}>
              <dt>{limit.label}</dt>
              <dd className="num">{limit.remainingPercent}% left</dd>
              <span className="meter" data-low={limit.remainingPercent <= 20} aria-hidden="true"><i style={{ transform: `scaleX(${limit.remainingPercent / 100})` }} /></span>
            </div>
          ))}
          <div><dt>Working</dt><dd className="num">{working}</dd></div>
          <div data-attention={waiting > 0}><dt>Needs you</dt><dd className="num">{waiting}</dd></div>
        </dl>
      ) : null}
    </header>
  );
}

export function App({ createClient }: { createClient: (demo: Scenario) => OrchaClient }) {
  const [params, change] = useAddress();
  const wanted = params.get("demo") ?? "team";
  const demo = (wanted in SCENARIOS ? wanted : "team") as Scenario;
  const [client, setClient] = useState<OrchaClient | null>(null);
  const [connection, setConnection] = useState<ConnectionState>({ kind: "connecting" });

  useEffect(() => {
    const next = createClient(demo);
    setClient(next);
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
      <TopBar snapshot={snapshot} demo={demo} onDemo={(s) => change({ demo: s, agent: null })} />
      {connection.kind === "disconnected" ? (
        <p className="banner" role="status">{connection.reason} {connection.last ? "Showing the last known state. " : ""}Start it and Orcha will reconnect.</p>
      ) : null}
      <main>
        <div className="map">
          {snapshot && snapshot.agents.length > 0 ? (
            <AgentMap key={demo} agents={snapshot.agents} selected={selected?.id ?? null} onSelect={select} />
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
