import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { lstat, open, readlink, realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Change, ChangedFile, DiffLine, FileDiff } from "../../shared/contract";

export interface Workspace {
  readonly folder: string;
  /** Branch of the agent's parent, when known. */
  readonly parentBranch: string | null;
}

const TIMEOUT = 10_000;
const LIST_BYTES = 16 * 1024 * 1024;
const DIFF_BYTES = 2 * 1024 * 1024;
const MAX_COMMITS = 100;
const MAX_FILES = 2_000;
const MAX_LINES = 2_000;
const MAX_LINE_LENGTH = 2_000;
/** Limits for counting the lines of files git does not know yet. */
const COUNT_FILE_BYTES = 1024 * 1024;
const COUNT_TOTAL_BYTES = 20 * 1024 * 1024;

const DIFF_FLAGS = [
  "--no-ext-diff", "--no-textconv", "--no-color", "--no-relative", "--ignore-submodules=all", "-M", "-O/dev/null",
  "--src-prefix=a/", "--dst-prefix=b/",
];
const GONE = "This change no longer exists.";

interface Output {
  readonly code: number;
  readonly out: Buffer;
  readonly error: string;
  readonly truncated: boolean;
}
type Git = (args: readonly string[], limit?: number) => Promise<Output>;

/** Repository settings that would run a program are switched off, and nothing may use the network. */
function environment(settings: readonly (readonly [string, string])[]): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env)) if (!/^GIT_/i.test(name)) env[name] = value;
  env["LC_ALL"] = "C";
  env["GIT_OPTIONAL_LOCKS"] = "0";
  env["GIT_TERMINAL_PROMPT"] = "0";
  env["GIT_LITERAL_PATHSPECS"] = "1";
  env["GIT_NO_LAZY_FETCH"] = "1";
  env["GIT_ALLOW_PROTOCOL"] = "none";
  env["GIT_CONFIG_COUNT"] = String(settings.length);
  settings.forEach(([key, value], i) => {
    env[`GIT_CONFIG_KEY_${i}`] = key;
    env[`GIT_CONFIG_VALUE_${i}`] = value;
  });
  return env;
}

function gitIn(folder: string, settings: readonly (readonly [string, string])[] = []): Git {
  const env = environment(settings);
  const always = [
    "--no-pager", "-C", folder, "-c", "core.fsmonitor=false",
    // Without these, comparing files can rewrite the index and run the repository's hook for that.
    "-c", "diff.autoRefreshIndex=false", "-c", "core.hooksPath=/dev/null",
    "-c", "core.quotepath=off", "-c", "log.showSignature=false",
    "-c", "log.showRoot=true", "-c", "i18n.logOutputEncoding=UTF-8", "-c", "diff.suppressBlankEmpty=false",
  ];
  return (args, limit = LIST_BYTES) =>
    new Promise((done, fail) => {
      const child = execFile(
        "git",
        [...always, ...args],
        // Windows looks for git.exe in the working directory first, so never start in the repository.
        { cwd: dirname(process.execPath), env, encoding: "buffer", maxBuffer: limit, timeout: TIMEOUT, windowsHide: true },
        (error, out, stderr) => {
          const truncated = error?.code === ("ERR_CHILD_PROCESS_STDIO_MAXBUFFER" as unknown);
          if (error && !truncated && typeof error.code !== "number") {
            fail(new Error(error.killed ? "Git took too long to answer." : "Git could not be started. Check that it is installed."));
            return;
          }
          done({ code: truncated || !error ? 0 : Number(error.code), out, error: stderr.toString("utf8"), truncated });
        },
      );
      child.stdin?.on("error", () => undefined);
      child.stdin?.end();
    });
}

async function must(result: Promise<Output>): Promise<Output> {
  const output = await result;
  if (output.code !== 0) throw new Error("Git could not read the changes in this folder.");
  return output;
}
/** One line of output, or null when git says no. */
async function ask(git: Git, ...args: string[]): Promise<string | null> {
  const { code, out } = await git(args);
  return code === 0 ? out.toString("utf8").replace(/\r?\n$/, "") || null : null;
}

