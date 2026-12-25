import type { Access, Agent, Change, ConnectionState, FileDiff, Message, OrchaClient, Question, SignIn } from "../shared/contract";
import { agentsFor, type Scenario, snapshotOf } from "./teams";

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const SAYS: Record<Agent["status"], string> = {
  working: "I've finished the first part and I'm running the tests now. No blockers.",
  "needs-you": "Should guests be able to save an address, or only signed-in customers? I recommend signed-in only, because guest addresses would need a separate clean-up job.",
  done: "Finished. All tests pass and my changes are committed.",
  failed: "The build failed: `CartLine` has no `discount` field. I need that added to the shared types before I can continue.",
  idle: "Ready. Waiting for my next task.",
};

const QUESTION: Question = {
  id: "q1",
  parts: [
    {
      id: "guests",
      text: "Should guests be able to save an address?",
      multiple: false,
      options: [
        { label: "Signed-in only", description: "Recommended. Nothing extra to build." },
        { label: "Guests too", description: "Needs a clean-up job for old addresses." },
      ],
    },
  ],
};

const CHANGES: readonly Change[] = [
  { id: "uncommitted", kind: "uncommitted", title: "Not committed yet", at: null, files: [{ path: "src/checkout/format.ts", additions: 4, deletions: 1 }] },
  { id: "9f2c1ab", kind: "commit", title: "Keep the discount when the basket changes", at: ago(12), files: [{ path: "src/checkout/basket.ts", additions: 6, deletions: 3 }, { path: "src/checkout/basket.test.ts", additions: 18, deletions: 0 }] },
  { id: "41d07be", kind: "commit", title: "Show the delivery date before payment", at: ago(47), files: [{ path: "src/checkout/delivery.tsx", additions: 32, deletions: 8 }] },
];

const DIFF: FileDiff["lines"] = [
  { kind: "hunk", text: "@@ -14,7 +14,10 @@ export function updateBasket" },
  { kind: "context", text: "export function updateBasket(basket: Basket, line: Line) {" },
  { kind: "removed", text: "  return { ...basket, lines: replace(basket.lines, line) };" },
  { kind: "added", text: "  const lines = replace(basket.lines, line);" },
  { kind: "added", text: "  const discount = stillValid(basket.discount, lines) ? basket.discount : null;" },
  { kind: "added", text: "  return { ...basket, lines, discount };" },
  { kind: "context", text: "}" },
];

export function createFakeClient(scenario: Scenario): OrchaClient {
  let agents = agentsFor(scenario);
  let access: Access = scenario === "read-only" ? "read-only" : "messaging";
  let signedOut = scenario === "signed-out";
  let signIn: SignIn | null = null;
  const listeners = new Set<(state: ConnectionState) => void>();
  const sent = new Map<string, Message[]>();
  let timer: ReturnType<typeof setInterval> | undefined;
  let approval: ReturnType<typeof setTimeout> | undefined;

  const state = (): ConnectionState => {
    if (signedOut) return { kind: "signed-out", signIn };
    if (scenario === "loading") return { kind: "connecting" };
    const snapshot = snapshotOf(agents, access);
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
  const tick = () => {
    agents = agents.map((a) =>
      a.status === "working" && a.tokens
        ? { ...a, tokens: { fresh: a.tokens.fresh + 140, cacheRead: a.tokens.cacheRead + 2_600 } }
        : a,
    );
    publish();
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      listener(state());
      if (scenario !== "loading" && scenario !== "disconnected") timer ??= setInterval(tick, 3_000);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          clearInterval(timer);
          timer = undefined;
        }
      };
    },
    async signIn(wanted) {
      clearTimeout(approval);
      signIn = { access: wanted, url: "about:blank", codeCommand: "t3 auth pairing create --ttl 15m", problem: null };
      publish();
      approval = setTimeout(() => {
        access = wanted;
        signedOut = false;
        publish();
      }, 6_000);
    },
    async cancelSignIn() {
      clearTimeout(approval);
      signIn = null;
      publish();
    },
    async signOut() {
      clearTimeout(approval);
      signedOut = true;
      signIn = null;
      publish();
    },
    async questions(id) {
      await pause(100);
      return find(id).waitingFor === "question" ? [QUESTION] : [];
    },
    async answer(id) {
      await pause(200);
      if (access === "read-only" || find(id).waitingFor !== "question") throw new Error("This question can't be answered any more.");
      agents = agents.map((a) => (a.id === id ? { ...a, status: "working", waitingFor: null, updatedAt: new Date().toISOString() } : a));
      publish();
    },
    async messages(id) {
      await pause(150);
      const a = find(id);
      const parent = agents.find((p) => p.id === a.parentId);
      const task: Message = {
        id: `${id}-task`,
        from: parent ? "other-agent" : "you",
        senderName: parent?.title ?? null,
        text: `Take on "${a.title}". Stay inside your own files, commit your work, and report back when the tests pass.`,
        at: ago(64),
      };
      return [task, { id: `${id}-reply`, from: "agent", senderName: null, text: SAYS[a.status], at: a.updatedAt }, ...(sent.get(id) ?? [])];
    },
    async sendMessage(id, text) {
      await pause(200);
      const a = find(id);
      if (access === "read-only" || !a.canMessage) throw new Error("This agent can't be messaged.");
      const thread = sent.get(id) ?? [];
      sent.set(id, thread);
      thread.push({ id: crypto.randomUUID(), from: "you", senderName: null, text, at: new Date().toISOString() });
      setTimeout(() => {
        thread.push({ id: crypto.randomUUID(), from: "agent", senderName: null, text: "Understood. (This is a demo reply.)", at: new Date().toISOString() });
        agents = agents.map((x) => (x.id === id ? { ...x, updatedAt: new Date().toISOString() } : x));
        publish();
      }, 1_200);
    },
    async changes(id) {
      await pause(150);
      const a = find(id);
      return a.changes === "none" || a.status === "idle" ? [] : a.status === "done" ? CHANGES.slice(1) : CHANGES;
    },
    async diff(_id, _change, path) {
      await pause(80);
      return { path, lines: DIFF, truncated: false };
    },
  };
}
