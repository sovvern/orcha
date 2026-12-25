import koffi from "koffi";

const KEYBOARD = 1;
const KEY_UP = 2;
/** Size of Windows' INPUT structure in a 64-bit program. */
const INPUT_SIZE = 40;
const WINDOWS_KEY = 0x5b;
const H = 0x48;

/** Presses and releases keys as if typed, the last one pressed released first. */
export function keyPresses(keys: readonly number[]): Buffer {
  const strokes = [...keys.map((key) => [key, 0] as const), ...keys.toReversed().map((key) => [key, KEY_UP] as const)];
  const buffer = Buffer.alloc(strokes.length * INPUT_SIZE);
  strokes.forEach(([key, flags], i) => {
    buffer.writeUInt32LE(KEYBOARD, i * INPUT_SIZE);
    buffer.writeUInt16LE(key, i * INPUT_SIZE + 8);
    buffer.writeUInt32LE(flags, i * INPUT_SIZE + 12);
  });
  return buffer;
}

export function press(keys: readonly number[]): boolean {
  const sendInput = koffi.load("user32.dll").func("uint32_t __stdcall SendInput(uint32_t count, const void *inputs, int size)");
  const strokes = keyPresses(keys);
  return sendInput(strokes.length / INPUT_SIZE, strokes, INPUT_SIZE) === strokes.length / INPUT_SIZE;
}

/**
 * Windows' own voice typing, which writes into the box that has the focus. It has no other way in than
 * its shortcut, Windows+H. Pressing that again closes it. Orcha itself never hears anything.
 */
export function openVoiceTyping(): void {
  if (process.platform !== "win32" || !press([WINDOWS_KEY, H])) throw new Error("Voice typing didn't open. Press Windows+H instead.");
}
