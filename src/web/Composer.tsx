import { type FormEvent, type RefObject, useLayoutEffect } from "react";
import type { Agent, Message, OrchaClient } from "../shared/contract";
import { isSending, sendDraft, setDraft, useDesk } from "./desk";
import { fitHeight } from "./fitHeight";

export function Composer({ agent, parent, client, messages, fieldRef, onFocus }: { agent: Agent; parent: Agent | null; client: OrchaClient; messages: readonly Message[]; fieldRef: RefObject<HTMLTextAreaElement | null>; onFocus: () => void }) {
  const desk = useDesk(agent.id);
  const sending = isSending(desk);
  useLayoutEffect(() => {
    if (fieldRef.current) fitHeight(fieldRef.current);
  }, [desk.draft, fieldRef]);

  function send(event: FormEvent) {
    event.preventDefault();
    void sendDraft(client, agent.id, messages);
    // The button turns itself off once the box is empty, which would drop the focus.
    fieldRef.current?.focus();
  }

  return (
    <form onSubmit={send}>
      <label htmlFor="message">Message {agent.title}</label>
      <textarea
        ref={fieldRef}
        id="message"
        name="message"
        className="field"
        autoComplete="off"
        rows={2}
        placeholder={`Message ${agent.title}`}
        aria-describedby="message-hint"
        value={desk.draft}
        onChange={(e) => setDraft(agent.id, e.target.value)}
        onFocus={onFocus}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) send(e);
        }}
      />
      {desk.problem ? <p className="problem" role="alert">{desk.problem}</p> : null}
      <div className="composer-foot">
        <p className="quiet" id="message-hint">
          <span className="keys">Enter sends, Shift+Enter adds a line. </span>
          {agent.role === "worker" && parent ? `This also wakes ${parent.title}, which uses extra tokens.` : ""}
        </p>
        <button type="submit" className="button primary" disabled={!sending && desk.draft.trim() === ""} aria-disabled={sending}>{sending ? "Sending…" : "Send"}</button>
      </div>
    </form>
  );
}
