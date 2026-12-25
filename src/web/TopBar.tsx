import type { ReactNode } from "react";
import { SCENARIOS, type Scenario } from "../fake/teams";
import type { AgentStatus, Snapshot } from "../shared/contract";
import { STATUS_LABEL, timeFromNow, tokens } from "./format";

/** How many agents have a status. Pressing it goes to the next one. */
function GoTo({ status, count, onGo }: { status: AgentStatus; count: number; onGo: (status: AgentStatus) => void }) {
  const label = STATUS_LABEL[status];
  if (count === 0) return <div><dt>{label}</dt><dd className="num">0</dd></div>;
  return (
    <div data-status={status}>
      <dt>{label}</dt>
      <dd>
        <button type="button" className="num" aria-label={`${label}: ${count}. Go to the next one`} title="Go to the next one" onClick={() => onGo(status)}>
          {count}
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m4.5 2.5 3.5 3.5-3.5 3.5" /></svg>
        </button>
      </dd>
    </div>
  );
}

export function TopBar({ snapshot, demo, onDemo, onGo, access }: { snapshot: Snapshot | null; demo: Scenario | null; onDemo: (s: string) => void; onGo: (status: AgentStatus) => void; access: ReactNode }) {
  const usage = snapshot?.usage;
  const count = (status: AgentStatus) => snapshot?.agents.filter((a) => a.status === status).length ?? 0;
  return (
    <header className="top">
      <h1 translate="no">Orcha</h1>
      {demo ? (
        <label className="demo">Demo data
          <select name="demo" value={demo} onChange={(e) => onDemo(e.target.value)}>
            {Object.entries(SCENARIOS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
      ) : null}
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
          <div><dt>Working</dt><dd className="num">{count("working")}</dd></div>
          <GoTo status="needs-you" count={count("needs-you")} onGo={onGo} />
          {count("failed") > 0 ? <GoTo status="failed" count={count("failed")} onGo={onGo} /> : null}
        </dl>
      ) : null}
      {access}
    </header>
  );
}
