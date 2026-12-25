import { describe, expect, it } from "vitest";
import { conversation, dayLabel, type Item, type Outgoing, PAGE, rowsOf, unlisted, windowStart } from "./thread";

const NOW = new Date(2026, 11, 25, 15, 0).getTime();
const time = (hour: number, minute = 0, day = 25) => new Date(2026, 11, day, hour, minute).toISOString();
const item = (id: string, at: string, values: Partial<Item> = {}): Item => ({ id, from: "agent", senderName: null, text: id, at, ...values });
const sent = (id: string, text: string, values: Partial<Outgoing> = {}): Outgoing => ({ id, text, at: time(14), known: new Set(), sending: false, ...values });

describe("the visible part", () => {
  const items = Array.from({ length: 200 }, (_, i) => item(`m${i}`, time(12)));
  it("starts with the most recent page", () => expect(windowStart(items, null)).toBe(200 - PAGE));
  it("stays at the same message while new ones arrive", () => expect(windowStart([...items, item("new", time(13))], "m140")).toBe(140));
  it("goes back to the last page when that message is gone", () => expect(windowStart(items, "deleted")).toBe(140));
  it("shows a short conversation whole", () => expect(windowStart(items.slice(0, 5), null)).toBe(0));
});

describe("grouping", () => {
  it("names a sender once until someone else writes, five minutes pass or a day starts", () => {
    const rows = rowsOf([item("a", time(23, 58, 24)), item("b", time(0, 1)), item("c", time(0, 2)), item("d", time(0, 9)), item("e", time(0, 9), { from: "you" })], NOW);
    expect(rows.map((r) => r.named)).toEqual([true, true, false, true, true]);
    expect(rows.map((r) => r.day)).toEqual(["Yesterday", "Today", null, null, null]);
  });
  it("tells two other agents apart", () => {
    const rows = rowsOf([item("a", time(9), { from: "other-agent", senderName: "A" }), item("b", time(9), { from: "other-agent", senderName: "B" })], NOW);
    expect(rows.map((r) => r.named)).toEqual([true, true]);
  });
  it("shows no dates when everything is from today, and does when it is all older", () => {
    expect(rowsOf([item("a", time(9))], NOW)[0]!.day).toBeNull();
    expect(rowsOf([item("a", time(9, 0, 20))], NOW)[0]!.day).toBe("Sunday, December 20");
  });
  it("adds the year to older dates", () => expect(dayLabel(new Date(2025, 0, 3).toISOString(), NOW)).toBe("January 3, 2025"));
});

describe("messages sent from here", () => {
  it("disappear once the conversation contains them, one for each", () => {
    const twice = [sent("1", "ok"), sent("2", "ok")];
    expect(unlisted(twice, [item("a", time(14), { from: "you", text: "ok" })]).map((o) => o.id)).toEqual(["2"]);
  });
  it("do not match older messages or the agent's own words", () => {
    const messages = [item("old", time(9), { from: "you", text: "ok" }), item("agent", time(14), { text: "ok" })];
    expect(unlisted([sent("1", "ok", { known: new Set(["old"]) })], messages)).toHaveLength(1);
  });
  it("come last, and answers go where they belong in time", () => {
    const items = conversation([item("a", time(9)), item("b", time(12))], [item("answer", time(10), { from: "you" })], [sent("1", "later", { sending: true })]);
    expect(items.map((i) => i.id)).toEqual(["a", "answer", "b", "1"]);
    expect(items.at(-1)!.label).toBe("You, sending…");
  });
});
