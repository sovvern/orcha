import { type FormEvent, useEffect, useState } from "react";
import type { Agent, Change, FileDiff, Message, OrchaClient, Snapshot } from "../shared/contract";
import { ROLE_LABEL, STATUS_LABEL, timeFromNow, tokens } from "./format";

export type Tab = "chat" | "changes";
type Loaded<T> = { state: "loading" } | { state: "ready"; value: T } | { state: "failed"; reason: string };

function useLoad<T>(load: () => Promise<T>, key: string): Loaded<T> {
  const [result, setResult] = useState<{ key: string; value: Loaded<T> }>({ key: "", value: { state: "loading" } });
  useEffect(() => {
    let current = true;
    load().then(
      (value) => current && setResult({ key, value: { state: "ready", value } }),
      (error: unknown) => current && setResult({ key, value: { state: "failed", reason: error instanceof Error ? error.message : "Something went wrong." } }),
    );
    return () => {
      current = false;
    };
    // `key` names everything `load` depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  // Keep showing the same agent's content while it refreshes, never another agent's.
  return result.key.split("|")[0] === key.split("|")[0] ? result.value : { state: "loading" };
}

const SENDER = { you: () => "You", agent: () => "Agent", "other-agent": (m: Message) => m.senderName ?? "Another agent" };

function Chat({ agent, parent, snapshot, client, onSelect }: { agent: Agent; parent: Agent | null; snapshot: Snapshot; client: OrchaClient; onSelect: (id: string) => void }) {
  const [sends, setSends] = useState(0);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const thread = useLoad(() => client.messages(agent.id), `${agent.id}|${agent.updatedAt}|${sends}`);

  async function send(event: FormEvent) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setError(null);
    try {
      await client.sendMessage(agent.id, text);
      setDraft("");
      setSends((n) => n + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The message wasn't sent. Try again.");
    } finally {
      setSending(false);
    }
  }

  return (
    <>
      <div className="panel-scroll" aria-live="polite">
        {thread.state === "loading" ? <p className="quiet">Loading messages…</p> : null}
        {thread.state === "failed" ? <p className="problem">{thread.reason}</p> : null}
        {thread.state === "ready"
          ? thread.value.map((m) => (
              <article key={m.id} className="message" data-from={m.from}>
                <header>{SENDER[m.from](m)}<time dateTime={m.at}>{timeFromNow(m.at)}</time></header>
                <p>{m.text}</p>
              </article>
            ))
          : null}
      </div>
      <div className="composer">
        {snapshot.access === "read-only" ? (
          <p className="quiet">Orcha is read-only. Reconnect with messaging turned on to talk to agents.</p>
        ) : !agent.canMessage ? (
          <>
            <p className="quiet">This agent runs inside its manager’s session, so it can’t be messaged directly.</p>
            {parent ? <button type="button" className="button" onClick={() => onSelect(parent.id)}>Message {parent.title}</button> : null}
          </>
        ) : (
          <form onSubmit={send}>
            <label htmlFor="message">Message {agent.title}</label>
            <textarea
              id="message"
              name="message"
              autoComplete="off"
              rows={2}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) void send(e);
              }}
            />
            {error ? <p className="problem" role="alert">{error}</p> : null}
            <div className="composer-foot">
              <span className="quiet">{agent.role === "worker" && parent ? `Also wakes ${parent.title}, which uses extra tokens` : ""}</span>
              <button type="submit" className="button primary" disabled={sending || draft.trim() === ""}>{sending ? "Sending…" : "Send"}</button>
            </div>
          </form>
        )}
      </div>
    </>
  );
}

const total = (change: Change, key: "additions" | "deletions") => change.files.reduce((sum, f) => sum + f[key], 0);
const MARK: Record<FileDiff["lines"][number]["kind"], string> = { added: "+", removed: "−", context: " ", hunk: "" };

