// Which arrows a surface shows and where they run. An arrow belongs to its cards: a card in a folder is reached at the folder.
import type { Artifact, Box, Link } from "../shared/model";

export const keyOf = (from: string, to: string) => `${from}>${to}`;
/** 1 line on the surface. `links` = the arrows it stands for: more cards of a folder may lead to the same card. */
export type Shown = { key: string; from: string; to: string; links: Link[]; /** An end lies in a folder: the line shows only the way to it. */ inside: boolean };

/** `here` = what the surface shows. Inside a folder those that lead out of it are not drawn. */
export function shownLinks(links: readonly Link[], artifacts: readonly Pick<Artifact, "id" | "parent">[], here: ReadonlySet<string>): Shown[] {
  const parents = new Map(artifacts.map((a) => [a.id, a.parent]));
  const end = (id: string) => {
    const parent = parents.get(id) ?? null;
    return here.has(id) ? id : parent !== null && here.has(parent) ? parent : null;
  };
  const out = new Map<string, Shown>();
  for (const link of links) {
    const from = end(link.from), to = end(link.to);
    if (from === null || to === null || from === to) continue;
    const key = keyOf(from, to);
    const inside = from !== link.from || to !== link.to;
    const same = out.get(key);
    if (same) {
      same.links.push(link);
      same.inside &&= inside;
    } else out.set(key, { key, from, to, links: [link], inside });
  }
  return [...out.values()];
}

/** Room between the line and the card, for the tip of the arrow. */
const ROOM = 5;
/** Two arrows between the same cards, there and back, run side by side. */
const APART = 14;
/** Cards that face each other over at least so much are joined by a straight line. */
const FACING = 24;
/** The length of the tip at 100 %. */
const TIP = 9;
/** Shorter lines have their words next to them: on them, the words would cover the arrow. */
const SHORT = { x: 260, y: 70 };

type Point = { x: number; y: number };
export type Path = {
  d: string;
  /** `fit` = the most it can be enlarged far out, so that it stays shorter than the line. */
  tip: Point & { angle: number; fit: number };
  mid: Point;
  /** Where the words go. Above and left only for 1 of 2 arrows side by side, away from the other: above, cards have their names. */
  words: "on" | "below" | "right" | "above" | "left";
};

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const cubic = (p: readonly [Point, Point, Point, Point], t: number): Point => {
  const u = 1 - t, k = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t] as const;
  const sum = (of: (q: Point) => number) => k[0] * of(p[0]) + k[1] * of(p[1]) + k[2] * of(p[2]) + k[3] * of(p[3]);
  return { x: sum((q) => q.x), y: sum((q) => q.y) };
};
const flip = ({ x, y }: Point): Point => ({ x: y, y: x });
const flipBox = (b: Box): Box => ({ x: b.y, y: b.x, w: b.h, h: b.w });
const at = ({ x, y }: Point) => `${x},${y}`;

