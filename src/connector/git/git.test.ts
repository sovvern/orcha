import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createGitReader } from "./index";

const WINDOWS = process.platform === "win32";
// Starting git many times is slow on Windows.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });
const reader = createGitReader();
let outer: string;
let repo: string;
let clock = 0;

const git = (...args: string[]) => {
  // Each commit gets its own second, so the order is certain.
  const date = new Date(Date.UTC(2026, 0, 1) + clock++ * 1000).toISOString();
  return execFileSync("git", args, {
    cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
  }).trim();
};
const put = (path: string, text: string | Buffer) => {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), text);
};
const commit = (title: string, files: Record<string, string | Buffer>) => {
  for (const [path, text] of Object.entries(files)) put(path, text);
  git("add", "-A");
  git("commit", "-m", title);
  return git("rev-parse", "HEAD");
};
const changes = (parentBranch: string | null = "main", folder = repo) => reader.changes({ folder, parentBranch });
const diff = (id: string, path: string, parentBranch: string | null = "main") => reader.diff({ folder: repo, parentBranch }, id, path);
const titles = async (parentBranch: string | null = "main") => (await changes(parentBranch)).map((c) => c.title);

beforeEach(() => {
  outer = realpathSync(mkdtempSync(join(tmpdir(), "orcha-git-")));
  repo = join(outer, "repo");
  mkdirSync(repo);
  git("init", "-b", "main");
  for (const [key, value] of [["user.name", "Test"], ["user.email", "test@example.com"], ["commit.gpgsign", "false"], ["core.autocrlf", "false"], ["core.hooksPath", join(outer, "no-hooks")]]) {
    git("config", key!, value!);
  }
});
afterEach(() => rmSync(outer, { recursive: true, force: true, maxRetries: 5 }));

