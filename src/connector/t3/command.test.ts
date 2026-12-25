import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { runT3, t3Program } from "./command";

const windows = process.platform === "win32";
const name = windows ? "t3.cmd" : "t3";
let root: string;
let bin: string;

const program = async (folder: string, windowsText: string, shText: string) => {
  await writeFile(join(folder, name), windows ? `@echo off\r\n${windowsText}\r\n` : `#!/bin/sh\n${shText}\n`, { mode: 0o755 });
  return join(folder, name);
};

beforeEach(async () => {
  // Everything here is allowed in a folder name and means something to a shell.
  root = await mkdtemp(join(tmpdir(), "orcha it's ’ $HOME %PATH% ^ (a) & echo hacked ! "));
  bin = join(root, ".t3", "bin");
  await mkdir(bin, { recursive: true });
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

test("prefers T3's own folder, then the search path, and never a relative folder", async () => {
  expect(t3Program(root, "")).toBeNull();
  const other = join(root, "other");
  await mkdir(other);
  const elsewhere = await program(other, "echo x", "echo x");
  expect(t3Program(root, other)).toBe(elsewhere);
  expect(t3Program(root, ".")).toBeNull();
  const own = await program(bin, "echo x", "echo x");
  expect(t3Program(root, other)).toBe(own);
});

test("runs from any folder, with the arguments and T3's own data folder", { timeout: 30_000 }, async () => {
  vi.stubEnv("T3CODE_HOME", join(root, "data"));
  const own = await program(bin, 'echo ran %*\r\nset T3CODE_HOME', 'echo "ran $*"\necho "T3CODE_HOME=$T3CODE_HOME"');
  const output = await runT3(own, ["auth", "pairing", "create", "--json"]);
  expect(output.trim().split(/\r?\n/)[0]).toBe("ran auth pairing create --json");
  expect(output).toMatch(/T3CODE_HOME=.*data/);
});

test("a failure never repeats what T3 printed", { timeout: 30_000 }, async () => {
  const own = await program(bin, "echo secret-code\r\necho secret-code 1>&2\r\nexit /b 1", "echo secret-code; echo secret-code >&2; exit 1");
  const error = await runT3(own, ["auth"]).catch((cause: Error) => cause);
  expect(error).toBeInstanceOf(Error);
  expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).not.toContain("secret-code");
});
