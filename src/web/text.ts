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
