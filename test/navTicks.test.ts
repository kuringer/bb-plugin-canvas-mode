import { expect, it } from "vitest";
import { inView, isLeft, nearestTick, stepFrom, ticksOf } from "../app/navTicks";
import type { Artifact } from "../shared/model";

const card = (id: string, x: number, y: number, w = 100, h = 100) => ({ id, x, y, w, h }) as Artifact;
const grid = [card("d", 200, 220), card("b", 200, 10), card("a", 0, 0), card("c", 0, 200)];
const { ticks, width } = ticksOf(grid);
const everything = { x: -50, y: -50, w: 600, h: 600 };
const over = (x: number, y: number) => ({ x: x - 10, y: y - 10, w: 120, h: 120 });
const to = (current: string | null, by: 1 | -1, view = everything) => stepFrom(ticks, current, by, view)?.id;

it("lines go by rows, with a wider gap before a new row, inside the strip", () => {
  expect(ticks.map((t) => t.card.id)).toEqual(["a", "b", "c", "d"]);
  const [a = 0, b = 0, c = 0, d = 0] = ticks.map((t) => t.at);
  expect(c - b).toBeGreaterThan(b - a);
  expect(d - c).toBeCloseTo(b - a);
  expect(a).toBeGreaterThan(0);
  expect(1 - d).toBeCloseTo(a);
  expect(width).toBeGreaterThan(4 * 12);
  expect(ticksOf([])).toEqual({ ticks: [], width: 0 });
});

it("any place on the strip is some line", () => {
  expect([-1, 0, ticks[1]?.at ?? 0, 1, 5].map((at) => nearestTick(ticks, at))).toEqual([0, 0, 1, 3, 3]);
});

it("a card is in view by half of it, or when it fills half of the view", () => {
  expect(inView(card("x", 0, 0), { x: 40, y: 0, w: 500, h: 500 })).toBe(true);
  expect(inView(card("x", 0, 0), { x: 60, y: 0, w: 500, h: 500 })).toBe(false);
  expect(inView(card("x", 0, 0, 5000, 5000), { x: 60, y: 0, w: 500, h: 500 })).toBe(true);
});

it("the top of a tall card is still at the card, a corner of it is not", () => {
  expect(isLeft(card("x", 0, 0, 300, 4000), { x: -450, y: -50, w: 1200, h: 800 })).toBe(false);
  expect(isLeft(card("x", 0, 0, 300, 4000), { x: 250, y: -50, w: 1200, h: 800 })).toBe(true);
});

it("an arrow goes on from the card the user went to, around the ends", () => {
  expect([to("b", 1), to("b", -1), to("d", 1), to("a", -1)]).toEqual(["c", "a", "a", "d"]);
});

it("without such a card it goes on from what is in view", () => {
  expect([to(null, 1), to(null, -1)]).toEqual(["a", "d"]);
  expect([to(null, 1, over(200, 10)), to(null, -1, over(200, 10))]).toEqual(["c", "a"]);
  expect(to(null, 1, { x: 5000, y: 5000, w: 10, h: 10 })).toBe("a");
  // More of them: the one in the middle.
  expect(to(null, 1, { x: 0, y: 150, w: 500, h: 160 })).toBe("d");
});