/** The repository's own folder and a git that is safe to use there. null when there is no repository. */
async function openRepository(folder: string): Promise<{ root: string; git: Git } | null> {
  const start = resolve(folder);
  if (!(await stat(start).catch(() => null))?.isDirectory()) return null;
  const top = await gitIn(start)(["rev-parse", "--show-toplevel"]);
  if (top.code !== 0) {
    if (/not a git repository|must be run in a work tree/.test(top.error)) return null;
    throw new Error("Git could not read this folder.");
  }
  const root = top.out.toString("utf8").replace(/\r?\n$/, "");

  // Comparing files can run filter programs from the settings. An empty command turns each one off.
  const { out } = await gitIn(root)(["config", "-z", "--get-regexp", "^filter\\..*\\.(clean|smudge|process|required)$"]);
  const filters = new Set(out.toString("utf8").split("\0").filter(Boolean).map((entry) => {
    const key = entry.split("\n")[0]!;
    return key.slice(0, key.lastIndexOf("."));
  }));
  const off = [...filters].flatMap((filter) => [
    [`${filter}.clean`, ""], [`${filter}.smudge`, ""], [`${filter}.process`, ""], [`${filter}.required`, "false"],
  ] as const);
  return { root, git: gitIn(root, off) };
}

const commitAt = async (git: Git, ref: string) => (await ask(git, "show-ref", "--verify", "--", ref))?.split(" ")[0] ?? null;

/** The branch to compare with. null when there is none, or when it is the current branch. */
async function findParent(git: Git, parentBranch: string | null): Promise<string | null> {
  const [current, remote] = await Promise.all([
    ask(git, "symbolic-ref", "--quiet", "HEAD"),
    ask(git, "symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"),
  ]);
  const candidates = [parentBranch && `refs/heads/${parentBranch}`, remote, "refs/heads/main", "refs/heads/master"];
  for (const ref of candidates) {
    const commit = ref && (await commitAt(git, ref));
    if (commit) return ref.replace("refs/remotes/origin/", "refs/heads/") === current ? null : commit;
  }
  return null;
}

/** A commit whose history holds everything that is not this agent's work. */
async function findBase(git: Git, head: string, parentBranch: string | null): Promise<string | null> {
  const parent = await findParent(git, parentBranch);
  if (!parent) return null;
  if ((await git(["merge-base", "--is-ancestor", head, parent])).code !== 0) return parent;
  // Already merged. Go back to just before the merge that brought the work in. After a
  // fast-forward there is no such merge, and this finds a commit that already contains `head`.
  const { out } = await must(git(["rev-list", "--first-parent", "--ancestry-path", "--reverse", `${head}..${parent}`]));
  const merge = out.toString("utf8").split("\n")[0];
  return merge ? ask(git, "rev-parse", "--verify", "--quiet", `${merge}^1`) : null;
}

interface FoundFile extends ChangedFile {
  /** Its path before a rename. */
  readonly from: string | null;
}
interface FoundChange extends Omit<Change, "files"> {
  readonly files: readonly FoundFile[];
}

/** Reads one `--numstat -z` entry at `at`. */
function readFile(tokens: readonly string[], at: number): { file: FoundFile; next: number } | null {
  const match = /^\n?(\d+|-)\t(\d+|-)\t([^]*)$/.exec(tokens[at] ?? "");
  if (!match) return null;
  const counts = { additions: Number(match[1]) || 0, deletions: Number(match[2]) || 0 };
  if (match[3]) return { file: { path: match[3], from: null, ...counts }, next: at + 1 };
  const [from, path] = [tokens[at + 1], tokens[at + 2]];
  return from && path ? { file: { path, from, ...counts }, next: at + 3 } : null;
}

/** The last piece is empty, or was cut off by the output limit. */
const split = (output: Output) => output.out.toString("utf8").split("\0").slice(0, -1);

