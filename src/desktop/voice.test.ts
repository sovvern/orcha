import { expect, test } from "vitest";
import { keyPresses, press } from "./voice";

test("presses keys in order and releases them in reverse", () => {
  const strokes = keyPresses([0x5b, 0x48]);
  expect(strokes).toHaveLength(160);
  expect([0, 1, 2, 3].map((i) => [strokes.readUInt32LE(i * 40), strokes.readUInt16LE(i * 40 + 8), strokes.readUInt32LE(i * 40 + 12)])).toEqual([
    [1, 0x5b, 0], [1, 0x48, 0], [1, 0x48, 2], [1, 0x5b, 2],
  ]);
});

// F24 is on no ordinary keyboard and does nothing.
test.runIf(process.platform === "win32")("Windows accepts the key presses", () => expect(press([0x87])).toBe(true));
