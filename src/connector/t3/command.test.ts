import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { t3Command } from "./command";

const windows = process.platform === "win32";
let root: string;
let bin: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "orcha it's ’ $HOME "));
  bin = join(root, ".t3", "bin");
  await mkdir(bin, { recursive: true });
  await writeFile(join(bin, windows ? "t3.cmd" : "t3"), windows ? "@echo ran %*\r\n" : '#!/bin/sh\necho "ran $*"\n', { mode: 0o755 });
});
afterEach(() => rm(root, { recursive: true, force: true }));

test("is plain when the terminal can find it, or when it is nowhere", () => {
  expect(t3Command(root, bin)).toBe("t3");
  expect(t3Command(join(root, "empty"), "")).toBe("t3");
});

test("quotes for sh on macOS and Linux", async () => {
  await writeFile(join(bin, "t3"), "", { mode: 0o755 });
  expect(t3Command(root, "", false)).toBe(`'${join(bin, "t3").replace("'", String.raw`'\''`)}'`);
});

test("the full path runs as pasted, even with spaces and quotes in the home folder", { timeout: 30_000 }, () => {
  const pasted = `${t3Command(root, "")} auth pairing create --ttl 15m --scope orchestration:read`;
  const output = windows
    ? execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", pasted], { encoding: "utf8" })
    : execFileSync("sh", ["-c", pasted], { encoding: "utf8" });
  expect(output.trim()).toBe("ran auth pairing create --ttl 15m --scope orchestration:read");
});
