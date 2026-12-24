import { describe, expect, it } from "vitest";
import { edgePan, rectOf, touched } from "../app/useSelect";

describe("marking with a frame", () => {
  const card = (id: string, x: number, y: number) => ({ id, position: { x, y }, width: 100, height: 50 });
  it("draws in every direction and takes each card it touches", () => {
    const cards = [card("a", 0, 0), card("b", 200, 0), card("c", 0, 200)];
    const down = { x: 90, y: 40 }, up = { x: 210, y: 45 };
    expect(rectOf(up, down)).toEqual(rectOf(down, up));
    expect(touched(cards, rectOf(up, down))).toEqual(["a", "b"]);
    expect(touched(cards, rectOf({ x: 100, y: 0 }, { x: 200, y: 300 }))).toEqual([]);
    expect(touched(cards, rectOf({ x: -9, y: -9 }, { x: 900, y: 900 }))).toEqual(["a", "b", "c"]);
  });
  it("moves the canvas only near an edge, at a bounded speed", () => {
    expect(edgePan(400, 0, 800)).toBe(0);
    expect(edgePan(10, 0, 800)).toBeGreaterThan(0);
    expect(edgePan(790, 0, 800)).toBe(-edgePan(10, 0, 800));
    expect(edgePan(-500, 0, 800)).toBe(edgePan(0, 0, 800));
  });
});
