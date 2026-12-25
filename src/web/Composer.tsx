import { type FormEvent, type RefObject, useLayoutEffect, useState } from "react";
import type { Agent, Message, OrchaClient } from "../shared/contract";
import { isSending, sendDraft, setDraft, useDesk } from "./desk";
import { fitHeight } from "./fitHeight";
import { modelName } from "./format";
import { reasonOf } from "./useLoad";

export function Composer({ agent, parent, client, messages, fieldRef, onFocus }: { agent: Agent; parent: Agent | null; client: OrchaClient; messages: readonly Message[]; fieldRef: RefObject<HTMLTextAreaElement | null>; onFocus: () => void }) {
  const desk = useDesk(agent.id);
  const sending = isSending(desk);
  const [voiceProblem, setVoiceProblem] = useState<string | null>(null);
  const problem = desk.problem ?? voiceProblem;
  useLayoutEffect(() => {
    if (fieldRef.current) fitHeight(fieldRef.current);
  }, [desk.draft, fieldRef]);

  function send(event: FormEvent) {
    event.preventDefault();
    setVoiceProblem(null);
    void sendDraft(client, agent.id, messages);
    // The button turns itself off once the box is empty, which would drop the focus.
    fieldRef.current?.focus();
  }

  function speak() {
    setVoiceProblem(null);
    // What is said is written where the focus is.
    fieldRef.current?.focus();
    client.dictate().catch((cause: unknown) => setVoiceProblem(reasonOf(cause)));
  }

  return (
    <form onSubmit={send}>
      <div className="compose">
        <textarea
          ref={fieldRef}
          id="message"
          name="message"
          autoComplete="off"
          rows={2}
          aria-label={`Message ${agent.title}`}
          placeholder={`Message ${agent.title}`}
          value={desk.draft}
          onChange={(e) => setDraft(agent.id, e.target.value)}
          onFocus={onFocus}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) send(e);
          }}
        />
        <div className="compose-foot">
          <span className="model"><span className="sr-only">Model: </span>{modelName(agent.model)}</span>
          <button type="button" className="mic" aria-label="Voice input" title="Voice input" onClick={speak}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="5.75" y="1.75" width="4.5" height="7.5" rx="2.25" /><path d="M3.25 7.5a4.75 4.75 0 0 0 9.5 0M8 12.25v2" /></svg>
          </button>
          <button type="submit" className="send" aria-label={sending ? "Sending" : "Send"} title="Send" disabled={!sending && desk.draft.trim() === ""} aria-disabled={sending}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M8 13V3M3.75 7.25 8 3l4.25 4.25" /></svg>
          </button>
        </div>
      </div>
      {problem ? <p className="problem" role="alert">{problem}</p> : null}
      {agent.role === "worker" && parent ? <p className="quiet">This also wakes {parent.title}, which uses extra tokens.</p> : null}
    </form>
  );
}