function Diff({ client, agentId, change, path }: { client: OrchaClient; agentId: string; change: Change; path: string }) {
  const diff = useLoad(() => client.diff(agentId, change.id, path), `${agentId}/${change.id}/${path}`);
  if (diff.state === "loading") return <p className="quiet">Loading changes…</p>;
  if (diff.state === "failed") return <p className="problem">{diff.reason}</p>;
  return (
    <div className="diff" role="region" aria-label={`Changes in ${path}`} tabIndex={0}>
      <div>
        {diff.value.lines.map((line, i) => (
          <code key={i} data-kind={line.kind}><span>{MARK[line.kind]}</span>{line.text}</code>
        ))}
      </div>
      {diff.value.truncated ? <p className="quiet">This file is too large to show in full.</p> : null}
    </div>
  );
}

function Changes({ agent, client }: { agent: Agent; client: OrchaClient }) {
  const changes = useLoad(() => client.changes(agent.id), `${agent.id}|${agent.updatedAt}`);
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="panel-scroll">
      {agent.changes === "shared" ? <p className="notice">Other agents work in the same folder, so some of these changes may be theirs.</p> : null}
      {agent.pullRequests.map((pr) => (
        <a key={pr.number} className="pull-request" href={pr.url} target="_blank" rel="noreferrer">
          <span>{pr.title}</span>
          <span className="quiet">Pull request #{pr.number}, {pr.state}</span>
        </a>
      ))}
      {changes.state === "loading" ? <p className="quiet">Loading changes…</p> : null}
      {changes.state === "failed" ? <p className="problem">{changes.reason}</p> : null}
      {changes.state === "ready" && changes.value.length === 0 ? <p className="quiet">No code changes yet.</p> : null}
      {changes.state === "ready"
        ? changes.value.map((change) => (
            <section key={change.id} className="change" data-kind={change.kind}>
              <h3>{change.title}</h3>
              <p className="quiet num">
                {change.at ? `${timeFromNow(change.at)}, ` : ""}
                <span className="plus">+{total(change, "additions")}</span> <span className="minus">−{total(change, "deletions")}</span>
              </p>
              {change.files.map((file) => {
                const id = `${change.id}/${file.path}`;
                return (
                  <div key={file.path}>
                    <button type="button" className="file" aria-expanded={open === id} onClick={() => setOpen(open === id ? null : id)}>
                      <span title={file.path}>{file.path}</span>
                      <span className="num"><span className="plus">+{file.additions}</span> <span className="minus">−{file.deletions}</span></span>
                    </button>
                    {open === id ? <Diff client={client} agentId={agent.id} change={change} path={file.path} /> : null}
                  </div>
                );
              })}
            </section>
          ))
        : null}
    </div>
  );
}

export function AgentPanel(props: { agent: Agent; snapshot: Snapshot; client: OrchaClient; tab: Tab; onTab: (tab: Tab) => void; onSelect: (id: string) => void; onClose: () => void }) {
  const { agent, snapshot, client, tab, onTab, onSelect, onClose } = props;
  const parent = snapshot.agents.find((a) => a.id === agent.parentId) ?? null;
  return (
    <aside className="panel" aria-label={agent.title} data-status={agent.status}>
      <header className="panel-head">
        <div>
          <h2>{agent.title}</h2>
          <button type="button" className="icon-button" aria-label="Close panel" onClick={onClose}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8" /></svg>
          </button>
        </div>
        <p><span className="status">{STATUS_LABEL[agent.status]}</span>{ROLE_LABEL[agent.role]}, {agent.model}</p>
        <dl>
          <div><dt>New tokens</dt><dd className="num">{agent.tokens ? tokens(agent.tokens.fresh) : "Not available"}</dd></div>
          <div><dt>Re-read from cache</dt><dd className="num">{agent.tokens ? tokens(agent.tokens.cacheRead) : "Not available"}</dd></div>
          <div><dt>Branch</dt><dd title={agent.branch ?? undefined}>{agent.branch ?? "None"}</dd></div>
        </dl>
        <nav aria-label="Agent details">
          {(["chat", "changes"] as const).map((t) => (
            <button key={t} type="button" aria-current={tab === t ? "page" : undefined} onClick={() => onTab(t)}>{t === "chat" ? "Chat" : "Changes"}</button>
          ))}
        </nav>
      </header>
      {tab === "chat" ? <Chat key={agent.id} {...{ agent, parent, snapshot, client, onSelect }} /> : <Changes key={agent.id} agent={agent} client={client} />}
    </aside>
  );
}
