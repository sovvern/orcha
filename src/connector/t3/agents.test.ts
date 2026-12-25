import { expect, test } from "vitest";
import { buildTeam, type Details } from "./agents";
import { thread } from "./fakeT3";
import type { Thread } from "./types";

const NOW = Date.parse("2026-03-10T12:00:00.000Z");
const ago = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();
const projects = new Map([["p1", { id: "p1", title: "Shop", workspaceRoot: "C:\\work\\shop" }]]);

const repositoryOf = (folder: string) => folder.replace(/[/]sub$/, "");

function build(threads: Thread[], senders: Record<string, string> = {}, more: Record<string, Partial<Details>> = {}) {
  const details = new Map(
    threads.map(({ threadId }) => [
      threadId,
      { sender: senders[threadId] ?? null, branch: null, worktreePath: `/work/${threadId}`, hasQuestion: false, pullRequests: [], ...more[threadId] },
    ]),
  );
  const team = buildTeam(threads, details, projects, repositoryOf, NOW);
  return { team, agent: (id: string) => team.agents.find((agent) => agent.id === id) };
}
const worker = (id: string, parentThreadId: string, changes = {}) => thread(id, { parentThreadId, relationshipToParent: "subagent", updatedAt: ago(0), ...changes });

test("works out parents and roles from the tree", () => {
  const { agent } = build([thread("lead", { updatedAt: ago(0) }), thread("manager", { updatedAt: ago(0) }), worker("worker", "manager"), worker("inner", "worker", { readOnly: true })], { manager: "lead", worker: "lead" });
  expect(agent("lead")).toMatchObject({ role: "lead", parentId: null, parentSource: null, canMessage: true });
  expect(agent("manager")).toMatchObject({ role: "manager", parentId: "lead", parentSource: "inferred" });
  expect(agent("worker")).toMatchObject({ role: "worker", parentId: "manager", parentSource: "reported" });
  expect(agent("inner")).toMatchObject({ role: "worker", parentId: "worker", canMessage: false, changes: "shared" });
});

test("a launched agent is a manager before it has workers", () => {
  const { agent } = build([thread("lead", { updatedAt: ago(0) }), thread("launched", { updatedAt: ago(0) }), worker("delegated", "lead")], { launched: "lead", delegated: "lead" });
  expect(agent("launched")!.role).toBe("manager");
  expect(agent("delegated")!.role).toBe("worker");
});

test("never builds a loop, and treats a fork as independent", () => {
  const { agent } = build([worker("child", "top"), thread("top", { updatedAt: ago(0) }), thread("fork", { parentThreadId: "top", relationshipToParent: "fork", updatedAt: ago(0) }), thread("self", { updatedAt: ago(0) })], { top: "child", self: "self" });
  expect(agent("top")).toMatchObject({ parentId: null, role: "lead" });
  expect(agent("fork")!.parentId).toBeNull();
  expect(agent("self")!.parentId).toBeNull();
});

test.each([
  ["running", false, "working"],
  ["waiting", false, "working"],
  ["queued", false, "working"],
  ["completed", false, "done"],
  ["failed", false, "failed"],
  ["interrupted", false, "idle"],
  ["idle", false, "idle"],
  ["running", true, "needs-you"],
])("status %s (asking: %s) is %s", (status, waitingForInput, expected) => {
  expect(build([thread("a", { status, waitingForInput, updatedAt: ago(0) })]).agent("a")!.status).toBe(expected);
});

test("tells questions from approvals", () => {
  const { agent } = build([thread("q", { waitingForInput: true }), thread("a", { waitingForInput: true })], {}, { q: { hasQuestion: true } });
  expect(agent("q")!.waitingFor).toBe("question");
  expect(agent("a")!.waitingFor).toBe("approval");
});

test("leaves out old finished agents, but keeps everyone above a visible one", () => {
  const { team } = build([
    thread("old-lead", { status: "completed", updatedAt: ago(90) }),
    worker("busy", "old-lead", { updatedAt: ago(30) }),
    worker("old-worker", "old-lead", { status: "completed", updatedAt: ago(30) }),
    worker("today", "old-lead", { status: "completed", updatedAt: ago(5) }),
    worker("inner", "busy", { status: "completed", readOnly: true, updatedAt: ago(1) }),
    thread("forgotten", { status: "failed", updatedAt: ago(25) }),
  ]);
  expect(team.agents.map((agent) => agent.id)).toEqual(["old-lead", "busy", "today"]);
});

test("a shared folder is never attributed to one agent, even when the other one is hidden", () => {
  const { team, agent } = build([thread("a", { updatedAt: ago(0) }), thread("b", { status: "completed", updatedAt: ago(99) }), thread("c", { updatedAt: ago(0) })], {}, { a: { worktreePath: "c:/Work/shop/" }, b: { worktreePath: null } });
  expect(agent("a")!.changes).toBe("shared");
  expect(agent("c")!.changes).toBe("own");
  expect([...team.usage.own]).toEqual([["c", "/work/c"]]);
});

test("agents in one repository share its changes, and only Claude agents get tokens from Claude's logs", () => {
  const { team, agent } = build([thread("a", { updatedAt: ago(0) }), thread("b", { updatedAt: ago(0) }), thread("c", { providerInstanceId: "codex_claude_proxy", updatedAt: ago(0) })], {}, { b: { worktreePath: "/work/a/sub" } });
  expect(agent("a")!.changes).toBe("shared");
  expect(agent("b")!.changes).toBe("shared");
  expect(agent("c")!.changes).toBe("own");
  expect([...team.usage.own.keys()]).toEqual(["a", "b"]);
});
