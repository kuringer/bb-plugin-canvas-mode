import { describe, expect, it, onTestFinished, vi } from "vitest";
import * as db from "../server/db";
import { type Artifact, overlaps, type Snapshot, type Trashed } from "../shared/model";
import { type CanvasHost, card as createCard, host } from "./fixture";

const card = (h: CanvasHost, name: string, over = {}) => createCard(h, name, { text: name, w: 300, h: 200, ...over });
const find = (s: Snapshot, id: string): Artifact => {
  const a = s.artifacts.find((x) => x.id === id);
  if (!a) throw new Error(`no ${id}`);
  return a;
};
const group = async (h: CanvasHost, ids: string[], at = {}) => (await h.rpc<{ id: string }>("group", { ids, ...at })).id;

describe("folders", () => {
  it("moving and restoring cards only read unrelated pages for the returned snapshot", async () => {
    const h = await host();
    await h.tool("canvas_mode_create", { name: "Large", html: "x".repeat(600_000) });
    const page = await h.only();
    const ids = [await card(h, "A"), await card(h, "B")];
    const parent = await group(h, []);
    const reads = vi.spyOn(db, "toArtifact");
    onTestFinished(() => reads.mockRestore());
    const pageReads = () => {
      const n = reads.mock.calls.filter(([row]) => row.id === page.id).length;
      reads.mockClear();
      return n;
    };
    await h.rpc("arrange", { items: ids.map((id) => ({ id, parent })) });
    expect.soft(pageReads()).toBe(1);
    await h.rpc("arrange", { items: [{ id: ids[0], parent, x: 10, y: 20 }] });
    expect.soft(pageReads()).toBe(1);
    await h.rpc("remove", { ids });
    expect.soft(pageReads()).toBe(1);
    expect(await h.rpc<Trashed[]>("trash")).toHaveLength(ids.length);
    expect.soft(pageReads()).toBe(0);
    await h.rpc("restore", { ids });
    expect(pageReads()).toBe(1);
  });

  it("cards go in side by side and come back out to the place they had", async () => {
    const h = await host();
    const a = await card(h, "a", { x: 0, y: 0 });
    const b = await card(h, "b", { x: 0, y: 30 });
    const f = await group(h, [a, b]);
    const s = await h.canvas();
    expect(find(s, f)).toMatchObject({ kind: "folder", title: "New folder", parent: null, w: 190, h: 156 });
    expect([find(s, a).parent, find(s, b).parent]).toEqual([f, f]);
    expect(overlaps(find(s, a), find(s, b))).toBe(false);
    const out = await h.rpc<Snapshot>("ungroup", { id: f });
    expect(find(out, b)).toMatchObject({ parent: null, x: 0, y: 30 });
    expect(find(out, a)).toMatchObject({ parent: null, x: 0, y: 0 });
    // The empty folder is no trash, but Undo can bring it back.
    expect(out.trashed).toBe(0);
    await h.rpc("restore", { ids: [f] });
    expect((await h.canvas()).artifacts).toHaveLength(3);
  });

  it("a card created inside a folder cannot be covered by a returning card", async () => {
    const h = await host();
    const parent = await group(h, [], { x: 1200, y: 600 });
    const first = await card(h, "Inside", { in: parent });
    const second = await card(h, "Returning", { x: 0, y: 0 });
    await h.rpc("arrange", { items: [{ id: second, parent }] });
    const out = await h.rpc<Snapshot>("ungroup", { id: parent });
    expect(overlaps(find(out, first), find(out, second))).toBe(false);
  });

  it.each(["fallback", "explicit"])("returning cards respect a batch mate's %s position", async (mode) => {
    const h = await host();
    const a = await card(h, "A", { x: 0, y: 0 });
    const b = await card(h, "B", { x: 340, y: 0 });
    await group(h, [a, b], { x: 1200, y: 600 });
    await card(h, "Blocker", { x: 0, y: 0 });
    const at = mode === "fallback" ? {} : { x: 340, y: 0 };
    const out = await h.rpc<Snapshot>("arrange", { items: [{ id: a, parent: null, ...at }, { id: b, parent: null }] });
    expect(overlaps(find(out, a), find(out, b))).toBe(false);
  });

  it("cards from one row do not end up on each other in the folder", async () => {
    const h = await host();
    const [a, b, c] = [await card(h, "a", { x: 0, y: 0 }), await card(h, "b", { x: 600, y: 0 }), await card(h, "c", { x: 1200, y: 0 })] as const;
    await group(h, [a, b, c]);
    const s = await h.canvas();
    for (const [one, two] of [[a, b], [a, c], [b, c]] as const) expect(overlaps(find(s, one), find(s, two))).toBe(false);
  });

  it("a taken place on the canvas is not covered, an exact one is kept", async () => {
    const h = await host();
    const a = await card(h, "a", { x: 0, y: 0 });
    const f = await group(h, [a], { x: 1000, y: 1000 });
    expect(find(await h.canvas(), f)).toMatchObject({ x: 1000, y: 1000 });
    const c = await card(h, "c", { x: 10, y: 10 });
    const out = await h.rpc<Snapshot>("arrange", { items: [{ id: a, parent: null }] });
    expect(overlaps(find(out, a), find(out, c))).toBe(false);
    const back = await h.rpc<Snapshot>("arrange", { items: [{ id: a, parent: f, x: 7, y: 8 }] });
    expect(find(back, a)).toMatchObject({ parent: f, x: 7, y: 8 });
  });

  it("no folder in a folder, no card in a card, and only a folder takes a name", async () => {
    const h = await host();
    const a = await card(h, "a");
    const f = await group(h, []);
    const g = await group(h, []);
    await expect(h.rpc("arrange", { items: [{ id: g, parent: f }] })).rejects.toThrow(/another folder/);
    await expect(h.rpc("arrange", { items: [{ id: f, parent: a }] })).rejects.toThrow(/not a folder/);
    await expect(h.rpc("rename", { id: a, title: "x" })).rejects.toThrow(/not a folder/);
    expect(find(await h.rpc<Snapshot>("rename", { id: f, title: " Old  ideas " }), f).title).toBe("Old ideas");
    expect((await h.canvas()).artifacts.every((x) => x.parent === null)).toBe(true);
  });
});

