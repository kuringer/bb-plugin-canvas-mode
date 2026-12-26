import { afterEach, describe, expect, it, vi } from "vitest";
import { type LastView, placeNow, readLast, saveLast } from "../app/lastView";
import type { Artifact } from "../shared/model";

const art = (id: string, over: Partial<Artifact> = {}): Artifact => ({ id, kind: "text", title: id, parent: null, content: "a", rev: 1, n: 1, kept: 0, x: 0, y: 0, w: 300, h: 200, placedBy: "agent", createdBy: "agent", writtenBy: "agent", ...over });
const size = { w: 1000, h: 600 };
const left = (over: Partial<LastView> = {}): LastView => ({ folder: null, full: null, view: { x: 100, y: 50, zoom: 1 }, canvas: null, cards: ["a"], ...over });

describe("placeNow", () => {
  it("the same window gives the same view", () => {
    expect(placeNow(left(), [art("a")], size)).toEqual({ folder: null, full: null, view: { x: 100, y: 50, zoom: 1 }, canvas: null });
  });
  it("another window does not move the view: bb's bars load after the canvas", () => {
    expect(placeNow(left(), [art("a")], { w: 800, h: 640 })?.view).toEqual(left().view);
    expect(placeNow(left(), [art("a")], { w: 90, h: 640 })).toBeNull();
  });
  it("a place where no card is left is not a place", () => {
    expect(placeNow(left(), [art("a", { x: 5000 })], size)).toBeNull();
    expect(placeNow(left(), [art("a", { parent: "box" })], size)).toBeNull();
    expect(placeNow(left(), [], size)).toBeNull();
  });
  it("an open folder and a card in the full view stay open also when the view shows no card", () => {
    const box = art("box", { kind: "folder", x: 9000 });
    expect(placeNow(left({ folder: "box" }), [box], size)).toMatchObject({ folder: "box", view: left().view });
    expect(placeNow(left({ folder: "box" }), [box, art("a", { parent: "box", x: 5000 })], size)).toMatchObject({ folder: "box", view: null });
    expect(placeNow(left({ full: "a" }), [art("a", { x: 5000 })], size)).toMatchObject({ full: "a", view: null });
  });
  it("a folder that is gone gives the canvas under it", () => {
    const last = left({ folder: "box", canvas: { x: 10, y: 20, zoom: 0.5 } });
    const inBox = art("a", { parent: "box" });
    expect(placeNow(last, [art("box", { kind: "folder" }), inBox], size)).toMatchObject({ folder: "box", view: last.view, canvas: last.canvas });
    expect(placeNow(last, [art("a")], size)).toMatchObject({ folder: null, view: last.canvas });
    expect(placeNow(left({ folder: "box" }), [art("a")], size)).toBeNull();
  });
  it("a card in the full view that is gone or moved away leaves only the view", () => {
    expect(placeNow(left({ full: "a" }), [art("a")], size)?.full).toBe("a");
    expect(placeNow(left({ full: "b" }), [art("a")], size)).toMatchObject({ full: null, folder: null });
    expect(placeNow(left({ full: "b" }), [art("a"), art("b", { parent: "box" })], size)?.full).toBeNull();
  });
});

describe("the places in the browser", () => {
  afterEach(() => vi.unstubAllGlobals());
  const browser = (saved?: string) => {
    let value = saved ?? null;
    vi.stubGlobal("localStorage", { getItem: () => value, setItem: (_: string, v: string) => { value = v; } });
  };
  it("keeps the last 200 threads, one place for each", () => {
    browser();
    for (let i = 0; i < 201; i++) saveLast(`t${i}`, left());
    expect(readLast("t0")).toBeNull();
    expect(readLast("t1")).not.toBeNull();
    saveLast("t1", left({ folder: "box" }));
    saveLast("new", left());
    expect(readLast("t1")?.folder).toBe("box");
    expect(readLast("t2")).toBeNull();
  });
  it("broken or missing storage is an empty one", () => {
    browser("{oops");
    expect(readLast("a")).toBeNull();
    vi.stubGlobal("localStorage", undefined);
    expect(readLast("a")).toBeNull();
    expect(() => saveLast("a", left())).not.toThrow();
  });
  it("a broken entry is dropped, the others stay", () => {
    const bad = [null, "a", ["a"], ["a", null], ["a", { ...left(), view: { x: null, y: 0, zoom: 1 } }], ["a", { ...left(), view: { x: 0, y: 0, zoom: 0 } }], ["a", { ...left(), cards: undefined }], ["a", { ...left(), folder: 1 }]];
    browser(JSON.stringify([...bad, ["b", left()]]));
    expect(readLast("a")).toBeNull();
    expect(readLast("b")).toEqual(left());
    saveLast("a", left({ folder: "box" }));
    expect(readLast("a")?.folder).toBe("box");
  });
});
