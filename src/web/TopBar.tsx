import type { ReactNode } from "react";
import { SCENARIOS, type Scenario } from "../fake/teams";
import type { Snapshot } from "../shared/contract";
import { timeFromNow, tokens } from "./format";

export function TopBar({ snapshot, demo, onDemo, access }: { snapshot: Snapshot | null; demo: Scenario | null; onDemo: (s: string) => void; access: ReactNode }) {
  const usage = snapshot?.usage;
  const waiting = snapshot?.agents.filter((a) => a.status === "needs-you").length ?? 0;
  const working = snapshot?.agents.filter((a) => a.status === "working").length ?? 0;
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
          <div><dt>Working</dt><dd className="num">{working}</dd></div>
          <div data-attention={waiting > 0}><dt>Needs you</dt><dd className="num">{waiting}</dd></div>
        </dl>
      ) : null}
      {access}
    </header>
  );
}
