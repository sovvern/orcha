import { describe, expect, it } from "vitest";
import type { Question, QuestionPart } from "../shared/contract";
import { choose, chooseOwn, collect, missing, type Pick, pickOf, readPicks, summary } from "./answers";

const options = [{ label: "A", description: null }, { label: "B", description: "Second" }];
const single: QuestionPart = { id: "one", text: "Pick one", options, multiple: false };
const multiple: QuestionPart = { id: "many", text: "Pick some", options, multiple: true };
const typed: QuestionPart = { id: "text", text: "Say it", options: [], multiple: false };
const question: Question = { id: "q", parts: [single, multiple, typed] };
const fresh = (part: QuestionPart) => pickOf({}, part);
const own = (typedText: string, chosen: string[] = []): Pick => ({ chosen, own: true, typed: typedText });

describe("choosing", () => {
  it("replaces the choice, or the own answer, when only one is allowed", () => {
    const b = choose(single, choose(single, fresh(single), "A"), "B");
    expect(b.chosen).toEqual(["B"]);
    expect(chooseOwn(single, b)).toMatchObject({ chosen: [], own: true });
    expect(choose(single, own("mine"), "A")).toEqual({ chosen: ["A"], own: false, typed: "mine" });
  });
  it("adds and removes choices next to an own answer when several are allowed", () => {
    const both = choose(multiple, choose(multiple, own("C"), "B"), "A");
    expect(both).toEqual({ chosen: ["B", "A"], own: true, typed: "C" });
    expect(choose(multiple, both, "B").chosen).toEqual(["A"]);
    expect(chooseOwn(multiple, both).own).toBe(false);
  });
});

describe("collecting answers", () => {
  it("names every part that is unfinished", () => {
    const result = collect(question, {});
    expect("missing" in result && Object.keys(result.missing)).toEqual(["one", "many", "text"]);
  });
  it("sends labels in the order they were offered, then the typed text, trimmed", () => {
    expect(collect(question, { one: { chosen: ["B"], own: false, typed: "left over" }, many: own(" C ", ["B", "A"]), text: own(" words ") })).toEqual({
      answers: { one: ["B"], many: ["A", "B", "C"], text: ["words"] },
    });
  });
  it("does not accept an empty own answer, even beside other choices", () => {
    expect(missing(single, own("  "))).toMatch(/Type your own/);
    expect(missing(multiple, own("", ["A"]))).toMatch(/Type your own/);
    expect(missing(typed, own(" "))).toMatch(/Type an answer/);
  });
  it("ignores a choice that is no longer offered", () => expect(missing(single, { chosen: ["Gone"], own: false, typed: "" })).not.toBeNull());
  it("survives part ids that match built-in names", () => expect(pickOf({}, { ...single, id: "constructor" })).toEqual({ chosen: [], own: false, typed: "" }));
  it("sums up what was sent", () => expect(summary({ id: "q", parts: [multiple, typed] }, { many: ["A", "C"], text: ["words"] })).toBe("Pick some\nA, C\n\nSay it\nwords"));
});

describe("stored choices", () => {
  it("reads them back", () => expect(readPicks(JSON.stringify({ one: own("x") }))).toEqual({ one: own("x") }));
  it.each(["", "nonsense", "null", "[1]", '{"one":null}', '{"one":{"chosen":"A"}}'])("ignores damaged data: %s", (json) => expect(readPicks(json)).toEqual({}));
});
