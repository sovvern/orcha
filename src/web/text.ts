/** Agent text is untrusted. This only finds code in it, and the result is always shown as plain text. */
export type Block = { readonly kind: "code"; readonly text: string } | { readonly kind: "text"; readonly parts: readonly { readonly code: boolean; readonly text: string }[] };

function inline(text: string): Block {
  const parts: { code: boolean; text: string }[] = [];
  let end = 0;
  for (const match of text.matchAll(/(?<!`)`([^`\n]+)`(?!`)/g)) {
    if (match.index > end) parts.push({ code: false, text: text.slice(end, match.index) });
    parts.push({ code: true, text: match[1]! });
    end = match.index + match[0].length;
  }
  if (end < text.length) parts.push({ code: false, text: text.slice(end) });
  return { kind: "text", parts };
}

/** An unclosed fence runs to the end, so a message that is cut short still reads as code. */
export function parseText(text: string): readonly Block[] {
  const blocks: Block[] = [];
  let lines: string[] = [];
  let fence = 0;
  const flush = () => {
    const body = lines.join("\n");
    if (fence > 0) blocks.push({ kind: "code", text: body });
    else if (body.trim()) blocks.push(inline(body.replace(/^\n+/, "").trimEnd()));
    lines = [];
  };
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const mark = /^ {0,3}(`{3,})([^`]*)$/.exec(line);
    if (mark && fence === 0) {
      flush();
      fence = mark[1]!.length;
    } else if (mark && mark[1]!.length >= fence && mark[2]!.trim() === "") {
      flush();
      fence = 0;
    } else lines.push(line);
  }
  if (fence === 0 || lines.length > 0) flush();
  return blocks;
}

const LONG = { characters: 1_800, lines: 30 };
const SHORT = { characters: 1_200, lines: 18 };

/** The start of a very long message, or null when it is short enough to show whole. */
export function shortened(text: string): string | null {
  const lines = text.split("\n");
  if (text.length <= LONG.characters && lines.length <= LONG.lines) return null;
  const start = lines.slice(0, SHORT.lines).join("\n");
  if (start.length <= SHORT.characters) return start.trimEnd();
  const cut = start.slice(0, SHORT.characters);
  return cut.slice(0, Math.max(cut.lastIndexOf("\n"), cut.lastIndexOf(" "), SHORT.characters / 2)).trimEnd();
}
