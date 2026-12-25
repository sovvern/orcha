import type { DiffLine } from "../shared/contract";

export interface NumberedLine extends DiffLine {
  /** In the new file, or in the old file for a removed line. null when no hunk header says where we are. */
  readonly number: number | null;
}

export function numbered(lines: readonly DiffLine[]): readonly NumberedLine[] {
  let at: { before: number; after: number } | null = null;
  return lines.map((line): NumberedLine => {
    if (line.kind === "hunk") {
      const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line.text);
      at = header ? { before: Number(header[1]), after: Number(header[2]) } : null;
      return { ...line, number: null };
    }
    if (!at) return { ...line, number: null };
    const number = line.kind === "removed" ? at.before : at.after;
    if (line.kind !== "added") at.before += 1;
    if (line.kind !== "removed") at.after += 1;
    return { ...line, number };
  });
}

export function splitPath(path: string): { readonly folder: string; readonly name: string } {
  const slash = path.lastIndexOf("/");
  return { folder: path.slice(0, Math.max(0, slash)), name: path.slice(slash + 1) };
}

/** Links come from outside, so anything but a web address stays plain text. */
export function webLink(url: string): string | null {
  try {
    return /^https?:$/.test(new URL(url).protocol) ? url : null;
  } catch {
    return null;
  }
}
