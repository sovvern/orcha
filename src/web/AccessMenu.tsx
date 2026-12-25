import { useEffect, useRef, useState } from "react";
import type { OrchaClient, Snapshot } from "../shared/contract";
import { ACCESS_LABEL, rememberAccess, STEP_KEY, WHY_FULL_ACCESS } from "./access";
import { remember } from "./drafts";
import { reasonOf } from "./useLoad";

export function AccessMenu({ snapshot, client }: { snapshot: Snapshot; client: OrchaClient }) {
  const { access } = snapshot;
  const other = access === "read-only" ? "messaging" : "read-only";
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const signOut = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    rememberAccess(access);
    remember(STEP_KEY, "");
  }, [access]);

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

  async function run(work: () => Promise<void>, failure: string) {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      await work();
    } catch (cause) {
      setProblem(`${failure} ${reasonOf(cause)}`);
    } finally {
      setBusy(false);
    }
  }

  const leave = () =>
    run(async () => {
      // Forgotten first: the first-run screen appears before this call returns, and must not say the connection expired.
      rememberAccess(null);
      try {
        await client.signOut();
      } catch (cause) {
        rememberAccess(access);
        throw cause;
      }
    }, "Couldn’t sign out.");

  function confirm(next: boolean) {
    setConfirming(next);
    setProblem(null);
    requestAnimationFrame(() => (next ? cancel : signOut).current?.focus());
  }

  return (
    <div className="access">
      <button ref={button} type="button" className="access-button quiet" popoverTarget="access-menu" aria-expanded={open}>
        <span className="sr-only">Orcha’s access: </span>{ACCESS_LABEL[access]}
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
        <h2 id="access-title">{confirming ? "Sign out of T3 Code?" : ACCESS_LABEL[access]}</h2>
        {confirming ? (
          <p>Orcha loses its access and the map goes away. Your agents keep working. To come back, connect again with a new code.</p>
        ) : access === "read-only" ? (
          <>
            <p>Orcha can see your agents, their conversations and their code changes. It can’t send anything.</p>
            <p>With messaging you can also send messages and answer questions here. {WHY_FULL_ACCESS}</p>
          </>
        ) : (
          <>
            <p>Orcha can see your agents, send them messages and answer their questions.</p>
            <p>With read-only, Orcha can look but not send anything.</p>
          </>
        )}
        {confirming ? null : <p>Switching means connecting again with a new code.</p>}
        {problem ? <p className="problem" role="alert">{problem}</p> : null}
        <div className="access-actions">
          {confirming ? (
            <>
              <button type="button" className="button primary" aria-disabled={busy} onClick={() => void leave()}>{busy ? "Signing out…" : problem ? "Try again" : "Sign out"}</button>
              <button ref={cancel} type="button" className="button" onClick={() => confirm(false)}>Stay signed in</button>
            </>
          ) : (
            <>
              <button type="button" className="button" aria-disabled={busy} onClick={() => void run(() => client.signIn(other), "Couldn’t switch.")}>{busy ? "Starting…" : `Switch to ${ACCESS_LABEL[other].toLowerCase()}`}</button>
              <button ref={signOut} type="button" className="button" onClick={() => confirm(true)}>Sign out</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
