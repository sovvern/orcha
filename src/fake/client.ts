import type { Access, Agent, ConnectionState, Message, OrchaClient, Question, SignIn } from "../shared/contract";
import { changesOf, diffOf } from "./changes";
import { LIVE, questionsFor, threadOf } from "./conversations";
import { agentsFor, type Scenario, snapshotOf } from "./teams";

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const now = () => new Date().toISOString();

/** The demo approval page tells the demo client what was approved. Nothing else uses this. */
export const APPROVALS = "orcha-demo-sign-in";

const COMMANDS: Record<Access, string> = {
  "read-only": "t3 auth pairing create --ttl 15m",
  messaging: `& "C:\\Users\\Example Person\\AppData\\Local\\Programs\\T3 Code\\resources\\app\\bin\\t3.cmd" auth pairing create --scope full --base-dir "C:\\Users\\Example Person\\.t3" --ttl 15m`,
};

/** Statuses change, and workers come and go, so the map can be checked while it updates. */
function move(agents: readonly Agent[], tick: number): readonly Agent[] {
  const order: readonly Agent["status"][] = ["working", "done", "needs-you", "working", "failed", "idle"];
  const target = agents[(tick * 7) % agents.length]!;
  const status = order[tick % order.length]!;
  const next = agents.map((a): Agent =>
    a.id === target.id && a.role !== "lead" ? { ...a, status, waitingFor: status === "needs-you" ? "question" : null, updatedAt: now() } : a,
  );
  const extra = next.find((a) => a.id === "extra");
  if (extra) return tick % 6 === 0 ? next.filter((a) => a !== extra) : next;
  return tick % 6 === 3 ? [...next, { ...next.find((a) => a.id === "m1w0")!, id: "extra", title: "Search: ranking fixes", status: "working", waitingFor: null }] : next;
}

/** T3 may list the latest activity first. */
const byActivity = (agents: readonly Agent[]) => agents.toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));

/** Extra details on a few agents: several pull requests, unsafe text, and a question from an agent that cannot be messaged. */
function detail(agent: Agent, scenario: Scenario): Agent {
  if (agent.id === "storefront") {
    return { ...agent, pullRequests: [...agent.pullRequests, { number: 38, title: "Show the delivery date before payment", url: "https://example.com/pull/38", state: "merged" }, { number: 31, title: "Try a one-page checkout", url: "https://example.com/pull/31", state: "closed" }] };
  }
  if (agent.id === "cart") return { ...agent, pullRequests: [{ number: 44, title: "Basket summary <img src=x onerror=alert(1)>", url: "javascript:alert(1)", state: "open" }] };
  if (agent.id === "explore" && scenario === "waiting") return { ...agent, status: "needs-you", waitingFor: "question" };
  return agent;
}

