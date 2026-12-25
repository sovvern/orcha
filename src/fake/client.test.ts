import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Agent, ConnectionState, OrchaClient } from "../shared/contract";
import { APPROVALS, createFakeClient } from "./client";
import type { Scenario } from "./teams";

function open(scenario: Scenario) {
  const client = createFakeClient(scenario);
  let state!: ConnectionState;
  const stop = client.subscribe((next) => (state = next));
  stops.push(stop);
  const agent = (id: string): Agent => (state.kind === "connected" ? state.snapshot.agents.find((a) => a.id === id)! : expect.fail("not connected"));
  return { client, state: () => state, agent };
}
let stops: (() => void)[] = [];
beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  stops.forEach((stop) => stop());
  stops = [];
  vi.useRealTimers();
});
/** Lets the demo's waiting times pass while a request is running. */
async function done<T>(request: Promise<T>): Promise<T> {
  request.catch(() => {});
  await vi.advanceTimersByTimeAsync(500);
  return request;
}
async function approve(what: string) {
  const channel = new BroadcastChannel(APPROVALS);
  channel.postMessage(what);
  // The message travels outside the fake clock.
  vi.useRealTimers();
  await new Promise((resolve) => setTimeout(resolve, 1_650));
  channel.close();
}

const answerAll = async (client: OrchaClient, id: string) => {
  const [question] = await done(client.questions(id));
  await done(client.answer(id, question!.id, Object.fromEntries(question!.parts.map((p) => [p.id, ["x"]]))));
};

describe("answering", () => {
  it("offers every kind of part, and lets the agent carry on afterwards", async () => {
    const { client, agent } = open("waiting");
    const [question] = await done(client.questions("refunds"));
    expect(question!.parts.map((p) => [p.options.length > 0, p.multiple])).toEqual([[true, false], [true, true], [false, false]]);
    await expect(done(client.answer("refunds", question!.id, { approve: ["Managers only"] }))).rejects.toThrow("Every part");
    await answerAll(client, "refunds");
    expect(agent("refunds")).toMatchObject({ status: "working", waitingFor: null });
    expect(await done(client.questions("refunds"))).toEqual([]);
    await expect(done(client.answer("refunds", question!.id, {}))).rejects.toThrow("any more");
  });
  it("keeps waiting until the last of two requests is answered", async () => {
    const { client, agent } = open("waiting");
    await answerAll(client, "address");
    expect(agent("address").waitingFor).toBe("question");
    await answerAll(client, "address");
    expect(agent("address").waitingFor).toBeNull();
  });
  it("refuses in read-only", async () => {
    const { client } = open("read-only");
    await expect(answerAll(client, "storefront")).rejects.toThrow();
  });
  it("can be beaten by an answer given in T3 Code", async () => {
    const { client } = open("large");
    await expect(answerAll(client, "m1")).rejects.toThrow("already answered");
    expect(await done(client.questions("m1"))).toEqual([]);
  });
});

describe("connecting", () => {
  it("waits for approval, then connects with the chosen access", async () => {
    const { client, state } = open("signed-out");
    expect(state()).toEqual({ kind: "signed-out", signIn: null });
    await done(client.signIn("messaging"));
    expect(state()).toMatchObject({ kind: "signed-out", signIn: { access: "messaging", problem: null } });
    await approve("Full access");
    expect(state()).toMatchObject({ kind: "connected", snapshot: { access: "messaging" } });
  });
  it("reports the wrong choice on the approval page", async () => {
    const { client, state } = open("signed-out");
    await done(client.signIn("read-only"));
    await approve("Auto");
    expect(state()).toMatchObject({ signIn: { problem: expect.stringContaining("Read only") } });
  });
  it("fails the first attempt when asked to, and starting again clears the problem", async () => {
    const { client, state } = open("sign-in-problem");
    await done(client.signIn("read-only"));
    await approve("Read only");
    expect(state()).toMatchObject({ signIn: { problem: "The code ran out before it was used." } });
    vi.useFakeTimers();
    await done(client.signIn("read-only"));
    expect(state()).toMatchObject({ signIn: { problem: null } });
    await approve("Read only");
    expect(state()).toMatchObject({ kind: "connected", snapshot: { access: "read-only" } });
  });
  it("returns to the map when switching access is cancelled, and to the first screen otherwise", async () => {
    const team = open("team");
    await done(team.client.signIn("read-only"));
    await done(team.client.cancelSignIn());
    expect(team.state()).toMatchObject({ kind: "connected", snapshot: { access: "messaging" } });
    const first = open("signed-out");
    await done(first.client.signIn("read-only"));
    await done(first.client.cancelSignIn());
    expect(first.state()).toEqual({ kind: "signed-out", signIn: null });
  });
  it("signs out, and in the errors demo only at the second attempt", async () => {
    const team = open("team");
    await done(team.client.signOut());
    expect(team.state()).toEqual({ kind: "signed-out", signIn: null });
    const errors = open("errors");
    await expect(done(errors.client.signOut())).rejects.toThrow();
    expect(errors.state().kind).toBe("connected");
    await done(errors.client.signOut());
    expect(errors.state().kind).toBe("signed-out");
  });
});

describe("demo content", () => {
  it("has a long conversation in order, over several days", async () => {
    const { client } = open("team");
    const messages = await done(client.messages("lead"));
    expect(messages).toHaveLength(300);
    expect(new Set(messages.map((m) => m.id)).size).toBe(300);
    expect(messages.map((m) => m.at)).toEqual(messages.map((m) => m.at).toSorted());
    expect(new Set(messages.map((m) => m.at.slice(0, 10))).size).toBeGreaterThan(3);
  });
  it("adds messages for one agent while it is watched", async () => {
    const { client } = open("team");
    const before = (await done(client.messages("payments"))).length;
    await vi.advanceTimersByTimeAsync(12_000);
    expect((await done(client.messages("payments"))).length).toBeGreaterThan(before);
  });
  it("has a huge file and one that is cut off", async () => {
    const { client } = open("team");
    const commit = (await done(client.changes("webhooks")))[1]!;
    const [huge, cut] = await Promise.all(commit.files.slice(0, 2).map((f) => done(client.diff("webhooks", commit.id, f.path))));
    expect(huge).toMatchObject({ truncated: false, lines: { length: 5_001 } });
    expect(cut!.truncated).toBe(true);
  });
});
