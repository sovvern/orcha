import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Agent, Answers, Message, OrchaClient, Question, Snapshot } from "../shared/contract";
import { summary } from "./answers";
import { Composer } from "./Composer";
import { addAnswered, useDesk } from "./desk";
import { MessageRow } from "./Message";
import { QuestionForm, QuestionText } from "./Questions";
import { conversation, type Item, PAGE, rowsOf, windowStart } from "./thread";
import { TryAgain } from "./TryAgain";
import { useLoad } from "./useLoad";

const senderOf = (item: Item) => item.label ?? (item.from === "you" ? "You" : item.from === "agent" ? "Agent" : (item.senderName ?? "Another agent"));
const NONE: readonly Message[] = [];

/** The scrolling conversation. `children` is what comes after the last message, such as a question. */
function Thread({ items, ready, questionId, children }: { items: readonly Item[]; ready: boolean; questionId: string | null; children: ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const seen = useRef<ReadonlySet<string> | null>(null);
  const keepFromEnd = useRef<number | null>(null);
  const [firstId, setFirstId] = useState<string | null>(null);
  const [unread, setUnread] = useState(false);
  const [spoken, setSpoken] = useState("");

  const start = windowStart(items, firstId);
  const rows = useMemo(() => rowsOf(items.slice(start)), [items, start]);

  useEffect(() => {
    if (firstId === null && items[start]) setFirstId(items[start].id);
  }, [firstId, items, start]);

  const toEnd = () => {
    const el = scroller.current!;
    el.scrollTop = el.scrollHeight;
    atEnd.current = true;
    setUnread(false);
  };

  // New messages: follow them at the end, otherwise leave the person where they are.
  useLayoutEffect(() => {
    if (!ready) return;
    const before = seen.current;
    seen.current = new Set(items.map((i) => i.id));
    if (!before) return toEnd();
    const fresh = items.filter((i) => !before.has(i.id));
    if (fresh.length === 0) return;
    // Only what was sent from here has a label.
    if (atEnd.current || fresh.some((i) => i.label)) toEnd();
    else setUnread(true);
    const others = fresh.filter((i) => i.from !== "you");
    if (others.length > 0) setSpoken(others.map((i) => `${senderOf(i)}: ${i.text.slice(0, 300)}`).join("\n"));
  }, [items, ready]);

  // A question starts at its first line, even when it is taller than the panel.
  useLayoutEffect(() => {
    if (!ready || !questionId || !atEnd.current) return;
    const el = scroller.current!;
    const question = el.querySelector(".question");
    if (question) el.scrollTop += question.getBoundingClientRect().top - el.getBoundingClientRect().top + 2;
  }, [ready, questionId]);

  // Keep the reading position when earlier messages are added above.
  useLayoutEffect(() => {
    const el = scroller.current!;
    if (keepFromEnd.current !== null) el.scrollTop = el.scrollHeight - keepFromEnd.current;
    keepFromEnd.current = null;
  }, [firstId]);

  const measure = () => {
    const el = scroller.current!;
    atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 32;
    if (atEnd.current) setUnread(false);
  };
  // Stops before the panel leaves the window, which also changes its size.
  useLayoutEffect(() => {
    const el = scroller.current!;
    let height = el.clientHeight;
    const observer = new ResizeObserver(() => {
      // The message box growing must not push the end out of sight. Unfolding a message is different: stay there.
      if (el.clientHeight !== height && atEnd.current) el.scrollTop = el.scrollHeight;
      height = el.clientHeight;
      measure();
    });
    observer.observe(el);
    observer.observe(content.current!);
    return () => observer.disconnect();
  }, []);

  function showEarlier() {
    const el = scroller.current!;
    keepFromEnd.current = el.scrollHeight - el.scrollTop;
    const next = Math.max(0, start - PAGE);
    setFirstId(items[next]!.id);
    if (next === 0) el.focus({ preventScroll: true });
  }

  return (
    <div className="thread">
      <div ref={scroller} className="panel-scroll" role="region" aria-label="Conversation" tabIndex={0} onScroll={measure}>
        <div ref={content} className="messages">
          {start > 0 ? <button type="button" className="button earlier" onClick={showEarlier}>Show earlier messages</button> : null}
          {rows.map(({ item, day, named }) => (
            <div key={item.id} className="entry" data-named={named}>
              {day ? <h3 className="day">{day}</h3> : null}
              <MessageRow from={item.from} sender={senderOf(item)} text={item.text} at={item.at} named={named} />
            </div>
          ))}
          {children}
        </div>
      </div>
      {unread ? <button type="button" className="button to-end" onClick={() => { toEnd(); scroller.current!.focus({ preventScroll: true }); }}>New messages</button> : null}
      <p className="sr-only" aria-live="polite">{spoken}</p>
    </div>
  );
}

export function Chat({ agent, parent, snapshot, client, onSelect }: { agent: Agent; parent: Agent | null; snapshot: Snapshot; client: OrchaClient; onSelect: (id: string) => void }) {
  const desk = useDesk(agent.id);
  const readOnly = snapshot.access === "read-only";
  const asks = agent.waitingFor === "question";
  const [handled, setHandled] = useState<readonly string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  /** The message box has been used here, so a new question does not take it away. */
  const [writing, setWriting] = useState(false);
  const thread = useLoad(() => client.messages(agent.id), `${agent.updatedAt}|${desk.sent}`);
  const questions = useLoad<readonly Question[]>(() => (asks ? client.questions(agent.id) : Promise.resolve([])), `${asks}|${agent.updatedAt}|${handled.length}`);

  const messages = thread.value ?? NONE;
  const items = useMemo(() => conversation(messages, desk.answered, desk.outgoing), [messages, desk.answered, desk.outgoing]);
  const open = questions.value?.filter((q) => !handled.includes(q.id)) ?? [];
  const question = open[0] ?? null;
  const questionId = question?.id ?? null;

  const heading = useRef<HTMLHeadingElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const chat = useRef<HTMLDivElement>(null);
  const moveFocus = useRef<"next" | "message" | null>(null);
  const answering = useRef<string | null>(null);
  const shown = useRef<string | null>(null);

  // A question that disappears without an answer from here was dealt with somewhere else.
  useEffect(() => {
    const before = shown.current;
    shown.current = questionId;
    if (questionId) setNotice(null);
    if (before && before !== questionId && before !== answering.current && !handled.includes(before)) setNotice("The last question is no longer open. It may have been answered in T3 Code.");
  }, [questionId, handled]);

  useEffect(() => {
    const to = moveFocus.current;
    if (!to) return;
    moveFocus.current = null;
    if (to === "next" && heading.current) {
      heading.current.focus();
      heading.current.scrollIntoView({ block: "start" });
    } else if (field.current) {
      field.current.focus();
      field.current.setSelectionRange(field.current.value.length, field.current.value.length);
    } else chat.current?.querySelector<HTMLElement>(".panel-scroll")?.focus();
  });

  async function answer(q: Question, answers: Answers) {
    answering.current = q.id;
    try {
      await client.answer(agent.id, q.id, answers);
      addAnswered(agent.id, { id: `answer/${q.id}`, from: "you", senderName: null, text: summary(q, answers), at: new Date().toISOString(), label: "You answered" });
    } catch (cause) {
      const now = await client.questions(agent.id).catch(() => null);
      if (!now || now.some((other) => other.id === q.id)) throw cause;
      setNotice("That question was already answered somewhere else, so your answer wasn’t sent.");
    }
    setHandled((ids) => [...ids, q.id]);
    if (document.activeElement === document.body || chat.current?.contains(document.activeElement)) moveFocus.current = "next";
  }

  const waitingForQuestion = asks && questions.value === undefined && !questions.problem;
  const holdBack = (question !== null || waitingForQuestion) && !writing;

  return (
    <div ref={chat} className="chat">
      <Thread items={items} ready={thread.value !== undefined} questionId={questionId}>
        {!thread.value && !thread.problem ? <p className="quiet">Loading messages…</p> : null}
        {thread.value && items.length === 0 ? <p className="quiet">No messages yet.</p> : null}
        {thread.value ? null : <TryAgain what="Couldn’t load the conversation." from={thread} />}
        {waitingForQuestion ? <p className="quiet">Loading the question…</p> : null}
        {questions.value ? null : <TryAgain what="Couldn’t load this agent’s question." from={questions} />}
        {notice ? <p className="notice" role="status">{notice}</p> : null}
        {asks && questions.value && !question && !notice && handled.length === 0 ? <p className="quiet">This agent is waiting for an answer, but no open question was found. Check its thread in T3 Code.</p> : null}
        {question && readOnly ? (
          <>
            <QuestionText key={question.id} question={question} title="This agent is asking" />
            <p className="quiet">Orcha is read-only, so answer this in T3 Code. To answer here, open the Read-only menu at the top and switch to messaging.</p>
          </>
        ) : question ? (
          <QuestionForm key={question.id} question={question} agentId={agent.id} title="This agent needs your answer" more={open.length - 1} headingRef={heading} onSend={(answers) => answer(question, answers)} />
        ) : null}
        {agent.waitingFor === "approval" ? (
          <section className="question">
            <h3>This agent is waiting for approval</h3>
            <p>Orcha can’t approve things. Open its thread in T3 Code and approve it there.</p>
          </section>
        ) : null}
      </Thread>
      {/* Outside the scrolling part, where it is seen from any position. */}
      {thread.value && thread.problem ? <div className="stale"><TryAgain what="Couldn’t check for new messages." from={thread} /></div> : null}
      {readOnly && question ? null : (
        <div className="composer">
          {readOnly ? (
            <p className="quiet">Orcha is read-only. To message agents, open the Read-only menu at the top and switch to messaging.</p>
          ) : !agent.canMessage ? (
            <>
              <p className="quiet">{question ? "You can answer the question above. Other messages have to go to its manager, because this agent runs inside its manager’s session." : "This agent runs inside its manager’s session, so it can’t be messaged directly."}</p>
              {parent ? <button type="button" className="button" onClick={() => onSelect(parent.id)}>Message {parent.title}</button> : null}
            </>
          ) : holdBack ? (
            <button type="button" className="link" onClick={() => { setWriting(true); moveFocus.current = "message"; }}>{desk.draft ? "Go back to your unsent message" : "Send a message instead"}</button>
          ) : (
            <Composer {...{ agent, parent, client, messages }} fieldRef={field} onFocus={() => setWriting(true)} />
          )}
        </div>
      )}
    </div>
  );
}