describe("commits", () => {
  beforeEach(() => {
    commit("Start", { "a.txt": "one\ntwo\nthree\n" });
    git("switch", "-c", "worker");
  });

  it("lists the worker's commits, newest first", async () => {
    const first = commit("First", { "a.txt": "one\n2\nthree\n", "b.bin": Buffer.from([1, 0, 2]) });
    const second = commit("Second", { "c.txt": "x\ny" });
    const found = await changes();
    expect(found).toEqual([
      { id: second, kind: "commit", title: "Second", at: expect.any(String), files: [{ path: "c.txt", additions: 2, deletions: 0 }] },
      { id: first, kind: "commit", title: "First", at: expect.any(String), files: [{ path: "a.txt", additions: 1, deletions: 1 }, { path: "b.bin", additions: 0, deletions: 0 }] },
    ]);
    expect(Date.parse(found[0]!.at!)).toBeGreaterThan(Date.parse(found[1]!.at!));
    expect((await diff(first, "a.txt")).lines).toEqual([
      { kind: "hunk", text: "@@ -1,3 +1,3 @@" },
      { kind: "context", text: "one" },
      { kind: "removed", text: "two" },
      { kind: "added", text: "2" },
      { kind: "context", text: "three" },
    ]);
    expect((await diff(second, "c.txt")).lines.map((l) => l.text)).toEqual(["@@ -0,0 +1,2 @@", "x", "y"]);
    expect((await diff(first, "b.bin")).lines).toEqual([{ kind: "context", text: "Binary file" }]);
  });

  it("does not show the parent's commits after merging from it", async () => {
    commit("Mine", { "b.txt": "b\n" });
    git("switch", "main");
    commit("Parent's", { "p.txt": "p\n" });
    git("switch", "worker");
    git("merge", "--no-edit", "main");
    commit("Mine again", { "c.txt": "c\n" });
    expect(await titles()).toEqual(["Mine again", "Mine"]);
  });

  it("still shows the commits after the parent merged them and moved on", async () => {
    commit("Mine", { "b.txt": "b\n" });
    commit("Mine too", { "b.txt": "bb\n" });
    git("switch", "main");
    commit("Parent's", { "p.txt": "p\n" });
    git("merge", "--no-ff", "--no-edit", "worker");
    git("switch", "-c", "other");
    commit("Other's", { "o.txt": "o\n" });
    git("switch", "main");
    git("merge", "--no-ff", "--no-edit", "other");
    commit("Later", { "p.txt": "pp\n" });
    git("switch", "worker");
    expect(await titles()).toEqual(["Mine too", "Mine"]);
  });

  it("shows none after a fast-forward, or when nothing was committed", async () => {
    git("switch", "main");
    commit("Parent's", { "p.txt": "p\n" });
    git("switch", "worker");
    expect(await titles()).toEqual([]);
    git("merge", "main");
    commit("Mine", { "b.txt": "b\n" });
    git("branch", "-f", "main", "worker");
    expect(await titles()).toEqual([]);
  });

  it("falls back to the remote's default branch, then main, and shows none on the base branch itself", async () => {
    commit("Mine", { "b.txt": "b\n" });
    expect(await titles(null)).toEqual(["Mine"]);
    expect(await titles("gone")).toEqual(["Mine"]);
    expect(await titles("main~0")).toEqual(["Mine"]);
    expect(await titles("worker")).toEqual([]);
    git("update-ref", "refs/remotes/origin/trunk", "HEAD");
    git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk");
    commit("Mine too", { "b.txt": "bb\n" });
    expect(await titles(null)).toEqual(["Mine too"]);
    git("switch", "-c", "trunk");
    put("new.txt", "x\n");
    expect(await titles(null)).toEqual(["Not committed yet"]);
  });

  it("treats a branch that looks like an option as a name", async () => {
    git("update-ref", "refs/heads/--output=stolen", "main");
    commit("Mine", { "b.txt": "b\n" });
    git("branch", "-f", "main", "worker");
    expect(await titles("--output=stolen")).toEqual(["Mine"]);
    expect(existsSync(join(repo, "stolen"))).toBe(false);
  });

  it("never lists T3's checkpoints", async () => {
    commit("Mine", { "b.txt": "b\n" });
    git("switch", "--detach");
    const hidden = commit("Checkpoint", { "h.txt": "h\n" });
    git("update-ref", "refs/t3/checkpoints/1", hidden);
    git("switch", "worker");
    expect(await titles()).toEqual(["Mine"]);
    expect(await titles("../t3/checkpoints/1")).toEqual(["Mine"]);
    await expect(diff(hidden, "h.txt")).rejects.toThrow("This change no longer exists.");
  });

  it("handles renames, deletions and unusual names", async () => {
    const names = ["with space.txt", "żółć 😀.txt", "--output=x.txt", "[ab].txt", ...(WINDOWS ? [] : ['quo"te.txt', "new\nline.txt", "tab\t.txt"])];
    commit("Names", Object.fromEntries(names.map((name) => [name, `in ${name.length}\n`])));
    mkdirSync(join(repo, "moved"));
    for (const name of names) git("mv", "--", name, `moved/${name}`);
    git("rm", "a.txt");
    const id = commit("Move", { [`moved/${names[0]}`]: `in ${names[0]!.length}\nmore\n` });
    const [move, add] = await changes();
    expect(add!.files.map((f) => f.path).sort()).toEqual([...names].sort());
    expect(move!.files.map((f) => f.path).sort()).toEqual(["a.txt", ...names.map((n) => `moved/${n}`)].sort());
    for (const name of names) expect((await diff(add!.id, name)).lines.at(-1)).toEqual({ kind: "added", text: `in ${name.length}` });
    expect((await diff(id, "a.txt")).lines.map((l) => l.kind)).toEqual(["hunk", "removed", "removed", "removed"]);
  });

  it("shows a changed rename as a small diff", async () => {
    git("mv", "a.txt", "z.txt");
    const id = commit("Rename", { "z.txt": "one\ntwo\nthree\nfour\n" });
    expect((await changes())[0]!.files).toEqual([{ path: "z.txt", additions: 1, deletions: 0 }]);
    expect((await diff(id, "z.txt")).lines.filter((l) => l.kind === "added")).toEqual([{ kind: "added", text: "four" }]);
  });

  it("keeps a file apart from a folder that replaced it", async () => {
    rmSync(join(repo, "a.txt"));
    const id = commit("Split", { "a.txt/inner.txt": "completely different\n" });
    expect((await diff(id, "a.txt")).lines.map((l) => l.text)).toEqual(["@@ -1,3 +0,0 @@", "one", "two", "three"]);
  });

  it("rejects ids and paths it did not give", async () => {
    const id = commit("Mine", { "b.txt": "b\n" });
    for (const [change, path] of [[id, "a.txt"], [id, "../secret"], [id, "."], ["HEAD", "b.txt"], ["--all", "b.txt"], ["uncommitted", "b.txt"], [git("rev-parse", "main"), "a.txt"]]) {
      await expect(diff(change!, path!)).rejects.toThrow("This change no longer exists.");
    }
  });

  it("does not run programs named in the repository's settings", async () => {
    const program = `sh -c 'echo ran > "${join(outer, "ran").replace(/\\/g, "/")}"; cat'`;
    const id = commit("Mine", { "b.txt": "b\n", ".gitattributes": "*.txt filter=evil diff=evil\n" });
    for (const key of ["filter.evil.clean", "filter.evil.smudge", "diff.evil.command", "diff.evil.textconv", "diff.external", "core.fsmonitor", "gpg.program", "core.pager"]) git("config", key, program);
    git("config", "filter.evil.required", "true");
    git("config", "log.showSignature", "true");
    put("b.txt", "changed\n");
    expect(await titles()).toEqual(["Not committed yet", "Mine"]);
    expect((await diff("uncommitted", "b.txt")).lines.map((l) => l.text)).toEqual(["@@ -1 +1 @@", "b", "changed"]);
    await diff(id, "b.txt");
    expect(existsSync(join(outer, "ran"))).toBe(false);
  });

  it("is not confused by display settings", async () => {
    const id = commit("Mine", { "a.txt": "one\n\nthree\n" });
    for (const [key, value] of [["color.ui", "always"], ["diff.noprefix", "true"], ["diff.suppressBlankEmpty", "true"], ["log.showRoot", "false"], ["diff.orderFile", "missing"]]) git("config", key!, value!);
    expect((await changes())[0]!.files).toEqual([{ path: "a.txt", additions: 1, deletions: 1 }]);
    expect((await diff(id, "a.txt")).lines.map((l) => l.kind)).toEqual(["hunk", "context", "removed", "added", "context"]);
  });
});

