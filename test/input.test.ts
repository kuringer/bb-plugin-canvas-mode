import { describe, expect, it } from "vitest";
import { MAX_ZOOM, MIN_ZOOM, scrollCard, wheelDelta, wheelOwner, zoomAt } from "../app/useWheel";

const area = { width: 900, height: 600 };
const event = { deltaMode: 0, deltaX: 0, deltaY: 3, shiftKey: false, ctrlKey: false };
const scroll = { scrollTop: 0, scrollLeft: 0, scrollWidth: 200, clientWidth: 200, scrollHeight: 350, clientHeight: 100 };

describe("wheel input", () => {
  it("only picks a scroll owner on the first non-empty event after a pause", () => {
    const pan = { x: 0, y: 1 };
    expect(wheelOwner({ x: 0, y: 0 }, Infinity, false)).toBe("ignore");
    expect(wheelOwner(pan, Infinity, false)).toBe("pick");
    expect(wheelOwner(pan, 149, false)).toBe("keep");
    expect(wheelOwner(pan, 150, false)).toBe("pick");
    expect(wheelOwner(pan, 500, true)).toBe("canvas");
    expect(wheelOwner({ scale: 1.1 }, 10, false)).toBe("canvas");
  });

  it("uses screen pixels, lines or pages, including diagonals and already shifted events", () => {
    expect(wheelDelta({ ...event, deltaX: -0.5 }, area)).toEqual({ x: -0.5, y: 3 });
    expect(wheelDelta({ ...event, deltaMode: 1, deltaX: 1 }, area)).toEqual({ x: 16, y: 48 });
    expect(wheelDelta({ ...event, deltaMode: 2, deltaX: 1, deltaY: -1 }, area)).toEqual({ x: 900, y: -600 });
    expect(wheelDelta({ ...event, shiftKey: true }, area)).toEqual({ x: 3, y: 0 });
    expect(wheelDelta({ ...event, shiftKey: true, deltaX: 3, deltaY: 0 }, area)).toEqual({ x: 3, y: 0 });
    expect(wheelDelta({ ...event, deltaY: 200 }, area)).toEqual({ x: 0, y: 200 });
  });

  it("bounds each notch and preserves small pinch deltas", () => {
    const scale = (deltaY: number, deltaMode = 0) => {
      const delta = wheelDelta({ ...event, ctrlKey: true, deltaY, deltaMode }, area);
      if (!("scale" in delta)) throw Error("not zooming");
      return delta.scale;
    };
    expect(scale(-100)).toBeGreaterThan(1.1);
    expect(scale(-100)).toBeLessThan(1.25);
    expect(scale(-3, 1)).toBe(scale(-100));
    expect(scale(1, 2) * scale(-100)).toBeCloseTo(1);
    expect(scale(-0.25)).toBeGreaterThan(1);
    expect(scale(-0.25)).toBeLessThan(scale(-1));
    expect(wheelDelta({ ...event, deltaY: -100 }, area, true)).toEqual({ scale: scale(-100) });
  });

  it("only lets the sole selected card take the dominant axis when there is room", () => {
    const down = { x: 1, y: 5 };
    expect(scrollCard(scroll, down, false)).toBe(false);
    expect(scrollCard(scroll, down, true)).toBe(true);
    expect(scrollCard(scroll, { x: 5, y: 1 }, true)).toBe(false);
    expect(scrollCard(scroll, { x: 0, y: -1 }, true)).toBe(false);
    expect(scrollCard({ ...scroll, scrollTop: 250 }, down, true)).toBe(false);
    expect(scrollCard({ ...scroll, scrollHeight: 100 }, down, true)).toBe(false);
    expect(scrollCard({ ...scroll, scrollWidth: 500 }, { x: 5, y: 0 }, true)).toBe(true);
  });

  it("uses the clamped zoom when keeping the cursor fixed", () => {
    const v = { x: -15, y: 40, zoom: 0.6 }, at = { x: 110, y: 250 };
    for (const [factor, expected] of [[10, MAX_ZOOM], [0.01, MIN_ZOOM]] as const) {
      const next = zoomAt(v, at, factor);
      expect(next.zoom).toBe(expected);
      for (const k of ["x", "y"] as const) expect((at[k] - next[k]) / next.zoom).toBeCloseTo((at[k] - v[k]) / v.zoom);
    }
  });
});
