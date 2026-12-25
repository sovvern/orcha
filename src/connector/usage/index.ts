import { type FileHandle, open, readdir, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { TokenUsage } from "../../shared/contract";

export interface UsageRequest {
  /** Agent id -> its folder, only for agents that have the folder to themselves. */
  readonly own: ReadonlyMap<string, string>;
  /** Every folder T3 agents work in (including shared ones), for today's total. */
  readonly folders: readonly string[];
}

export interface UsageResult {
  /** Agents with no logs are absent, never zero. */
  readonly tokens: ReadonlyMap<string, TokenUsage>;
  /** null when there are no logs for any folder. Zero is right when logs exist but nothing ran today. */
  readonly today: TokenUsage | null;
  /** Something could not be read, so the totals may be too low. */
  readonly partial: boolean;
}

/** What one model answer used. The log repeats it while it streams, so each field keeps its largest value. */
interface Answer {
  input: number;
  cacheWrite: number;
  output: number;
  cacheRead: number;
  /** When it was first seen, in ms. Infinity when the log gives no usable time. */
  at: number;
}
type Answers = Map<string, Answer>;

interface LogFile {
  /** Everything before this byte has been counted. Always the start of a line, unless `skipping`. */
  offset: number;
  /** The last bytes before `offset`. If they change, this is a different file. */
  mark: Buffer;
  /** Inside a line that is too long to keep. */
  skipping: boolean;
  size: number;
  modified: number;
  /** Folder of the first record that has one. */
  cwd: string | null;
  /** A usage record could not be understood. */
  damaged: boolean;
  answers: Answers;
}

const CHUNK = 1024 * 1024;
const MAX_LINE = 32 * CHUNK;
const MARK = 64;
const NEWLINE = 10;
/** Claude Code cuts longer folder names here and adds a hash. */
const MAX_NAME = 200;
const WINDOWS = process.platform === "win32";

const newFile = (): LogFile => ({
  offset: 0, mark: Buffer.alloc(0), skipping: false, size: -1, modified: -1, cwd: null, damaged: false, answers: new Map(),
});
const isMissing = (error: unknown) => ["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "");
const count = (value: unknown) => (typeof value === "number" && value > 0 && Number.isFinite(value) ? value : 0);

function samePath(folder: string): string {
  const path = folder.normalize("NFC");
  return WINDOWS ? path.replace(/\//g, "\\").replace(/(?<=[^:])\\+$/, "").toLowerCase() : path.replace(/(?<=.)\/+$/, "");
}

/** Whether a folder of logs may belong to `path`. Different paths can share a name, so `cwd` decides. */
function mayHoldLogsOf(name: string, path: string): boolean {
  const encoded = path.replace(/[^a-zA-Z0-9]/g, "-");
  const found = WINDOWS ? name.toLowerCase() : name;
  return encoded.length > MAX_NAME ? found.startsWith(`${encoded.slice(0, MAX_NAME)}-`) : found === encoded;
}

function addAnswer(answers: Answers, id: string, next: Answer): void {
  const known = answers.get(id);
  if (!known) {
    answers.set(id, { ...next });
    return;
  }
  known.input = Math.max(known.input, next.input);
  known.cacheWrite = Math.max(known.cacheWrite, next.cacheWrite);
  known.output = Math.max(known.output, next.output);
  known.cacheRead = Math.max(known.cacheRead, next.cacheRead);
  known.at = Math.min(known.at, next.at);
}

function total(answers: Answers, from = -Infinity, until = Infinity): TokenUsage {
  let fresh = 0;
  let cacheRead = 0;
  for (const a of answers.values()) {
    if (a.at < from || a.at > until) continue;
    fresh += a.input + a.cacheWrite + a.output;
    cacheRead += a.cacheRead;
  }
  return { fresh, cacheRead };
}

/** Calls `visit` for each line that contains `text`. Searching bytes is far cheaper than parsing every line. */
function eachLineWith(lines: Buffer, text: string, visit: (line: string) => boolean | void): void {
  let from = 0;
  for (;;) {
    const hit = lines.indexOf(text, from);
    if (hit < 0) return;
    const start = lines.lastIndexOf(NEWLINE, hit) + 1;
    const end = lines.indexOf(NEWLINE, hit);
    if (visit(lines.toString("utf8", start, end)) === false) return;
    from = end + 1;
  }
}

/** `lines` holds only complete lines. */
function countLines(file: LogFile, lines: Buffer): void {
  if (file.cwd === null) {
    eachLineWith(lines, '"cwd"', (line) => {
      try {
        const cwd = JSON.parse(line)?.cwd;
        if (typeof cwd === "string" && cwd) file.cwd = cwd;
      } catch {
        // The next record has it too.
      }
      return file.cwd === null;
    });
  }
  // Quotes inside message text are escaped, so this only finds real fields.
  eachLineWith(lines, '"usage"', (line) => {
    if (!line.includes('"assistant"')) return;
    try {
      const record = JSON.parse(line);
      const message = record?.message;
      const usage = message?.usage;
      if (record?.type !== "assistant" || !usage || typeof message.id !== "string" || message.model === "<synthetic>") return;
      const at = Date.parse(record.timestamp);
      addAnswer(file.answers, message.id, {
        input: count(usage.input_tokens),
        cacheWrite: count(usage.cache_creation_input_tokens),
        output: count(usage.output_tokens),
        cacheRead: count(usage.cache_read_input_tokens),
        at: Number.isNaN(at) ? Infinity : at,
      });
    } catch {
      file.damaged = true;
    }
  });
}

async function readFully(handle: FileHandle, buffer: Buffer, length: number, position: number): Promise<Buffer> {
  let filled = 0;
  while (filled < length) {
    const { bytesRead } = await handle.read(buffer, filled, length - filled, position + filled);
    if (bytesRead === 0) break;
    filled += bytesRead;
  }
  return buffer.subarray(0, filled);
}

/** Counts what was added since the last call. Returns the same file, or a new one if it was replaced. */
async function readNew(path: string, known: LogFile, chunk: Buffer): Promise<LogFile> {
  const seen = await stat(path);
  if (seen.size === known.size && seen.mtimeMs === known.modified) return known;

  const handle = await open(path, "r");
  try {
    let file = known;
    const before = await readFully(handle, chunk, file.mark.length, file.offset - file.mark.length);
    if (seen.size < file.offset || !before.equals(file.mark)) file = newFile();

    // Stop at the size seen above, so a file that keeps growing cannot hold this up.
    let position = file.offset;
    let pending: Buffer[] = [];
    let pendingSize = 0;
    while (position < seen.size) {
      const data = await readFully(handle, chunk, Math.min(CHUNK, seen.size - position), position);
      if (data.length === 0) break;
      const end = data.lastIndexOf(NEWLINE) + 1;
      if (end > 0) {
        const start = file.skipping ? data.indexOf(NEWLINE) + 1 : 0;
        file.skipping = false;
        const lines = data.subarray(start, end);
        countLines(file, pendingSize ? Buffer.concat([...pending, lines]) : lines);
        file.offset = position + end;
        file.mark = Buffer.from(data.subarray(Math.max(0, end - MARK), end));
        pending = [];
        pendingSize = 0;
      }
      position += data.length;
      if (!file.skipping) {
        pending.push(Buffer.from(data.subarray(end)));
        pendingSize += data.length - end;
      }
      if (file.skipping || pendingSize > MAX_LINE) {
        file.skipping = true;
        file.damaged = true;
        file.offset = position;
        file.mark = Buffer.from(data.subarray(-MARK));
        pending = [];
        pendingSize = 0;
      }
    }
    // An unfinished last line stays uncounted: `offset` still points at its start.
    file.size = seen.size;
    file.modified = seen.mtimeMs;
    return file;
  } finally {
    await handle.close();
  }
}

export function createUsageReader(
  logsFolder = join(process.env["CLAUDE_CONFIG_DIR"] || join(homedir(), ".claude"), "projects"),
): { read(request: UsageRequest, now?: Date): Promise<UsageResult> } {
  /** Folder name -> path inside it -> what was counted. */
  const known = new Map<string, Map<string, LogFile>>();
  const chunk = Buffer.allocUnsafeSlow(CHUNK);
  let queue: Promise<unknown> = Promise.resolve();

  async function readAll(request: UsageRequest, now: Date): Promise<UsageResult> {
    let partial = false;
    const failed = (error: unknown) => {
      if (!isMissing(error)) partial = true;
    };

    async function listLogs(folder: string, inside = ""): Promise<string[]> {
      const found: string[] = [];
      try {
        for (const entry of await readdir(join(folder, inside), { withFileTypes: true })) {
          const path = join(inside, entry.name);
          if (entry.isDirectory()) found.push(...(await listLogs(folder, path)));
          else if (entry.isFile() && entry.name.endsWith(".jsonl")) found.push(path);
        }
      } catch (error) {
        failed(error);
      }
      return found;
    }

    async function readFolder(name: string): Promise<Map<string, LogFile>> {
      const before = known.get(name);
      const files = new Map<string, LogFile>();
      for (const path of await listLogs(join(logsFolder, name))) {
        const file = before?.get(path) ?? newFile();
        try {
          files.set(path, await readNew(join(logsFolder, name, path), file, chunk));
        } catch (error) {
          failed(error);
          // What was counted before still stands. It is tried again next time.
          if (!isMissing(error)) files.set(path, file);
        }
      }
      known.set(name, files);
      return files;
    }

    const names = await readdir(logsFolder).catch((error: unknown) => {
      failed(error);
      return [];
    });

    // Logs may use the real path of a folder that T3 reaches through a link.
    const paths = new Map<string, Set<string>>();
    for (const folder of new Set([...request.own.values(), ...request.folders])) {
      const real = await realpath(folder).catch(() => folder);
      paths.set(folder, new Set([samePath(folder), samePath(real)]));
    }
    const wanted = new Set([...paths.values()].flatMap((set) => [...set]));

    /** Path -> its logs. */
    const logs = new Map<string, LogFile[]>();
    for (const name of names) {
      if (![...wanted].some((path) => mayHoldLogsOf(name, path))) continue;
      const files = await readFolder(name);
      for (const [path, file] of files) {
        // A subagent may start in another folder. Its session, `<session>.jsonl`, decides where it belongs.
        const session = files.get(`${path.split(/[\\/]/)[0]}.jsonl`);
        const cwd = session?.cwd ?? file.cwd;
        if (cwd === null) {
          if (file.answers.size > 0) partial = true;
          continue;
        }
        const owner = samePath(cwd);
        if (!wanted.has(owner)) continue;
        if (file.damaged) partial = true;
        const owned = logs.get(owner);
        if (owned) owned.push(file);
        else logs.set(owner, [file]);
      }
    }

    /** Resuming a session can copy answers into another file, so join by id before adding up. */
    const merged = (folders: Iterable<string>): Answers | null => {
      const files = new Set([...folders].flatMap((f) => [...paths.get(f)!]).flatMap((path) => logs.get(path) ?? []));
      if (files.size === 0) return null;
      const all: Answers = new Map();
      for (const file of files) for (const [id, answer] of file.answers) addAnswer(all, id, answer);
      return all;
    };

    const tokens = new Map<string, TokenUsage>();
    for (const [agent, folder] of request.own) {
      const answers = merged([folder]);
      if (answers) tokens.set(agent, total(answers));
    }
    const everyone = merged(request.folders);
    const midnight = (days: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days).getTime();
    return { tokens, today: everyone && total(everyone, midnight(0), midnight(1) - 1), partial };
  }

  return {
    read(request, now = new Date()) {
      // One at a time: two calls must not count the same bytes.
      const result = queue.then(() => readAll(request, now));
      queue = result.catch(() => undefined);
      return result;
    },
  };
}