/** `base..head` in one go. Leaving out all of `base` also leaves out what was merged in from the parent. */
async function readCommits(git: Git, head: string, base: string): Promise<FoundChange[]> {
  const tokens = split(await must(git([
    "log", "-z", "--no-merges", `--max-count=${MAX_COMMITS}`, "--no-notes", "--format=%H%x00%cI%x00%s%x00", "--numstat", ...DIFF_FLAGS,
    head, `^${base}`, "--",
  ])));
  const commits: (FoundChange & { files: FoundFile[] })[] = [];
  for (let i = 0; i < tokens.length; ) {
    const entry = readFile(tokens, i);
    if (entry) {
      const files = commits.at(-1)?.files;
      if (files && files.length < MAX_FILES) files.push(entry.file);
      i = entry.next;
    } else if (/^\n?[0-9a-f]{40,64}$/.test(tokens[i]!) && i + 2 < tokens.length) {
      commits.push({ id: tokens[i]!.trim(), kind: "commit", title: tokens[i + 2]! || "Untitled", at: tokens[i + 1]!, files: [] });
      i += 3;
    } else {
      i += 1;
    }
  }
  return commits;
}

interface Contents {
  readonly data: Buffer;
  readonly truncated: boolean;
}

/** Reads the start of a file git listed as untracked, without following links. null when it cannot be read. */
async function readUntracked(root: string, path: string, limit: number): Promise<Contents | null> {
  try {
    const full = join(root, path);
    const inside = relative(await realpath(root), await realpath(dirname(full)));
    if (inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside)) return null;
    const info = await lstat(full);
    // Git stores a link as the path it points to.
    if (info.isSymbolicLink()) return { data: Buffer.from(await readlink(full)), truncated: false };
    if (!info.isFile()) return null;
    const handle = await open(full, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      const buffer = Buffer.alloc(Math.min(info.size, limit));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      return { data: buffer.subarray(0, bytesRead), truncated: info.size > limit };
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

/** The same test git uses. */
const isBinary = (data: Buffer) => data.subarray(0, 8_000).includes(0);

function countLines(data: Buffer): number {
  if (data.length === 0 || isBinary(data)) return 0;
  let lines = data.at(-1) === 10 ? 0 : 1;
  for (let at = data.indexOf(10); at >= 0; at = data.indexOf(10, at + 1)) lines += 1;
  return lines;
}

async function listUntracked(git: Git): Promise<string[]> {
  // A name ending in "/" is another repository inside this one.
  return split(await must(git(["ls-files", "--others", "--exclude-standard", "-z"]))).filter((path) => !path.endsWith("/"));
}

async function readUncommitted(git: Git, root: string, tree: string): Promise<FoundChange | null> {
  const [tracked, untracked] = await Promise.all([
    must(git(["diff", "-z", "--numstat", ...DIFF_FLAGS, tree, "--"])).then(split),
    listUntracked(git),
  ]);
  // A file can be listed twice: during a conflict, or removed from git but still in the folder.
  const files = new Map<string, FoundFile>();
  const add = (file: FoundFile) => {
    const known = files.get(file.path);
    if (!known && files.size >= MAX_FILES) return;
    files.set(file.path, {
      path: file.path,
      from: known?.from ?? file.from,
      additions: file.additions + (known?.additions ?? 0),
      deletions: file.deletions + (known?.deletions ?? 0),
    });
  };
  for (let i = 0; i < tracked.length; ) {
    const entry = readFile(tracked, i);
    if (entry) add(entry.file);
    i = entry?.next ?? i + 1;
  }
  let left = COUNT_TOTAL_BYTES;
  for (const path of untracked.slice(0, MAX_FILES)) {
    const contents = left > 0 ? await readUntracked(root, path, Math.min(left, COUNT_FILE_BYTES)) : null;
    left -= contents?.data.length ?? 0;
    add({ path, from: null, additions: contents ? countLines(contents.data) : 0, deletions: 0 });
  }
  if (files.size === 0) return null;
  return { id: "uncommitted", kind: "uncommitted", title: "Not committed yet", at: null, files: [...files.values()] };
}

/** What uncommitted work is compared with: the last commit, or nothing in a new repository. */
async function currentTree(git: Git): Promise<{ head: string | null; tree: string }> {
  const head = await ask(git, "rev-parse", "--verify", "--quiet", "HEAD^{commit}");
  const tree = head ?? (await ask(git, "hash-object", "-t", "tree", "--stdin"));
  if (!tree) throw new Error("Git could not read the changes in this folder.");
  return { head, tree };
}

async function findChanges(git: Git, root: string, parentBranch: string | null): Promise<FoundChange[]> {
  const { head, tree } = await currentTree(git);
  const [uncommitted, commits] = await Promise.all([
    readUncommitted(git, root, tree),
    head ? findBase(git, head, parentBranch).then((base) => (base ? readCommits(git, head, base) : [])) : [],
  ]);
  return uncommitted ? [uncommitted, ...commits] : commits;
}

/** Collects lines up to the limits. */
function lineList() {
  const lines: DiffLine[] = [];
  let truncated = false;
  return {
    add(kind: DiffLine["kind"], text: string) {
      if (lines.length >= MAX_LINES) {
        truncated = true;
        return;
      }
      if (text.length > MAX_LINE_LENGTH) truncated = true;
      // Do not leave half of a two-part character at the cut.
      lines.push({ kind, text: text.length > MAX_LINE_LENGTH ? text.slice(0, MAX_LINE_LENGTH).replace(/[\uD800-\uDBFF]$/, "") : text });
    },
    cut() {
      truncated = true;
    },
    result: (path: string): FileDiff => ({ path, lines, truncated }),
  };
}

const KINDS: Record<string, DiffLine["kind"]> = { " ": "context", "+": "added", "-": "removed" };

function parseDiff(patch: string, file: FoundFile, into: ReturnType<typeof lineList>): void {
  // Asking for "a" also gives "a/b" when a file became a folder. Keep only the file itself.
  const sections = patch.split(/(?<=^|\n)(?=diff --git )/).filter((section) => section.startsWith("diff --git "));
  const title = `diff --git a/${file.from ?? file.path} b/${file.path}\n`;
  const matching = sections.filter((section) => section.startsWith(title));
  // Git quotes unusual names in the title, so those do not match.
  for (const section of matching.length ? matching : sections.slice(0, 1)) {
    let inHunk = false;
    const lines = section.split("\n");
    if (lines.at(-1) === "") lines.pop();
    for (const line of lines) {
      if (line.startsWith("@@ ")) {
        inHunk = true;
        into.add("hunk", line);
      } else if (!inHunk) {
        if (line.startsWith("Binary files ")) into.add("context", "Binary file");
      } else {
        const kind = KINDS[line[0] ?? ""];
        if (kind) into.add(kind, line.slice(1));
      }
    }
  }
}

export function createGitReader(): {
  changes(workspace: Workspace): Promise<readonly Change[]>;
  diff(workspace: Workspace, changeId: string, path: string): Promise<FileDiff>;
} {
  return {
    async changes({ folder, parentBranch }) {
      const repository = await openRepository(folder);
      if (!repository) return [];
      const found = await findChanges(repository.git, repository.root, parentBranch);
      return found.map((change) => ({ ...change, files: change.files.map(({ from: _, ...file }) => file) }));
    },

    async diff({ folder, parentBranch }, changeId, path) {
      const repository = await openRepository(folder);
      if (!repository) throw new Error(GONE);
      const { git, root } = repository;
      const change = (await findChanges(git, root, parentBranch)).find((c) => c.id === changeId);
      const file = change?.files.find((f) => f.path === path);
      if (!change || !file) throw new Error(GONE);

      // Only ids and paths that git itself gave are used from here on.
      const paths = ["--", ...(file.from ? [file.from] : []), file.path];
      const flags = ["-p", "--unified=3", "--inter-hunk-context=0", ...DIFF_FLAGS];
      const patch = await must(change.kind === "commit"
        ? git(["diff-tree", "--root", "--no-commit-id", ...flags, change.id, ...paths], DIFF_BYTES)
        : git(["diff", ...flags, (await currentTree(git)).tree, ...paths], DIFF_BYTES));
      const lines = lineList();
      parseDiff(patch.out.toString("utf8"), file, lines);
      if (patch.truncated) lines.cut();

      if (change.kind === "uncommitted" && (await listUntracked(git)).includes(file.path)) {
        const contents = await readUntracked(root, file.path, DIFF_BYTES);
        if (!contents) throw new Error("This file could not be read.");
        if (isBinary(contents.data)) lines.add("context", "Binary file");
        else {
          const text = contents.data.toString("utf8").split("\n");
          if (text.at(-1) === "") text.pop();
          for (const line of text) lines.add("added", line);
          if (contents.truncated) lines.cut();
        }
      }
      return lines.result(file.path);
    },
  };
}
