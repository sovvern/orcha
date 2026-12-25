import { useEffect, useRef, useState } from "react";
import type { OrchaClient } from "../shared/contract";
import { wasConnected } from "./access";
import { reasonOf } from "./useLoad";

export function FirstRun({ client }: { client: OrchaClient }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [lost] = useState(wasConnected);
  const heading = useRef<HTMLHeadingElement>(null);

  // The map is gone from the page, so start keyboard and screen reader users at the top of what replaced it.
  useEffect(() => heading.current?.focus(), []);

  async function connect() {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      await client.signIn();
    } catch (cause) {
      setProblem(reasonOf(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="setup">
      <div>
        <h2 ref={heading} tabIndex={-1}>Connect Orcha to T3 Code</h2>
        {lost ? <p className="notice">Orcha is no longer connected. A connection lasts 30 days, or until it is removed in T3 Code.</p> : null}
        <p>See the agents T3 Code runs on this computer, message them and answer their questions.</p>
        {problem ? <p className="problem" role="alert">Couldn’t connect. {problem}</p> : null}
        <div className="setup-actions">
          <button type="button" className="button primary" aria-disabled={busy} onClick={() => void connect()}>{busy ? "Connecting…" : problem ? "Try again" : "Connect"}</button>
          <span className="sr-only" role="status">{busy ? "Connecting to T3 Code" : ""}</span>
        </div>
        <p className="quiet">This gives Orcha Full access in T3 Code for 30 days. T3 Code needs that level for messaging any agent. It also covers stopping agents and changing T3 Code’s settings, which Orcha doesn’t do. You can disconnect at any time.</p>
      </div>
    </div>
  );
}
