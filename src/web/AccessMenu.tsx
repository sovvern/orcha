import { useEffect, useRef, useState } from "react";
import type { OrchaClient } from "../shared/contract";
import { rememberConnected } from "./access";
import { reasonOf } from "./useLoad";

export function AccessMenu({ client }: { client: OrchaClient }) {
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const signOut = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);

  useEffect(() => rememberConnected(true), []);

  useEffect(() => {
    if (!open) return;
    // Popovers sit above the page, so the menu is placed by hand: under the button and inside the window.
    const place = () => {
      const at = button.current!.getBoundingClientRect();
      const el = menu.current!;
      el.style.top = `${at.bottom + 8}px`;
      el.style.left = `${Math.max(16, Math.min(at.right, innerWidth - 16) - el.offsetWidth)}px`;
      el.style.maxHeight = `${innerHeight - at.bottom - 24}px`;
    };
    // Handled here so that Escape closes only the menu, not the agent panel too.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      menu.current?.hidePopover();
      button.current?.focus();
    };
    place();
    addEventListener("resize", place);
    document.addEventListener("keydown", onKey);
    return () => {
      removeEventListener("resize", place);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function leave() {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    // Forgotten first: the first screen appears before this call returns, and must not say the connection was lost.
    rememberConnected(false);
    try {
      await client.signOut();
    } catch (cause) {
      rememberConnected(true);
      setProblem(`Couldn’t disconnect. ${reasonOf(cause)}`);
    } finally {
      setBusy(false);
    }
  }

  function confirm(next: boolean) {
    setConfirming(next);
    setProblem(null);
    requestAnimationFrame(() => (next ? cancel : signOut).current?.focus());
  }

  return (
    <div className="access">
      <button ref={button} type="button" className="access-button quiet" popoverTarget="access-menu" aria-expanded={open}>
        <span className="sr-only">Connection to </span>T3 Code
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 6.5 3 3 3-3" /></svg>
      </button>
      <div
        ref={menu}
        id="access-menu"
        popover="auto"
        className="access-menu"
        role="dialog"
        aria-labelledby="access-title"
        onToggle={(e) => {
          setOpen(e.newState === "open");
          if (e.newState === "closed") {
            setConfirming(false);
            setProblem(null);
          }
        }}
      >
        <h2 id="access-title">{confirming ? "Disconnect from T3 Code?" : "T3 Code"}</h2>
        {confirming ? (
          <p>The map goes away and Orcha loses its access. Your agents keep working. You can connect again at any time.</p>
        ) : (
          <p>Orcha can see your agents, send them messages and answer their questions.</p>
        )}
        {problem ? <p className="problem" role="alert">{problem}</p> : null}
        <div className="access-actions">
          {confirming ? (
            <>
              <button type="button" className="button primary" aria-disabled={busy} onClick={() => void leave()}>{busy ? "Disconnecting…" : problem ? "Try again" : "Disconnect"}</button>
              <button ref={cancel} type="button" className="button" onClick={() => confirm(false)}>Stay connected</button>
            </>
          ) : (
            <button ref={signOut} type="button" className="button" onClick={() => confirm(true)}>Disconnect</button>
          )}
        </div>
      </div>
    </div>
  );
}
