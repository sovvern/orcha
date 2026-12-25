import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Agent, OrchaClient, Snapshot } from "../shared/contract";
import { Changes } from "./Changes";
import { Chat } from "./Chat";
import { modelName, roleLabel, STATUS_LABEL, tokens } from "./format";

export type Tab = "chat" | "changes";
const TABS: readonly { id: Tab; label: string }[] = [{ id: "chat", label: "Chat" }, { id: "changes", label: "Changes" }];

/** The selected card on the map. */
const card = () => document.querySelector<HTMLElement>('main [aria-pressed="true"]');

export function AgentPanel(props: { agent: Agent; snapshot: Snapshot; client: OrchaClient; tab: Tab; onTab: (tab: Tab) => void; onSelect: (id: string) => void; onClose: () => void }) {
  const { agent, snapshot, client, tab, onTab, onSelect, onClose } = props;
  const parent = snapshot.agents.find((a) => a.id === agent.parentId) ?? null;
  const panel = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const tabs = useRef<HTMLDivElement>(null);
  const [hint, setHint] = useState(false);

  // Opening the panel leaves focus on the map. F6 moves between the two, and is only mentioned to people using a keyboard.
  useEffect(() => setHint(document.activeElement?.matches("[aria-pressed]:focus-visible") ?? false), [agent.id]);
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "F6" || e.ctrlKey || e.altKey || e.metaKey) return;
      e.preventDefault();
      (panel.current?.contains(document.activeElement) ? card() : heading.current)?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  // Closing from inside the panel gives focus back to the map instead of losing it.
  useLayoutEffect(() => {
    const element = panel.current;
    return () => {
      if (element?.contains(document.activeElement)) card()?.focus({ preventScroll: true });
    };
  }, []);

  function onTabKey(e: KeyboardEvent) {
    const next = { ArrowLeft: "chat", ArrowRight: "changes", Home: "chat", End: "changes" }[e.key] as Tab | undefined;
    if (!next) return;
    e.preventDefault();
    onTab(next);
    tabs.current?.querySelector<HTMLElement>(`#tab-${next}`)?.focus();
  }

  return (
    <aside ref={panel} className="panel" aria-labelledby="panel-title" data-status={agent.status}>
      <header className="panel-head">
        <div className="panel-title">
          <h2 id="panel-title" ref={heading} tabIndex={-1} title={agent.title}>{agent.title}</h2>
          <button type="button" className="icon-button" aria-label="Close panel" onClick={onClose}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8" /></svg>
          </button>
        </div>
        <p className="quiet"><span className="status">{STATUS_LABEL[agent.status]}</span>{roleLabel(agent.role, snapshot.agents.some((a) => a.parentId === agent.id))}, {modelName(agent.model)}, {agent.project}</p>
        <dl>
          {agent.tokens ? (
            <>
              <div><dt>New tokens</dt><dd className="num">{tokens(agent.tokens.fresh)}</dd></div>
              <div title="Text the model read again from its cache"><dt>Re-read</dt><dd className="num">{tokens(agent.tokens.cacheRead)}</dd></div>
            </>
          ) : (
            <div><dt>Tokens</dt><dd>Not available</dd></div>
          )}
          <div className="branch"><dt>Branch</dt><dd title={agent.branch ?? undefined}>{agent.branch ?? "Not available"}</dd></div>
        </dl>
        <div className="tabs">
          <div ref={tabs} role="tablist" aria-label="Agent details" onKeyDown={onTabKey}>
            {TABS.map((t) => (
              <button key={t.id} type="button" role="tab" id={`tab-${t.id}`} aria-selected={tab === t.id} aria-controls="tab-panel" tabIndex={tab === t.id ? 0 : -1} onClick={() => onTab(t.id)}>{t.label}</button>
            ))}
          </div>
          <span className="quiet" role="status">{hint ? "F6 moves between map and panel" : ""}</span>
        </div>
      </header>
      <div className="tab-panel" role="tabpanel" id="tab-panel" aria-labelledby={`tab-${tab}`}>
        {tab === "chat" ? <Chat key={agent.id} {...{ agent, parent, client, onSelect }} /> : <Changes key={agent.id} agent={agent} client={client} />}
      </div>
    </aside>
  );
}
