import { memo, useMemo, useRef, useState } from "react";
import { Markdown } from "./Markdown";
import { shortened } from "./text";

const CLOCK = new Intl.DateTimeFormat("en", { hour: "numeric", minute: "2-digit" });

/** Takes plain values, not the message object, so a refresh leaves unchanged messages and any selected text alone. */
export const MessageRow = memo(function MessageRow({ from, sender, text, at, named }: { from: string; sender: string; text: string; at: string; named: boolean }) {
  const short = useMemo(() => shortened(text), [text]);
  const [all, setAll] = useState(false);
  const row = useRef<HTMLElement>(null);
  const time = CLOCK.format(new Date(at));

  function toggle() {
    setAll(!all);
    // Folding a message whose start is out of sight would otherwise leave the person somewhere else.
    if (all) requestAnimationFrame(() => row.current?.scrollIntoView({ block: "nearest" }));
  }

  return (
    <article ref={row} className="message" data-from={from} data-named={named} aria-label={`${sender}, ${time}`}>
      {named ? <header><span>{sender}</span><time dateTime={at}>{time}</time></header> : null}
      <div className="bubble">
        <Markdown text={short !== null && !all ? `${short}…` : text} />
        {short !== null ? <button type="button" className="link" aria-expanded={all} onClick={toggle}>{all ? "Show less" : "Show all"}</button> : null}
      </div>
    </article>
  );
});
