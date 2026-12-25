import { describe, expect, it } from "vitest";
import { shortened } from "./text";

describe("shortening", () => {
  it("leaves normal messages whole", () => expect(shortened("short")).toBeNull());
  it("cuts by lines, and by length without breaking a word", () => {
    expect(shortened("line\n".repeat(100))!.split("\n")).toHaveLength(18);
    const cut = shortened("word ".repeat(1_000))!;
    expect(cut.length).toBeLessThanOrEqual(1_200);
    expect(cut.endsWith("word")).toBe(true);
  });
  it("cuts one enormous word", () => expect(shortened("x".repeat(5_000))).toHaveLength(600));
});