describe("trash", () => {
  it("a folder goes and comes back with its cards; the agent hears about it once", async () => {
    const h = await host();
    const a = await card(h, "a");
    const note = await h.rpc<Artifact>("addNote", { text: "mine", x: 0, y: 900 });
    const f = await group(h, [a, note.id]);
    await h.rpc("remove", { ids: [f] });
    const s = await h.canvas();
    expect(s).toMatchObject({ artifacts: [], trashed: 1 });
    expect(await h.rpc<Trashed[]>("trash")).toMatchObject([{ artifact: { id: f }, count: 2, from: null }]);
    const { text } = await h.compose();
    expect(text).toContain(`- ${f} "New folder"`);
    expect(text).not.toContain("mine");
    expect((await h.tool("canvas_mode_update", { id: a, rev: 1, name: "x" })).text).toMatch(/deleted/);
    await h.rpc("restore", { ids: [f] });
    expect((await h.canvas()).artifacts).toHaveLength(3);
  });

  it("a restored card is no longer back when its folder goes to the trash", async () => {
    const h = await host();
    const a = await card(h, "Draft");
    const folder = await group(h, [a]);
    await h.rpc("remove", { ids: [a] });
    await h.rpc("restore", { ids: [a] });
    await h.rpc("remove", { ids: [folder] });
    const { text } = await h.compose();
    expect(text).toContain(`- ${folder} "New folder"`);
    expect(text).not.toContain("Put back on the canvas");
  });

  it("a card returns to its folder, or to the canvas when the folder is gone", async () => {
    const h = await host();
    const a = await card(h, "a");
    const b = await card(h, "b");
    const f = await group(h, [a, b]);
    await h.rpc("remove", { ids: [a] });
    expect(await h.rpc<Trashed[]>("trash")).toMatchObject([{ artifact: { id: a }, from: "New folder" }]);
    await h.rpc("restore", { ids: [a] });
    expect(find(await h.canvas(), a).parent).toBe(f);
    await h.rpc("remove", { ids: [a] });
    await h.rpc("remove", { ids: [f] });
    await h.rpc("restore", { ids: [a] });
    expect((await h.canvas()).artifacts).toMatchObject([{ id: a, parent: null }]);
    // Both at once: the folder first, whatever the order.
    await h.rpc("arrange", { items: [{ id: a, parent: null }] });
    await h.rpc("restore", { ids: [f] });
    await h.rpc("arrange", { items: [{ id: a, parent: f }] });
    await h.rpc("remove", { ids: [a, f] });
    await h.rpc("restore", { ids: [a, f] });
    expect(find(await h.canvas(), a).parent).toBe(f);
  });

  it("empties for good only what is in the trash, a folder with its cards", async () => {
    const h = await host();
    const [a, b, c] = [await card(h, "a"), await card(h, "b"), await card(h, "c")];
    const f = await group(h, [a]);
    await h.rpc("remove", { ids: [f, b] });
    const { snapshot: s } = await h.rpc<{ snapshot: Snapshot }>("purge", { ids: [f, b, c] });
    expect(s).toMatchObject({ artifacts: [{ id: c }], trashed: 0 });
    await expect(h.rpc("restore", { ids: [a] })).rejects.toThrow(/not on this thread/);
  });
});

