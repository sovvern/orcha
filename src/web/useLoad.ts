import { useEffect, useRef, useState } from "react";

export const reasonOf = (cause: unknown) => (cause instanceof Error && cause.message ? cause.message : "Something went wrong.");

export interface Loaded<T> {
  /** The last value that arrived. It stays while a newer one loads or fails. */
  readonly value: T | undefined;
  readonly problem: string | null;
  readonly retrying: boolean;
  readonly retry: () => void;
}

/** Loads again when `key` changes. `key` names everything `load` depends on. */
export function useLoad<T>(load: () => Promise<T>, key: string): Loaded<T> {
  const [state, setState] = useState<{ value: T | undefined; problem: string | null; retrying: boolean }>({ value: undefined, problem: null, retrying: false });
  const [attempt, setAttempt] = useState(0);
  const started = useRef(0);
  const shown = useRef(0);
  useEffect(() => {
    const mine = ++started.current;
    load().then(
      (value) => {
        // Accept anything newer than what is on screen, so frequent changes cannot starve a slow reply.
        if (mine < shown.current) return;
        shown.current = mine;
        setState({ value, problem: null, retrying: false });
      },
      (cause: unknown) => {
        if (mine === started.current) setState((s) => ({ ...s, problem: reasonOf(cause), retrying: false }));
      },
    );
  }, [key, attempt]);
  return {
    ...state,
    retry() {
      setState((s) => ({ ...s, retrying: true }));
      setAttempt((n) => n + 1);
    },
  };
}