export function createFakeClient(demo: Scenario | null): OrchaClient {
  const scenario = demo ?? "team";
  const small = !["large", "moving"].includes(scenario);
  let agents = small ? agentsFor(scenario).map((a) => detail(a, scenario)) : agentsFor(scenario);
  let access: Access = scenario === "read-only" ? "read-only" : "messaging";
  const listeners = new Set<(state: ConnectionState) => void>();
  let timer: ReturnType<typeof setInterval> | undefined;

  // The real server remembers an unfinished sign-in when the page is reloaded, so the demo does too.
  const signInKey = `orcha-demo-sign-in/${scenario}`;
  const load = (): SignIn | null => {
    try {
      return JSON.parse(sessionStorage.getItem(signInKey) ?? "null") as SignIn | null;
    } catch {
      return null;
    }
  };
  const save = (value: SignIn | null) => {
    signIn = value;
    try {
      if (value) sessionStorage.setItem(signInKey, JSON.stringify(value));
      else sessionStorage.removeItem(signInKey);
    } catch {
      // Without storage a reload starts over.
    }
  };
  let signIn = load();
  /** An earlier sign-in still works, so cancelling returns to the map. */
  let earlier = false;
  let signedOut = signIn !== null || scenario === "signed-out" || scenario === "sign-in-problem";
  let problems = scenario === "sign-in-problem" ? 1 : 0;
  let approvals: BroadcastChannel | undefined;

  const state = (): ConnectionState => {
    if (signedOut) return { kind: "signed-out", signIn };
    if (scenario === "loading") return { kind: "connecting" };
    if (scenario === "never-connected") return { kind: "disconnected", reason: "T3 Code isn't running.", last: null };
    const snapshot = snapshotOf(scenario === "projects" ? byActivity(agents) : agents, access, scenario !== "projects" && scenario !== "no-limits");
    return scenario === "disconnected"
      ? { kind: "disconnected", reason: "T3 Code isn't running.", last: snapshot }
      : { kind: "connected", snapshot };
  };
  const publish = () => listeners.forEach((listener) => listener(state()));
  const find = (id: string) => {
    const found = agents.find((a) => a.id === id);
    if (!found) throw new Error("This agent no longer exists.");
    return found;
  };
  const update = (id: string, values: Partial<Agent>) => {
    agents = agents.map((a) => (a.id === id ? { ...a, ...values, updatedAt: now() } : a));
    publish();
  };

  /** Everything written since the page opened, after the written thread. */
  const added = new Map<string, Message[]>();
  const add = (id: string, from: Message["from"], text: string) => added.set(id, [...(added.get(id) ?? []), { id: crypto.randomUUID(), from, senderName: null, text, at: now() }]);
  const threads = new Map<string, readonly Message[]>();
  /** How often each agent has asked something, and which requests were answered. */
  const asked = new Map<string, number>();
  const answered = new Set<string>();
  const openQuestions = (id: string): readonly Question[] => {
    const agent = find(id);
    return agent.waitingFor === "question" ? questionsFor(agent, small, asked.get(id) ?? 0).filter((q) => !answered.has(q.id)) : [];
  };

  let ticks = 0;
  let live = 0;
  let saves = 0;
  const tick = () => {
    ticks += 1;
    if (scenario === "moving") {
      const before = agents;
      agents = move(agents, ticks);
      for (const a of agents) if (a.waitingFor === "question" && before.find((b) => b.id === a.id)?.waitingFor !== "question") asked.set(a.id, (asked.get(a.id) ?? 0) + 1);
    }
    agents = agents.map((a) =>
      a.status === "working" && a.tokens
        ? { ...a, tokens: { fresh: a.tokens.fresh + 140, cacheRead: a.tokens.cacheRead + 2_600 } }
        : a,
    );
    // One manager writes something every six seconds, for about three minutes.
    if (small && ticks % 2 === 0 && live < LIVE.length * 3 && agents.some((a) => a.id === "payments")) {
      add("payments", "agent", LIVE[live % LIVE.length]!);
      live += 1;
      saves += 1;
      update("payments", {});
    } else publish();
  };

  /**
   * Stands in for the server's reply time, and for its failures in the "errors" demo. There, sending always
   * fails. Reading fails too, except for Storefront, and for Payments it works for twelve seconds at a time.
   */
  const request = async (ms: number, id: string, kind: "read" | "write") => {
    await pause(ms);
    if (scenario !== "errors") return;
    const works = kind === "read" && (id === "storefront" || (id === "payments" && Math.floor(ticks / 4) % 2 === 0));
    if (!works) throw new Error("T3 Code didn't answer.");
  };
  /** In the "errors" demo, connecting and signing out fail once each. */
  const failing = new Set(scenario === "errors" ? ["sign-in", "sign-out"] : []);
  const failOnce = async (what: string) => {
    await pause(400);
    if (failing.delete(what)) throw new Error("T3 Code didn't answer.");
  };

  function waitForApproval() {
    approvals?.close();
    approvals = new BroadcastChannel(APPROVALS);
    approvals.onmessage = async ({ data }: MessageEvent<unknown>) => {
      const mine = signIn;
      await pause(1_500);
      if (!mine || mine !== signIn || mine.problem) return;
      const wanted = mine.access === "messaging" ? "Full access" : "Read only";
      if (problems > 0) {
        problems -= 1;
        save({ ...mine, problem: "The code ran out before it was used." });
      } else if (data !== wanted) {
        save({ ...mine, problem: `T3 Code approved “${data === "Auto" || data === "Read only" || data === "Full access" ? data : "something else"}”, but Orcha needs “${wanted}”.` });
      } else {
        access = mine.access;
        signedOut = false;
        save(null);
      }
      publish();
    };
  }
  if (signIn) waitForApproval();

  return {
    subscribe(listener) {
      listeners.add(listener);
      listener(state());
      if (scenario !== "loading" && scenario !== "disconnected" && scenario !== "never-connected") timer ??= setInterval(tick, 3_000);
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0) return;
        clearInterval(timer);
        timer = undefined;
      };
    },
    async signIn(wanted) {
      await failOnce("sign-in");
      earlier ||= !signedOut;
      signedOut = true;
      save({ access: wanted, url: new URL("/src/fake/approve.html", globalThis.location?.href ?? "http://127.0.0.1").href, codeCommand: COMMANDS[wanted], problem: null });
      waitForApproval();
      publish();
    },
    async cancelSignIn() {
      await pause(200);
      approvals?.close();
      signedOut = !earlier;
      save(null);
      publish();
    },
    async signOut() {
      await failOnce("sign-out");
      approvals?.close();
      earlier = false;
      signedOut = true;
      save(null);
      publish();
    },
    async questions(id) {
      await request(100, id, "read");
      return openQuestions(id);
    },
    async answer(id, questionId, answers) {
      await request(400, id, "write");
      const question = openQuestions(id).find((q) => q.id === questionId);
      if (scenario === "large" && id === "m1" && question) {
        // Shows what happens when someone was quicker inside T3 Code.
        answered.add(questionId);
        update(id, { status: "working", waitingFor: null });
        throw new Error("This question was already answered.");
      }
      if (access === "read-only" || !question) throw new Error("This question can't be answered any more.");
      if (question.parts.some((part) => !answers[part.id]?.some((a) => a.trim()))) throw new Error("Every part needs an answer.");
      answered.add(questionId);
      update(id, openQuestions(id).length > 0 ? {} : { status: "working", waitingFor: null });
      setTimeout(() => {
        add(id, "agent", "Thanks, that's what I needed. Carrying on.");
        update(id, {});
      }, 1_500);
    },
    async messages(id) {
      await request(150, id, "read");
      const a = find(id);
      if (!threads.has(id)) threads.set(id, threadOf(a, agents.find((p) => p.id === a.parentId), small));
      return [...threads.get(id)!, ...(added.get(id) ?? [])];
    },
    async sendMessage(id, text) {
      await request(400, id, "write");
      if (access === "read-only" || !find(id).canMessage) throw new Error("This agent can't be messaged.");
      add(id, "you", text);
      setTimeout(() => {
        add(id, "agent", "Understood. (This is a demo reply.)");
        update(id, {});
      }, 1_200);
    },
    async changes(id) {
      await request(150, id, "read");
      const a = find(id);
      if (a.changes !== "own" || a.status === "idle") return [];
      const all = changesOf(id, small);
      return a.status === "done" ? all.filter((c) => c.kind === "commit") : all;
    },
    async diff(id, changeId, path) {
      await request(80, id, "read");
      const change = changesOf(id, small).find((c) => c.id === changeId);
      if (!change) throw new Error("This change no longer exists.");
      return diffOf(change, path, change.kind === "uncommitted" && id === "payments" ? saves : 0);
    },
  };
}