describe("uncommitted work", () => {
  it("combines staged, unstaged and untracked files, and leaves the index alone", async () => {
    commit("Start", { "a.txt": "a\n", "b.txt": "b\n", "gone.txt": "g\n", ".gitignore": "ignored\n" });
    put("a.txt", "a\nstaged\n");
    git("add", "a.txt");
    put("a.txt", "a\nstaged\nunstaged\n");
    rmSync(join(repo, "gone.txt"));
    put("new folder/ü.txt", "1\n2\n3");
    put("raw.bin", Buffer.from([0, 1, 2]));
    put("ignored", "no\n");
    const before = git("ls-files", "--stage");
    expect(await changes()).toEqual([{
      id: "uncommitted", kind: "uncommitted", title: "Not committed yet", at: null,
      files: [
        { path: "a.txt", additions: 2, deletions: 0 },
        { path: "gone.txt", additions: 0, deletions: 1 },
        { path: "new folder/ü.txt", additions: 3, deletions: 0 },
        { path: "raw.bin", additions: 0, deletions: 0 },
      ],
    }]);
    expect((await diff("uncommitted", "new folder/ü.txt")).lines).toEqual(["1", "2", "3"].map((text) => ({ kind: "added", text })));
    expect((await diff("uncommitted", "raw.bin")).lines).toEqual([{ kind: "context", text: "Binary file" }]);
    expect((await diff("uncommitted", "gone.txt")).lines.at(-1)).toEqual({ kind: "removed", text: "g" });
    await expect(diff("uncommitted", "ignored")).rejects.toThrow("This change no longer exists.");
    expect(git("ls-files", "--stage")).toBe(before);
  });

  it("works before the first commit", async () => {
    put("a.txt", "a\n");
    git("add", "a.txt");
    put("b.txt", "b\n");
    expect((await changes(null))[0]!.files.map((f) => [f.path, f.additions])).toEqual([["a.txt", 1], ["b.txt", 1]]);
    expect((await diff("uncommitted", "a.txt")).lines.at(-1)).toEqual({ kind: "added", text: "a" });
  });

  it("shows a file that was removed from git but kept", async () => {
    commit("Start", { "a.txt": "a\n" });
    git("rm", "--cached", "a.txt");
    expect((await changes())[0]!.files).toEqual([{ path: "a.txt", additions: 1, deletions: 1 }]);
    expect((await diff("uncommitted", "a.txt")).lines.map((l) => l.kind)).toEqual(["hunk", "removed", "added"]);
  });

  it("shows conflicts once per file", async () => {
    commit("Start", { "a.txt": "a\n" });
    git("switch", "-c", "worker");
    commit("Mine", { "a.txt": "mine\n" });
    git("switch", "main");
    commit("Theirs", { "a.txt": "theirs\n" });
    git("switch", "worker");
    expect(() => git("merge", "main")).toThrow();
    const [uncommitted] = await changes();
    expect(uncommitted!.files.map((f) => f.path)).toEqual(["a.txt"]);
    expect((await diff("uncommitted", "a.txt")).lines.some((l) => l.text.startsWith("<<<<<<<"))).toBe(true);
  });

  it("does not follow links out of the folder", async () => {
    commit("Start", { "a.txt": "a\n" });
    mkdirSync(join(outer, "private"));
    writeFileSync(join(outer, "private", "secret.txt"), "secret\n");
    symlinkSync(join(outer, "private"), join(repo, "link"), "junction");
    for (const file of (await changes())[0]?.files ?? []) {
      const lines = await diff("uncommitted", file.path).then((d) => d.lines, () => []);
      expect(lines.some((l) => l.text === "secret")).toBe(false);
    }
  });

  it("cuts long diffs and long lines", async () => {
    commit("Start", { "a.txt": "a\n" });
    put("a.txt", "line\n".repeat(5_000));
    put("huge.txt", `${"x".repeat(99)}\n`.repeat(30_000));
    put("wide.txt", "y".repeat(3_000_000));
    for (const path of ["a.txt", "huge.txt", "wide.txt"]) {
      const result = await diff("uncommitted", path);
      expect(result.truncated).toBe(true);
      expect(result.lines.length).toBeGreaterThan(0);
      expect(result.lines.length).toBeLessThanOrEqual(2_000);
      expect(Math.max(...result.lines.map((l) => l.text.length))).toBeLessThanOrEqual(2_000);
    }
    const id = commit("Big", {});
    git("switch", "-c", "worker", "HEAD~1");
    git("merge", "--ff-only", "main");
    git("branch", "-f", "main", "HEAD~1");
    expect(await diff(id, "huge.txt")).toMatchObject({ truncated: true });
    expect((await diff(id, "wide.txt")).lines.at(-1)!.text).toHaveLength(2_000);
  });
});

