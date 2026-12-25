import { readFileSync, writeFileSync } from "node:fs";

/** Where the window was when it was last closed. */
export interface Place {
  readonly x?: number;
  readonly y?: number;
  readonly width: number;
  readonly height: number;
  readonly maximized: boolean;
}
export interface Area {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The interface is checked down to this size. */
export const SMALLEST = { width: 820, height: 600 };
const DEFAULT: Place = { width: 1440, height: 900, maximized: false };

/** `screens` are the usable areas now, so a window never opens on a screen that is gone. */
export function readPlace(file: string, screens: readonly Area[]): Place {
  let saved: Record<string, unknown>;
  try {
    saved = Object(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    return DEFAULT;
  }
  const { x, y, width, height } = saved;
  if (![x, y, width, height].every(Number.isFinite)) return DEFAULT;
  const place = {
    x: x as number,
    y: y as number,
    width: Math.max(width as number, SMALLEST.width),
    height: Math.max(height as number, SMALLEST.height),
    maximized: saved.maximized === true,
  };
  // Enough of the title bar must be visible to move the window.
  const reachable = screens.some(
    (screen) =>
      Math.min(place.x + place.width, screen.x + screen.width) - Math.max(place.x, screen.x) >= 200 &&
      place.y >= screen.y - 10 &&
      place.y <= screen.y + screen.height - 50,
  );
  if (reachable) return place;
  return { width: place.width, height: place.height, maximized: place.maximized };
}

export function savePlace(file: string, area: Area, maximized: boolean): void {
  try {
    writeFileSync(file, JSON.stringify({ ...area, maximized }));
  } catch {
    // The window opens in its usual place next time.
  }
}