describe("the agent and folders", () => {
  it("makes a folder, creates into it, moves in and out", async () => {
    const h = await host();
    const made = await h.tool("canvas_mode_create", { name: "Ideas", folder: true });
    const f = /Created: (\w+) \| folder/.exec(made.text)?.[1] ?? "";
    const a = await card(h, "a", { in: f });
    expect(find(await h.canvas(), a).parent).toBe(f);
    expect((await h.tool("canvas_mode_read", {})).text).toContain(`in folder ${f}`);
    await h.tool("canvas_mode_move", { items: [{ id: a, in: "canvas" }] });
    expect(find(await h.canvas(), a).parent).toBeNull();
    const b = await card(h, "b", { in: f, x: 0, y: 0 });
    // Same coordinates on another surface are no overlap.
    expect((await h.tool("canvas_mode_create", { name: "c", text: "c", x: 0, y: 1000, in: f })).text).not.toContain("overlaps");
    expect((await h.tool("canvas_mode_move", { items: [{ id: b, in: "canvas" }, { id: "nope", x: 1 }] })).error).toBe(true);
    expect(find(await h.canvas(), b).parent).toBe(f);
    expect((await h.tool("canvas_mode_create", { name: "x", text: "x", in: a })).text).toMatch(/not a folder/);
    expect((await h.tool("canvas_mode_create", { name: "x", folder: true, in: f })).error).toBe(true);
  });

  it("places cards at their final size and rolls back a move with a bad destination", async () => {
    const h = await host();
    const parent = await group(h, [], { x: 1800, y: 0 });
    const a = await card(h, "A", { x: 0, y: 0 });
    const b = await card(h, "B", { x: 340, y: 0 });
    const before = await h.canvas();
    const move = (to: string) => h.tool("canvas_mode_move", { items: [
      { id: a, in: parent, w: 800, h: 600 }, { id: b, in: to, w: 800, h: 600 },
    ] });
    expect((await move(a)).error).toBe(true);
    expect(await h.canvas()).toEqual(before);
    expect((await move(parent)).error).toBe(false);
    const out = await h.canvas();
    for (const id of [a, b]) expect(find(out, id)).toMatchObject({ parent, w: 800, h: 600 });
    expect(overlaps(find(out, a), find(out, b))).toBe(false);
  });

  it.each(["resize", "transfer"])("an automatic %s keeps the user's placement marker", async (mode) => {
    const h = await host();
    const id = await card(h, "A");
    const parent = await group(h, []);
    await h.rpc("layout", { items: [{ id, x: 500, y: 60 }] });
    const item = mode === "resize" ? { id, h: 300 } : { id, in: parent };
    const result = await h.tool("canvas_mode_move", { items: [item] });
    expect(result.text).toContain("placed by the user");
    expect(find(await h.canvas(), id)).toMatchObject(mode === "resize" ? { x: 500, y: 60, h: 300 } : { parent });
    await h.tool("canvas_mode_move", { items: [{ id, x: 42 }] });
    expect(find(await h.canvas(), id)).toMatchObject({ x: 42, placedBy: "agent" });
  });

  it("learns which folder the user looks into and what a selected one holds", async () => {
    const h = await host();
    const a = await card(h, "Plan");
    const f = await group(h, [a]);
    const { text } = await h.compose([f], f);
    expect(text).toContain(`inside the folder ${f}`);
    expect(text).toContain(`inside: ${a} "Plan"`);
    expect((await h.compose([], null)).text).not.toContain("inside the folder");
  });
});

