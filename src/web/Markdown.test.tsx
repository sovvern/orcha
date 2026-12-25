import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Markdown } from "./Markdown";

const html = (text: string) => renderToStaticMarkup(<Markdown text={text} />);

describe("agent text", () => {
  it("formats what agents usually write", () => {
    expect(html("**Bold** and *soft* with `code`")).toBe('<p dir="auto"><strong>Bold</strong> and <em>soft</em> with <code>code</code></p>');
    expect(html("## Title\n\n- one\n- two")).toMatch(/<h2>Title<\/h2>[\s\S]*<ul>[\s\S]*one[\s\S]*two/);
    expect(html("| a | b |\n| - | - |\n| 1 | 2 |")).toContain('<div class="table"><table>');
    expect(html("```ts\nconst a = 1;\n```")).toContain("const a = 1;");
    expect(html("- [x] done")).toContain("checkbox");
  });
  it("shows HTML as text and never uses it", () => {
    const shown = html('<img src=x onerror=alert(1)>\n\nHi <b onclick="x()">there</b> <script>alert(1)</script>');
    expect(shown).not.toMatch(/<(img|b|script)/);
    expect(shown).toContain("&lt;img src=x");
  });
  it("links only to web pages, and loads no pictures", () => {
    expect(html("[a](https://example.com/x)")).toContain('href="https://example.com/x"');
    for (const address of ["javascript:alert(1)", "file:///c:/x", "http://127.0.0.1:3773/", "/etc/passwd", "vscode://x"]) expect(html(`[a](${address})`), address).not.toContain("href");
    expect(html("![chart](https://evil.example/pixel.png)")).not.toMatch(/<img|evil/);
  });
  it("stays fast on hostile text", () => {
    const start = performance.now();
    for (const text of ["`".repeat(20_000), "*a ".repeat(10_000), "[".repeat(5_000), "> ".repeat(500) + "x"]) html(text);
    expect(performance.now() - start).toBeLessThan(5_000);
  });
});