describe("folders", () => {
  it("returns nothing for a missing folder or one without git", async () => {
    expect(await changes(null, join(outer, "missing"))).toEqual([]);
    expect(await changes(null, outer)).toEqual([]);
    await expect(reader.diff({ folder: outer, parentBranch: null }, "uncommitted", "a")).rejects.toThrow("This change no longer exists.");
  });

  it("works from a subfolder and in a worktree, with paths from the repository root", async () => {
    commit("Start", { "a.txt": "a\n", "sub/b.txt": "b\n" });
    git("worktree", "add", "-b", "worker", "../tree");
    renameSync(join(outer, "tree", "a.txt"), join(outer, "tree", "sub", "moved.txt"));
    const folder = join(outer, "tree", "sub");
    expect((await changes("main", folder))[0]!.files.map((f) => f.path)).toEqual(["a.txt", "sub/moved.txt"]);
    expect((await reader.diff({ folder, parentBranch: "main" }, "uncommitted", "sub/moved.txt")).lines).toEqual([{ kind: "added", text: "a" }]);
  });

  it("ignores git settings from the environment", async () => {
    commit("Start", { "a.txt": "a\n" });
    put("b.txt", "b\n");
    process.env["GIT_DIR"] = join(outer, "elsewhere");
    try {
      expect(await titles()).toEqual(["Not committed yet"]);
    } finally {
      delete process.env["GIT_DIR"];
    }
  });
});

it("looking never rewrites the index or runs a hook", async () => {
  commit("One", { "a.txt": "one", "b.txt": "one" });
  put("b.txt", "two");
  put(".git/hooks/post-index-change", "#!/bin/sh\ntouch hook-ran\n");
  chmodSync(join(repo, ".git/hooks/post-index-change"), 0o755);
  // Same contents with a new time: git would like to note that down.
  utimesSync(join(repo, "a.txt"), new Date(0), new Date(0));
  const before = readFileSync(join(repo, ".git/index"));
  await changes();
  await diff("uncommitted", "b.txt");
  expect(readFileSync(join(repo, ".git/index")).equals(before)).toBe(true);
  expect(existsSync(join(repo, "hook-ran"))).toBe(false);
});
