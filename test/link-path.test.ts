// The shape of an arrow: whatever the cards, it meets its card square to the side, with room for the tip.
import { expect, it } from "vitest";
import { pathOf } from "../app/linkPath";
import type { Box } from "../shared/model";

const card = (x: number, y: number, w = 300, h = 220): Box => ({ x, y, w, h });
/** Points along the line, from the numbers of its `d` (M, L, Q and C). */
function points(d: string) {
  const out: { x: number; y: number }[] = [];
  let at = { x: 0, y: 0 };
  for (const [, letter, rest] of d.matchAll(/([MLQC])([^MLQC]*)/g)) {
    const n = (rest?.match(/-?[\d.]+(?:e-?\d+)?/g) ?? []).map(Number);
    let p = [at];
    for (let i = 0; i < n.length; i += 2) p.push({ x: n[i] ?? 0, y: n[i + 1] ?? 0 });
    if (letter === "M") p = p.slice(1);
    // Closest together at the end, where the tip is.
    for (let i = 0; i <= 200; i++) {
      const t = 1 - (1 - i / 200) ** 3;
      let q = p;
      while (q.length > 1) q = q.slice(1).map((b, j) => ({ x: (q[j]?.x ?? 0) + (b.x - (q[j]?.x ?? 0)) * t, y: (q[j]?.y ?? 0) + (b.y - (q[j]?.y ?? 0)) * t }));
      if (q[0]) out.push(q[0]);
    }
    at = p.at(-1) ?? at;
  }
  return out;
}
/** How far the line is from the axis of the tip where the tip begins. */
function askew(path: ReturnType<typeof pathOf>) {
  const { x, y, angle } = path.tip, a = (angle * Math.PI) / 180;
  const last = points(path.d).filter((p) => Math.hypot(p.x - x, p.y - y) < 9);
  expect(last.length).toBeGreaterThan(1);
  // The line comes from behind the tip.
  for (const p of last) expect((p.x - x) * Math.cos(a) + (p.y - y) * Math.sin(a)).toBeLessThan(0.01);
  return Math.max(...last.map((p) => Math.abs((p.x - x) * -Math.sin(a) + (p.y - y) * Math.cos(a))));
}

it("the line comes straight into the tip, near and far, on every side", () => {
  const from = card(0, 0);
  for (const gap of [30, 40, 80, 200, 900]) for (const off of [0, 100, 210, 260, 500, 2000]) for (const sign of [1, -1]) for (const twoWay of [false, true]) for (const to of [
    card(300 + gap, sign * off), card(-300 - gap, sign * off), card(sign * off, 220 + gap), card(sign * off, -220 - gap),
  ]) expect(askew(pathOf(from, to, twoWay)), JSON.stringify({ to, twoWay })).toBeLessThan(2.6);
});

it("cards that face each other are joined by a straight line where both are", () => {
  const { d, tip, words } = pathOf(card(0, 0, 220, 96), card(260, 0, 640, 396));
  expect(d).toBe("M225,48 L255,48");
  expect(tip).toMatchObject({ x: 255, y: 48, angle: 0 });
  // The tip is never longer than the line, and the words do not lie on it.
  expect(tip.fit * 9).toBeLessThan(30);
  expect(words).toBe("below");
  expect(pathOf(card(0, 0), card(0, 260)).words).toBe("right");
  expect(pathOf(card(0, 0), card(800, 0)).words).toBe("on");
});

it("there and back do not lie on each other", () => {
  const a = card(0, 0);
  for (const b of [card(340, 50), card(20, 260), card(340, 195, 300, 220)]) {
    const there = pathOf(a, b, true).tip, back = pathOf(b, a, true);
    expect(Math.min(...points(back.d).map((p) => Math.hypot(p.x - there.x, p.y - there.y)))).toBeGreaterThan(10);
  }
});

it("the words of 2 arrows side by side lie on the outer sides", () => {
  const a = card(0, 0);
  for (const [b, near, far] of [[card(340, 0), "above", "below"], [card(0, 260), "left", "right"]] as const) {
    const pair = [pathOf(a, b, true), pathOf(b, a, true)].sort((p, q) => p.mid.x + p.mid.y - q.mid.x - q.mid.y);
    expect(pair.map((p) => p.words)).toEqual([near, far]);
  }
});

it("a bent line goes round a card in its way, or along the gap", () => {
  const a = card(0, 0), b = card(340, 260), right = card(340, 0), below = card(0, 260);
  const through = (path: { d: string }, c: Box) => points(path.d).some((p) => p.x > c.x && p.x < c.x + c.w && p.y > c.y && p.y < c.y + c.h);
  expect(through(pathOf(a, b, false, [a, b, right]), right)).toBe(false);
  expect(through(pathOf(a, b, false, [a, b, below]), below)).toBe(false);
  const both = pathOf(a, b, false, [a, b, right, below]);
  for (const c of [a, b, right, below]) expect(through(both, c)).toBe(false);
  expect(askew(both)).toBeLessThan(2.6);
});
