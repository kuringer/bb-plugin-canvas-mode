import { describe, expect, it } from "vitest";
import { ticksFor } from "../app/Chart";
import { mergeNodes } from "../app/nodes";
import { type Artifact, GAP, overlaps, placeFree } from "../shared/model";
import { CSP, drawnDoc, drawsItself, sandboxDoc, stillDoc } from "../shared/sandbox";

const art = (id: string, over: Partial<Artifact> = {}): Artifact => ({ id, kind: "text", title: id, parent: null, content: "a", rev: 1, n: 1, kept: 0, x: 0, y: 0, w: 300, h: 200, placedBy: "agent", createdBy: "agent", writtenBy: "agent", ...over });
const snap = (...artifacts: Artifact[]) => ({ version: 1, artifacts, links: [], working: [], comments: [], trashed: 0, canvas: "t" });

describe("mergeNodes", () => {
  const free = new Set<string>();
  it("a held card keeps the user's place and takes the new content", () => {
    const [n] = mergeNodes([], snap(art("a")), free);
    if (!n) throw new Error("no node");
    const dragged = { ...n, position: { x: 90, y: 90 }, selected: true };
    const [after] = mergeNodes([dragged], snap(art("a", { rev: 2, content: "b", x: 5 })), new Set(["a"]));
    expect(after).toMatchObject({ position: { x: 90, y: 90 }, selected: true, data: { artifact: { content: "b" } } });
  });
  it("an unchanged card stays the same object, a moved one keeps its data object", () => {
    const first = mergeNodes([], snap(art("a"), art("b")), free);
    const next = mergeNodes(first, snap(art("a"), art("b", { x: 50 })), free);
    expect(next[0]).toBe(first[0]);
    expect(next[1]?.data).toBe(first[1]?.data);
    expect(next[1]?.position).toEqual({ x: 50, y: 0 });
  });
  it("a deleted card goes away even when held", () => {
    expect(mergeNodes(mergeNodes([], snap(art("a")), free), snap(), new Set(["a"]))).toEqual([]);
  });
});

it("placeFree never covers anything and keeps the gap", () => {
  const taken: Artifact[] = [];
  for (let i = 0; i < 12; i++) {
    const size = { w: 300 + (i % 3) * 200, h: 200 + (i % 4) * 90 };
    const at = placeFree(taken, size);
    expect(taken.some((t) => overlaps({ ...at, ...size }, t, GAP - 1))).toBe(false);
    taken.push(art(String(i), { ...at, ...size }));
  }
});

it("chart ticks cover the values, contain 0 and are round", () => {
  expect(ticksFor([12, 47, 92])).toEqual([0, 25, 50, 75, 100]);
  expect(ticksFor([-3, 5])).toContain(0);
  expect(ticksFor([0])).toContain(0);
  // So small that the power of 10 is 0: the step must not be.
  expect(ticksFor([5e-324, -5e-324])).toContain(0);
  for (const v of [[0.013, 0.02], [-40, -10], [1_380_435]]) {
    const t = ticksFor(v);
    expect(Math.min(...t)).toBeLessThanOrEqual(Math.min(...v));
    expect(Math.max(...t)).toBeGreaterThanOrEqual(Math.max(...v));
  }
});

it("rows of comments without a doctype (WordPress export) do not freeze the canvas", () => {
  const page = "<!-- /wp:paragraph -->\n<!-- wp:paragraph -->".repeat(2000);
  const at = performance.now();
  expect(sandboxDoc(page)).toContain("wp:paragraph");
  expect(performance.now() - at).toBeLessThan(500);
});

it("a preview runs scripts only of a page that draws itself, and never without the shut network", () => {
  expect(drawsItself("<h1>script</h1>")).toBe(false);
  expect(drawsItself("<SCRIPT>draw()</SCRIPT>")).toBe(true);
  expect(drawsItself("<body onload=draw()>")).toBe(true);
  expect(drawsItself("<style>@keyframes in{}</style>")).toBe(true);
  expect(stillDoc("<p>")).toContain('<iframe sandbox="" ');
  expect(drawnDoc("<p>")).toContain('<iframe sandbox="allow-scripts" ');
  expect(drawnDoc("<p>")).toContain(CSP);
});

it("sandboxDoc cannot be escaped by the page and keeps the network shut", () => {
  const doc = sandboxDoc('"></iframe><script>parent.x=1</script>&quot;');
  expect(doc.match(/<\/iframe>/g)).toHaveLength(2);
  expect(doc).toContain('&quot;></iframe><script>parent.x=1</script>&amp;quot;"');
  expect(sandboxDoc("<!-- a -->\n<!DOCTYPE html><p>")).toMatch(/srcdoc="<!-- a -->\n<!DOCTYPE html><script>[^<]*RTCPeerConnection/);
  expect(doc).not.toContain("allow-same-origin");
  expect(CSP).toMatch(/default-src 'none'.*frame-src 'none'.*form-action 'none'/);
});
