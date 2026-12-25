import type { Placed } from "./layout";

/** Plain arithmetic for moving around the map. Map positions times `zoom` plus `x`, `y` are screen positions. */
export interface View {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}
export interface Size {
  readonly width: number;
  readonly height: number;
}
/** Left, top, right and bottom, in map positions. */
export type Area = readonly [number, number, number, number];

/** Room before the first card when the map opens on part of a team. */
const MARGIN = 32;
/** Room kept around a card that is brought into view, including its own fold button. */
const SPACE = { left: 24, top: 24, right: 40, bottom: 24 };
/** A team fits when at least this much is left on each side. */
const SIDE = 24;

export const visible = (view: View, size: Size): Area => [-view.x / view.zoom, -view.y / view.zoom, (size.width - view.x) / view.zoom, (size.height - view.y) / view.zoom];

const join = (a: Area, b: Area): Area => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];

function around(cards: readonly Placed[]): Area {
  return cards.map((c): Area => [c.x, c.y, c.x + c.width, c.y + c.height]).reduce(join);
}

/** Moves just far enough to show the whole card. */
export function reveal(card: Placed, view: View, size: Size): View {
  const axis = (at: number, start: number, length: number, first: number, last: number) => {
    const from = start * view.zoom + at;
    if (from < first) return at + first - from;
    // A card larger than the space shows its start.
    return at + Math.max(first - from, Math.min(0, last - (from + length * view.zoom)));
  };
  return {
    zoom: view.zoom,
    x: axis(view.x, card.x, card.width, SPACE.left, size.width - SPACE.right),
    y: axis(view.y, card.y, card.height, SPACE.top, size.height - SPACE.bottom),
  };
}

/** Always 100%. Centred when everything fits, otherwise starting at the lead, or at `wanted`. */
export function openingView(cards: readonly Placed[], size: Size, wanted: string | null): View {
  const [left, top, right, bottom] = around(cards);
  const card = cards.find((c) => c.agent.id === wanted) ?? cards.find((c) => c.head) ?? cards[0]!;
  const fits = (length: number, space: number) => length + SIDE * 2 <= space;
  const wide = !fits(right - left, size.width);
  const tall = !fits(bottom - top, size.height);
  const x = wide ? MARGIN - left : (size.width - left - right) / 2;
  const y = tall ? Math.min(MARGIN - top, Math.max(size.height - MARGIN - bottom, size.height / 2 - (card.y + card.height / 2))) : (size.height - top - bottom) / 2;
  const shown = reveal(card, { x, y, zoom: 1 }, size);
  return { x: Math.round(wide ? shown.x : x), y: Math.round(tall ? shown.y : y), zoom: 1 };
}

export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 2;

/** Shows everyone, never larger than full size. */
export function fitView(cards: readonly Placed[], size: Size): View {
  const [left, top, right, bottom] = around(cards);
  const zoom = Math.min(1, Math.max(MIN_ZOOM, Math.min((size.width - SIDE * 2) / (right - left), (size.height - SIDE * 2) / (bottom - top))));
  const smaller = cards.map((c) => ({ ...c, x: c.x * zoom, y: c.y * zoom, width: c.width * zoom, height: c.height * zoom }));
  return { ...openingView(smaller, size, null), zoom };
}

/** Changes the zoom around the middle of the screen. */
export function zoomTo(view: View, size: Size, zoom: number): View {
  const axis = (at: number, middle: number) => middle - ((middle - at) / view.zoom) * zoom;
  return { x: axis(view.x, size.width / 2), y: axis(view.y, size.height / 2), zoom };
}

const onScreen = (card: Placed, [left, top, right, bottom]: Area) => card.x < right && card.x + card.width > left && card.y < bottom && card.y + card.height > top;

export const anyOnScreen = (cards: readonly Placed[], view: View, size: Size) => cards.some((c) => onScreen(c, visible(view, size)));

/** The card nearest the middle of the screen. */
export function nearest(cards: readonly Placed[], view: View, size: Size): Placed | undefined {
  const [left, top, right, bottom] = visible(view, size);
  const far = (c: Placed) => Math.hypot(c.x + c.width / 2 - (left + right) / 2, c.y + c.height / 2 - (top + bottom) / 2);
  return cards.length === 0 ? undefined : cards.reduce((best, c) => (far(c) < far(best) ? c : best));
}

/** The card that must not move when the map changes: the one just used, else the selected one, else the one in the middle. */
export function stillCard(before: readonly Placed[], after: readonly Placed[], view: View, size: Size, used: string | null, selected: string | null): string | null {
  const stays = new Set(after.map((c) => c.agent.id));
  const both = before.filter((c) => stays.has(c.agent.id));
  const chosen = both.find((c) => c.agent.id === used) ?? both.find((c) => c.agent.id === selected && onScreen(c, visible(view, size)));
  return (chosen ?? nearest(both, view, size))?.agent.id ?? null;
}

/** Moves a new layout so one card keeps its old position. The view itself never has to change. */
export function holdStill(before: readonly Placed[], after: readonly Placed[], id: string | null): readonly Placed[] {
  const from = before.find((c) => c.agent.id === id);
  const to = after.find((c) => c.agent.id === id);
  if (!from || !to) return after;
  const dx = from.x - to.x;
  const dy = from.y - to.y;
  return dx === 0 && dy === 0 ? after : after.map((c) => ({ ...c, x: c.x + dx, y: c.y + dy }));
}