/** `others` = the cards a bent line goes around when it can. The line meets a card square to its side, so that the tip sits straight on it. */
export function pathOf(a: Box, b: Box, twoWay = false, others: readonly Box[] = []): Path {
  const gapX = Math.max(b.x - a.x - a.w, a.x - b.x - b.w);
  const gapY = Math.max(b.y - a.y - a.h, a.y - b.y - b.h);
  // Everything below is thought from left to right or back. Up and down is the same with x and y changed.
  const upright = gapY > gapX;
  const turn = upright ? flip : (p: Point) => p;
  const [from, to] = upright ? [flipBox(a), flipBox(b)] : [a, b];
  const gap = upright ? gapY : gapX;
  const dir = to.x + to.w / 2 >= from.x + from.w / 2 ? 1 : -1;
  // There and back take the opposite sides of the way, whichever axis it runs on.
  const shift = twoWay ? APART * dir * (upright ? -1 : 1) : 0;
  const middle = (c: Box) => c.y + c.h / 2 + clamp(shift, -c.h / 2, c.h / 2);
  const out = { x: dir > 0 ? from.x + from.w + ROOM : from.x - ROOM, y: middle(from) };
  const into = { x: dir > 0 ? to.x - ROOM : to.x + to.w + ROOM, y: middle(to) };
  const done = (d: string, end: Point, along: Point, space: number, mid: Point, words: Path["words"] = "on"): Path => {
    const { x, y } = turn(end), way = turn(along);
    return { d, tip: { x, y, angle: way.x ? (way.x > 0 ? 0 : 180) : way.y > 0 ? 90 : -90, fit: Math.max(space, 0) * 0.6 / TIP }, mid: turn(mid), words };
  };
  const bent = (p: readonly [Point, Point, Point, Point], along: Point, space: number) => {
    const q = [turn(p[0]), turn(p[1]), turn(p[2]), turn(p[3])] as const;
    return done(`M${at(q[0])} C${at(q[1])} ${at(q[2])} ${at(q[3])}`, p[3], along, space, cubic(p, 0.5));
  };

  const top = Math.max(from.y, to.y), bottom = Math.min(from.y + from.h, to.y + to.h);
  if (gap >= 0 && bottom - top >= Math.min(FACING, from.h, to.h)) {
    const half = (bottom - top) / 2;
    const y = top + half + clamp(shift, -half * 0.6, half * 0.6);
    const start = { x: out.x, y }, end = { x: into.x, y };
    const length = Math.abs(end.x - start.x);
    return done(`M${at(turn(start))} L${at(turn(end))}`, end, { x: dir, y: 0 }, length, { x: (start.x + end.x) / 2, y },
      length >= (upright ? SHORT.y : SHORT.x) ? "on" : upright ? (shift < 0 ? "left" : "right") : shift < 0 ? "above" : "below");
  }

  const across = into.y - out.y, long = Math.abs(into.x - out.x);
  // With this handle the last bit of the line, as long as the tip, turns away from it by about 1 px at most.
  const handle = Math.max(long / 2, Math.sqrt(18 * Math.abs(across)));
  if (handle <= long || gap < 0) return bent([out, { x: out.x + dir * handle, y: out.y }, { x: into.x - dir * handle, y: into.y }, into], { x: dir, y: 0 }, long);

  // Too close for that: 1 bend, out of one side and into the next one round the corner.
  const down = across >= 0 ? 1 : -1;
  const HANDLE = 0.8;
  const over = { x: to.x + to.w / 2, y: down > 0 ? to.y - ROOM : to.y + to.h + ROOM };
  const under = { x: from.x + from.w / 2, y: down > 0 ? from.y + from.h + ROOM : from.y - ROOM };
  const corners = [
    { p: [out, { x: out.x + (over.x - out.x) * HANDLE, y: out.y }, { x: over.x, y: over.y - (over.y - out.y) * HANDLE }, over] as const, along: { x: 0, y: down }, space: Math.abs(over.y - out.y) },
    { p: [under, { x: under.x, y: under.y + (into.y - under.y) * HANDLE }, { x: into.x - (into.x - under.x) * HANDLE, y: into.y }, into] as const, along: { x: dir, y: 0 }, space: Math.abs(into.x - under.x) },
  ];
  const free = corners.find(({ p }) => {
    const points = Array.from({ length: 13 }, (_, i) => turn(cubic(p, i / 12)));
    return !others.some((c) => c !== a && c !== b && points.some((q) => q.x > c.x && q.x < c.x + c.w && q.y > c.y && q.y < c.y + c.h));
  });
  if (free) return bent(free.p, free.along, free.space);

  // Cards stand in both corners: along the gap between the two.
  const half = { x: (out.x + into.x) / 2, y: (out.y + into.y) / 2 };
  const r = Math.min(long / 4, Math.abs(across) / 2);
  const p = (x: number, y: number) => at(turn({ x, y }));
  return done(`M${p(out.x, out.y)} L${p(half.x - dir * r, out.y)} Q${p(half.x, out.y)} ${p(half.x, out.y + down * r)} L${p(half.x, into.y - down * r)} Q${p(half.x, into.y)} ${p(half.x + dir * r, into.y)} L${p(into.x, into.y)}`,
    into, { x: dir, y: 0 }, long / 2, half);
}
