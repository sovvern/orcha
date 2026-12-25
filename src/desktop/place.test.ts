import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { readPlace, savePlace } from "./place";

const SCREEN = [{ x: 0, y: 0, width: 1920, height: 1040 }];
let folder: string;
let file: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "orcha-place-"));
  file = join(folder, "window.json");
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

test("comes back where it was", () => {
  savePlace(file, { x: 100, y: 50, width: 1000, height: 700 }, true);
  expect(readPlace(file, SCREEN)).toEqual({ x: 100, y: 50, width: 1000, height: 700, maximized: true });
});

test("a screen that is gone does not hide the window", () => {
  savePlace(file, { x: 2500, y: 50, width: 1000, height: 700 }, false);
  expect(readPlace(file, SCREEN)).toEqual({ width: 1000, height: 700, maximized: false });
});

test("a window that could not be dragged back is moved", () => {
  for (const [x, y] of [[100, -200], [1880, 50], [-950, 50], [100, 1030]] as const) {
    savePlace(file, { x, y, width: 1000, height: 700 }, false);
    expect(readPlace(file, SCREEN), `${x},${y}`).not.toHaveProperty("x");
  }
});

test("damaged files and tiny sizes are repaired", () => {
  for (const text of ["", "null", "[]", '{"x":"1"}', "{"]) {
    writeFileSync(file, text);
    expect(readPlace(file, SCREEN)).toMatchObject({ width: 1440, height: 900 });
  }
  savePlace(file, { x: 0, y: 0, width: 1, height: 1 }, false);
  expect(readPlace(file, SCREEN)).toMatchObject({ width: 820, height: 600 });
});