describe("what the review found", () => {
  const noteInFolder = async (h: CanvasHost) => {
    const { id } = await h.rpc<{ id: string }>("group", { ids: [] });
    await h.rpc("addNote", { text: "MY WORDS", x: 0, y: 0, parent: id });
    return id;
  };
  it("a note reaches the agent although the agent deleted its folder", async () => {
    const h = await host();
    await h.tool("canvas_mode_delete", { ids: [await noteInFolder(h)] });
    expect((await h.compose()).text).toContain("MY WORDS");
  });
  it("a note that went to the trash with its folder is told after the folder is back", async () => {
    const h = await host();
    const id = await noteInFolder(h);
    await h.rpc("remove", { ids: [id] });
    const first = await h.compose();
    expect(first.text).not.toContain("MY WORDS");
    await h.rpc("sent", { version: first.version, selected: [], sequence: 1 });
    await h.rpc("restore", { ids: [id] });
    expect((await h.compose()).text).toContain("MY WORDS");
  });
  it("empties a trash with more than 200 cards and says what is gone, cards of folders too", async () => {
    const h = await host();
    const inside = await noteInFolder(h);
    const ids = [inside];
    for (let i = 0; i < 201; i++) ids.push((await h.rpc<Artifact>("addNote", { text: `n${i}`, x: i * 300, y: 0 })).id);
    await h.rpc("remove", { ids });
    const out = await h.rpc<{ ids: string[]; snapshot: Snapshot }>("purge", { ids });
    expect(out.ids).toHaveLength(203);
    expect(out.snapshot.trashed).toBe(0);
  });
  it("a card the user drops on another surface counts as placed by the user", async () => {
    const h = await host();
    const a = await card(h, "a", { x: 0, y: 0 });
    await group(h, [a]);
    expect(find(await h.canvas(), a).placedBy).toBe("agent");
    await h.rpc("arrange", { items: [{ id: a, parent: null, x: 900, y: 900 }] });
    expect(find(await h.canvas(), a)).toMatchObject({ x: 900, placedBy: "user" });
  });
  it("moves 300 cards into a folder without blocking the server or covering one with another", async () => {
    const h = await host();
    const ids: string[] = [];
    for (let i = 0; i < 300; i++) ids.push((await h.rpc<Artifact>("addNote", { text: "n".repeat(1 + (i % 7) * 60), x: i * 300, y: 0 })).id);
    const f = await group(h, []);
    const from = performance.now();
    const s = await h.rpc<Snapshot>("arrange", { items: ids.map((id) => ({ id, parent: f })) });
    expect(performance.now() - from).toBeLessThan(3000);
    const inside = s.artifacts.filter((a) => a.parent === f);
    expect(inside).toHaveLength(300);
    expect(inside.some((a, i) => inside.slice(i + 1).some((b) => overlaps(a, b)))).toBe(false);
  });
});
