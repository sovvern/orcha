import type { ConnectionState, OrchaClient, Snapshot } from "../shared/contract";

const STOPPED = "Orcha has stopped. Start it again from your terminal.";
const OPEN_LINK = "Open Orcha from the link in your terminal.";
const STORAGE_KEY = "orcha-secret";
/** Only tests change these. The server sends something at least every 15 seconds. */
const TIMING = { silenceMs: 40_000, firstRetryMs: 500, longestRetryMs: 5_000 };

class SecretRejected extends Error {}

/** Takes the secret out of the address bar, and keeps it for this tab so that reloading works. */
function readSecret(): string | null {
  const secret = new URLSearchParams(location.hash.slice(1)).get("secret");
  try {
    if (!secret) return sessionStorage.getItem(STORAGE_KEY);
    sessionStorage.setItem(STORAGE_KEY, secret);
  } catch {
    // Storage is blocked. Orcha works until the page is reloaded.
  }
  if (secret) history.replaceState(history.state, "", location.pathname + location.search);
  return secret;
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Reads one event stream until it ends, fails or goes quiet. EventSource can't be used: it can't send the secret. */
async function readEvents(secret: string, stop: AbortSignal, silenceMs: number, onState: (state: ConnectionState) => void) {
  const connection = new AbortController();
  const giveUp = () => connection.abort();
  let silence = setTimeout(giveUp, silenceMs);
  try {
    const response = await fetch("/api/events", {
      headers: { "X-Orcha-Secret": secret },
      cache: "no-store",
      signal: AbortSignal.any([stop, connection.signal]),
    });
    if (response.status === 401) throw new SecretRejected();
    if (!response.ok || !response.body) throw new Error(STOPPED);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let unread = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      clearTimeout(silence);
      silence = setTimeout(giveUp, silenceMs);
      const events = (unread + decoder.decode(value, { stream: true })).split("\n\n");
      unread = events.pop() ?? "";
      for (const event of events) {
        if (event.startsWith("data: ")) onState(JSON.parse(event.slice("data: ".length)) as ConnectionState);
      }
    }
  } finally {
    clearTimeout(silence);
    connection.abort();
  }
}

export function createHttpClient(timing = TIMING): OrchaClient {
  const secret = readSecret();
  // Opening a new link in the same tab only changes the fragment, which doesn't load the page again.
  addEventListener("hashchange", () => {
    if (location.hash.startsWith("#secret=")) location.reload();
  });

  const listeners = new Set<(state: ConnectionState) => void>();
  let state: ConnectionState = { kind: "connecting" };
  let last: Snapshot | null = null;
  let stream: AbortController | undefined;

  const publish = (next: ConnectionState) => {
    state = next;
    if (next.kind === "connected") last = next.snapshot;
    if (next.kind === "disconnected") last = next.last;
    if (next.kind === "signed-out") last = null;
    listeners.forEach((listener) => listener(next));
  };

  const listen = async (stop: AbortSignal) => {
    let wait = timing.firstRetryMs;
    while (!stop.aborted) {
      let rejected = !secret;
      try {
        if (secret) {
          await readEvents(secret, stop, timing.silenceMs, (next) => {
            wait = timing.firstRetryMs;
            if (!stop.aborted) publish(next);
          });
        }
      } catch (error) {
        rejected = error instanceof SecretRejected;
      }
      if (stop.aborted) return;
      publish({ kind: "disconnected", reason: rejected ? OPEN_LINK : STOPPED, last });
      // The secret changes on every start, so a rejected one never works again.
      if (rejected) return;
      await pause(wait);
      wait = Math.min(wait * 2, timing.longestRetryMs);
    }
  };

  const call = async <Result>(method: string, body: object = {}): Promise<Result> => {
    if (!secret) throw new Error(OPEN_LINK);
    let ok: boolean;
    let result: unknown;
    try {
      const response = await fetch(`/api/${method}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Orcha-Secret": secret },
        body: JSON.stringify(body),
      });
      ok = response.ok;
      result = await response.json();
    } catch {
      throw new Error(STOPPED);
    }
    if (!ok) throw new Error((result as { error?: string } | null)?.error ?? "Something went wrong in Orcha.");
    return result as Result;
  };

  return {
    subscribe(listener) {
      // Wrapped, so that subscribing the same function twice counts as two.
      const entry = (next: ConnectionState) => listener(next);
      listeners.add(entry);
      entry(state);
      if (!stream) {
        stream = new AbortController();
        void listen(stream.signal);
      }
      return () => {
        if (!listeners.delete(entry) || listeners.size > 0) return;
        stream?.abort();
        stream = undefined;
        state = { kind: "connecting" };
      };
    },
    signIn: (access) => call("signIn", { access }),
    cancelSignIn: () => call("cancelSignIn"),
    signOut: () => call("signOut"),
    questions: (agentId) => call("questions", { agentId }),
    answer: (agentId, questionId, answers) => call("answer", { agentId, questionId, answers }),
    messages: (agentId) => call("messages", { agentId }),
    sendMessage: (agentId, text) => call("sendMessage", { agentId, text }),
    changes: (agentId) => call("changes", { agentId }),
    diff: (agentId, changeId, path) => call("diff", { agentId, changeId, path }),
  };
}
