import { describe, expect, it } from "vitest";
import { parseText, shortened } from "./text";

const plain = (text: string) => ({ kind: "text", parts: [{ code: false, text }] });

describe("agent text", () => {
  it("keeps line breaks and hostile HTML as plain text", () => {
    const text = 'One\n\n<img src=x onerror=alert(1)>\n<script>alert(1)</script> [a](javascript:alert(1)) &lt;';
    expect(parseText(text)).toEqual([plain(text)]);
  });
  it("splits fenced code from text", () => {
    expect(parseText("Before\n\n```ts\nconst a = 1;\n\n  b();\n```\nAfter")).toEqual([plain("Before"), { kind: "code", text: "const a = 1;\n\n  b();" }, plain("After")]);
  });
  it("treats an unclosed fence as code to the end", () => {
    expect(parseText("Look:\n```\n<b>x</b>\nmore")).toEqual([plain("Look:"), { kind: "code", text: "<b>x</b>\nmore" }]);
  });
  it("closes a longer fence only with one at least as long", () => {
    expect(parseText("````\n```\ninner\n```\n````")).toEqual([{ kind: "code", text: "```\ninner\n```" }]);
  });
  it("finds inline code, and leaves a lone backtick alone", () => {
    expect(parseText("Use `<b>` here, not ` that")).toEqual([{ kind: "text", parts: [{ code: false, text: "Use " }, { code: true, text: "<b>" }, { code: false, text: " here, not ` that" }] }]);
  });
  it("reads Windows line endings and empty text", () => {
    expect(parseText("a\r\n```\r\nb\r\n```")).toEqual([plain("a"), { kind: "code", text: "b" }]);
    expect(parseText("")).toEqual([]);
  });
  it("stays fast on text made of backticks", () => {
    const start = performance.now();
    parseText("`".repeat(200_000));
    parseText("` ".repeat(100_000));
    expect(performance.now() - start).toBeLessThan(1_000);
  });
});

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
