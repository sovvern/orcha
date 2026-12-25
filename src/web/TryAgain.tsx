import type { Loaded } from "./useLoad";

/** A failed load: what happened, and a way to try again. Whatever loaded before stays on screen. */
export function TryAgain({ what, from }: { what: string; from: Loaded<unknown> }) {
  if (!from.problem) return null;
  return (
    <div className="try-again">
      <p className="problem" role="alert">{what} {from.problem}</p>
      <button type="button" className="button" onClick={from.retry}>{from.retrying ? "Trying…" : "Try again"}</button>
    </div>
  );
}
