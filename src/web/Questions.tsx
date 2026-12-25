import { type FormEvent, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Answers, Question, QuestionPart } from "../shared/contract";
import { choose, chooseOwn, collect, missing, type Pick, pickOf, readPicks } from "./answers";
import { recall, remember } from "./drafts";
import { fitHeight } from "./fitHeight";
import { reasonOf } from "./useLoad";

function Part({ part, pick, problem, id, onPick }: { part: QuestionPart; pick: Pick; problem: string | null; id: string; onPick: (pick: Pick) => void }) {
  const field = useRef<HTMLTextAreaElement>(null);
  const clicked = useRef(false);
  const type = part.multiple ? "checkbox" : "radio";
  const problemId = `${id}-problem`;
  const describedBy = problem ? problemId : undefined;

  useLayoutEffect(() => {
    if (field.current) fitHeight(field.current);
    // After a click the next thing is to type. With the keyboard, focus stays so the arrow keys keep working.
    if (pick.own && clicked.current) {
      field.current?.focus();
      field.current?.setSelectionRange(field.current.value.length, field.current.value.length);
    }
    clicked.current = false;
  }, [pick]);

  return (
    <fieldset className="part" aria-describedby={describedBy}>
      <legend dir="auto">{part.text}</legend>
      {part.options.length > 0 ? <p className="quiet">{part.multiple ? "Choose any that apply" : "Choose one"}</p> : null}
      {part.options.map((option, i) => (
        <label key={i} className="choice">
          <input type={type} name={id} checked={pick.chosen.includes(option.label)} onChange={() => onPick(choose(part, pick, option.label))} aria-describedby={describedBy} />
          <span dir="auto">{option.label}{option.description ? <span className="quiet">{option.description}</span> : null}</span>
        </label>
      ))}
      {part.options.length > 0 ? (
        <label className="choice" onClick={(e) => { if (e.detail > 0) clicked.current = true; }}>
          <input type={type} name={id} checked={pick.own} onChange={() => onPick(chooseOwn(part, pick))} aria-describedby={describedBy} />
          <span>{part.multiple ? "Add your own answer" : "Type your own answer"}</span>
        </label>
      ) : null}
      {pick.own ? (
        <textarea
          ref={field}
          className="field"
          rows={part.options.length === 0 ? 2 : 1}
          aria-label={part.options.length === 0 ? part.text : `Your own answer: ${part.text}`}
          aria-describedby={describedBy}
          aria-invalid={problem ? true : undefined}
          value={pick.typed}
          onChange={(e) => onPick({ ...pick, typed: e.target.value })}
        />
      ) : null}
      {problem ? <p className="problem" id={problemId}>{problem}</p> : null}
    </fieldset>
  );
}

/** Asks one request at a time. `onSend` rejects when the answer did not arrive, and everything chosen stays. */
export function QuestionForm({ question, agentId, title, more, headingRef, onSend }: {
  question: Question; agentId: string; title: string; more: number; headingRef: RefObject<HTMLHeadingElement | null>; onSend: (answers: Answers) => Promise<void>;
}) {
  const key = `orcha-answer/${agentId}/${question.id}`;
  const [picks, setPicks] = useState(() => readPicks(recall(key)));
  const [checked, setChecked] = useState(false);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [announced, setAnnounced] = useState("");
  const form = useRef<HTMLFormElement>(null);

  // The reason appears above the button and would push it out of sight.
  useEffect(() => {
    if (failed) form.current?.querySelector(".question-foot")?.scrollIntoView({ block: "nearest" });
  }, [failed]);

  async function send(event: FormEvent) {
    event.preventDefault();
    if (sending) return;
    const result = collect(question, picks);
    if ("missing" in result) {
      setChecked(true);
      const first = question.parts.findIndex((p) => Object.hasOwn(result.missing, p.id));
      const part = question.parts[first]!;
      setAnnounced(result.missing[part.id]!);
      const fieldset = form.current?.querySelectorAll("fieldset")[first];
      (fieldset?.querySelector("textarea") ?? fieldset?.querySelector("input"))?.focus();
      fieldset?.scrollIntoView({ block: "nearest" });
      return;
    }
    setSending(true);
    setFailed(null);
    try {
      await onSend(result.answers);
      remember(key, "");
    } catch (cause) {
      setFailed(`Your answer wasn’t sent. ${reasonOf(cause)} Everything you chose is still here.`);
    } finally {
      setSending(false);
    }
  }

  return (
    <form ref={form} className="question" aria-labelledby="question-title" noValidate onSubmit={send}>
      <h3 id="question-title" ref={headingRef} tabIndex={-1}>{title}</h3>
      {question.parts.map((part, i) => {
        const pick = pickOf(picks, part);
        return (
          <Part
            key={part.id}
            id={`part-${i}`}
            part={part}
            pick={pick}
            problem={checked ? missing(part, pick) : null}
            onPick={(next) => {
              const all = { ...picks, [part.id]: next };
              setPicks(all);
              remember(key, JSON.stringify(all));
            }}
          />
        );
      })}
      <p className="sr-only" role="alert">{announced}</p>
      {failed ? <p className="problem" role="alert">{failed}</p> : null}
      <div className="question-foot">
        <span className="quiet">{more > 0 ? `${more} more ${more === 1 ? "question" : "questions"} after this` : ""}</span>
        <button type="submit" className="button primary" aria-disabled={sending}>{sending ? "Sending…" : question.parts.length > 1 ? "Send answers" : "Send answer"}</button>
      </div>
    </form>
  );
}

export function QuestionText({ question, title }: { question: Question; title: string }) {
  return (
    <section className="question" aria-labelledby="question-title">
      <h3 id="question-title">{title}</h3>
      {question.parts.map((part) => (
        <div key={part.id} className="part">
          <p dir="auto">{part.text}</p>
          {part.options.length > 0 ? (
            <ul>{part.options.map((o, i) => <li key={i} dir="auto">{o.label}{o.description ? <span className="quiet">{o.description}</span> : null}</li>)}</ul>
          ) : null}
        </div>
      ))}
    </section>
  );
}
