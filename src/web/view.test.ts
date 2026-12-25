import { describe, expect, it } from "vitest";
import { agentsFor } from "../fake/teams";
import { foldedIn, treeOf } from "./folding";
import { layout, type Placed } from "./layout";
import { fitView, holdStill, limit, onScreenPart, openingView, reveal, scrollArea, stillCard, type View, visible, zoomTo } from "./view";

const tree = treeOf(agentsFor("large"));
const open = layout(tree, new Set());
const closed = layout(tree, foldedIn(tree, new Map(), true));
const small = layout(treeOf(agentsFor("team")), new Set());
const size = { width: 1000, height: 700 };
const find = (cards: readonly Placed[], id: string) => cards.find((c) => c.agent.id === id)!;
const onScreen = (c: Placed, v: View) => ({ x: c.x * v.zoom + v.x, y: c.y * v.zoom + v.y });

describe("opening", () => {
  it("centres a team that fits, at full size", () => {
    const view = openingView(small, size, null);
    expect(view).toEqual({ x: 62, y: 100, zoom: 1 });
  });
  it("starts at the lead at full size when the team does not fit", () => {
    const view = openingView(open, size, null);
    expect(view.zoom).toBe(1);
    const lead = onScreen(find(open, "lead"), view);
    expect(lead.x).toBe(62);
    expect(onScreen(find(open, "lead"), openingView(open, { width: 700, height: 700 }, null)).x).toBe(32);
    expect(lead.y + 84).toBeCloseTo(350, 0);
  });
  it("shows the agent in the address", () => {
    const { x, y } = onScreen(find(open, "m4w5"), openingView(open, size, "m4w5"));
    expect(x).toBeGreaterThanOrEqual(24);
    expect(x + 236).toBeLessThanOrEqual(976);
    expect(y).toBeGreaterThanOrEqual(24);
    expect(y + 84).toBeLessThanOrEqual(676);
  });
});

describe("fit and zoom", () => {
  it("shows a whole team, never larger than full size", () => {
    expect(fitView(small, size)).toEqual(openingView(small, size, null));
    const view = fitView(closed, { width: 600, height: 700 });
    const [left, top, right, bottom] = visible(view, { width: 600, height: 700 });
    for (const c of closed) expect(c.x >= left && c.y >= top && c.x + c.width <= right && c.y + c.height <= bottom).toBe(true);
  });
  it("stays readable and at the lead when the team is too large", () => {
    const view = fitView(open, { width: 1000, height: 500 });
    expect(view.zoom).toBe(0.7);
    expect(onScreen(find(open, "lead"), view).y).toBeGreaterThan(0);
  });
  it("keeps the cards in the middle when zooming out and back to 100%", () => {
    const zoom = (view: View, to: number) => limit(zoomTo(view, size, to), size, scrollArea(small, view, size));
    const start = openingView(small, size, null);
    let view = start;
    for (const to of [0.8, 0.6, 0.4, 0.2]) {
      view = zoom(view, to);
      const [left, , right] = visible(view, size);
      expect((left + right) / 2).toBeCloseTo((visible(start, size)[0] + visible(start, size)[2]) / 2);
    }
    const back = zoom(view, 1);
    expect(back.x).toBeCloseTo(start.x);
    expect(back.y).toBeCloseTo(start.y);
  });
  it("zooms around the middle", () => {
    const view = { x: 40, y: -300, zoom: 0.5 };
    const middle = (v: View) => [(500 - v.x) / v.zoom, (350 - v.y) / v.zoom];
    expect(middle(zoomTo(view, size, 1))).toEqual(middle(view));
  });
});

describe("keeping a card still", () => {
  it.each([[1], [0.5]])("holds the card that was folded at zoom %s", (zoom) => {
    const view = { x: 40, y: -900, zoom };
    const next = holdStill(open, closed, "m2");
    expect(onScreen(find(next, "m2"), view)).toEqual(onScreen(find(open, "m2"), view));
    expect(find(next, "m3").y - find(next, "m2").y).toBeCloseTo(find(closed, "m3").y - find(closed, "m2").y);
  });
  it("changes nothing when the card did not move or is gone", () => {
    expect(holdStill(open, open, "m2")).toBe(open);
    expect(holdStill(open, closed, "m2w1")).toBe(closed);
  });
  it("prefers the used card, then a selected one on screen, then the middle", () => {
    const m2 = find(open, "m2");
    const view = { x: 500 - m2.x - 118, y: 350 - m2.y - 42, zoom: 1 };
    expect(stillCard(open, closed, view, size, "m0", "lead")).toBe("m0");
    expect(stillCard(open, closed, view, size, null, "lead")).toBe("lead");
    expect(stillCard(open, closed, view, size, null, "m0")).toBe("m2");
    expect(stillCard(open, closed, view, size, null, "m2w1")).toBe("m2");
    expect(stillCard([], closed, view, size, null, null)).toBeNull();
  });
});

describe("scrolling", () => {
  it("stops near the last card", () => {
    const view = { x: 0, y: 0, zoom: 1 };
    const area = scrollArea(closed, view, size);
    const end = limit({ x: 0, y: -Infinity, zoom: 1 }, size, area);
    const bottom = Math.max(...closed.map((c) => c.y + c.height));
    expect(end.y + bottom).toBe(size.height - 32);
  });
  it("never moves a view that folding left past the end", () => {
    const view = { x: 20, y: -5_000, zoom: 1 };
    expect(limit(view, size, scrollArea(closed, view, size))).toEqual(view);
    expect(visible(view, size)).toEqual([-20, 5_000, 980, 5_700]);
  });
  it("says which part is on screen, and nothing when all cards are", () => {
    expect(onScreenPart(small, openingView(small, size, null), size)).toEqual({ x: null, y: null });
    const part = onScreenPart(open, openingView(open, size, null), size);
    expect(part.x).toBeNull();
    expect(part.y![0]).toBeGreaterThan(0.3);
    expect(part.y![1]).toBeLessThan(0.7);
  });
  it("brings a card just into view", () => {
    const card = find(open, "m0");
    const view = reveal(card, { x: 0, y: -4_000, zoom: 1 }, size);
    expect(onScreen(card, view).y).toBe(24);
    expect(reveal(card, view, size)).toEqual(view);
  });
});
