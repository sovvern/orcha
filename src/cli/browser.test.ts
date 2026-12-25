import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { openBrowser } from "./browser";

const URL = "http://127.0.0.1:5000/#secret=abc";
let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "orcha-open-"));
});
afterEach(() => rm(folder, { recursive: true, force: true }));

test("Windows opens the address itself", async () => {
  const run = vi.fn();
  expect(await openBrowser(URL, folder, "win32", run)).toBeNull();
  expect(run).toHaveBeenCalledWith("rundll32", ["url.dll,FileProtocolHandler", URL]);
});

test.each([["darwin", "open"], ["linux", "xdg-open"]] as const)("%s keeps the secret out of the arguments", async (platform, command) => {
  const run = vi.fn();
  const page = await openBrowser(URL, folder, platform, run);
  expect(run).toHaveBeenCalledWith(command, [page]);
  expect(JSON.stringify(run.mock.calls)).not.toContain("abc");
  expect(await readFile(page!, "utf8")).toContain(`url=${URL}"`);
  if (process.platform !== "win32") expect((await stat(page!)).mode & 0o777).toBe(0o600);
});
