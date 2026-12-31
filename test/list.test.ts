import { expect, it } from "vitest";
import type { Listed } from "../shared/model";
import { type CanvasHost, card, host, T } from "./fixture";

const list = (h: CanvasHost) => h.rpc<Listed[]>("list");
const make = async (h: CanvasHost, threadId: string, name: string, input: object = { text: name }) => {
  const { text } = await h.tool("canvas_mode_create", { name, ...input }, threadId);
  return /^Created: (\w+)/.exec(text)?.[1] ?? "";
};
const changedAt = (h: CanvasHost, id: string, at: number) => h.db.prepare("UPDATE artifacts SET updated_at = ? WHERE id = ?").run(at, id);

it("lists every canvas, the last changed first, also of a thread in the archive", async () => {
  const h = await host();
  h.threads.set("thr_a", { title: "Alpha" });
  h.threads.set("thr_b", { title: "Beta", archivedAt: 5 });
  changedAt(h, await make(h, "thr_a", "Plan"), 100);
  changedAt(h, await make(h, "thr_b", "Map"), 300);
  changedAt(h, await make(h, "thr_b", "Budget"), 200);
  const all = await list(h);
  expect(all.map(({ title, archived, at, cards }) => ({ title, archived, at, cards: cards.map((c) => c.name) }))).toEqual([
    { title: "Beta", archived: true, at: 300, cards: ["Map", "Budget"] },
    { title: "Alpha", archived: false, at: 100, cards: ["Plan"] },
  ]);
});

it("leaves out a canvas without cards: empty, all in the trash, only a folder", async () => {
  const h = await host();
  h.threads.set(T, { title: "Mine" });
  await h.rpc("open");
  expect(await list(h)).toEqual([]);
  const a = await card(h, "A");
  expect(await list(h)).toHaveLength(1);
  const { id } = await h.rpc<{ id: string }>("group", { ids: [a] });
  expect((await list(h))[0]?.cards).toEqual([{ id: a, name: "A" }]);
  await h.rpc("remove", { ids: [id] });
  expect(await list(h)).toEqual([]);
  await h.rpc("restore", { ids: [id] });
  await h.rpc("remove", { ids: [a] });
  expect(await list(h)).toEqual([]);
});

it("sends names and no contents, a note is called by its first words", async () => {
  const h = await host();
  h.threads.set(T, { title: "Mine" });
  await card(h, "Page", { html: `<p>${"secret ".repeat(5000)}</p>` });
  await card(h, "x", { note: `Buy milk\n${"and more ".repeat(500)}` });
  const all = await list(h);
  expect(all[0]?.cards.map((c) => c.name).sort()).toEqual(["Buy milk", "Page"]);
  expect(JSON.stringify(all).length).toBeLessThan(500);
});

it("shows at most 3 cards of a canvas as its picture, pages before words and notes last", async () => {
  const h = await host();
  const note = await card(h, "Note", { note: "Words" });
  const a = await card(h, "A");
  changedAt(h, note, 9e12);
  expect((await list(h))[0]?.covers).toEqual([{ id: a, rev: 1 }, { id: note, rev: 1 }]);
  const page = await card(h, "Page", { html: "<p>Hi</p>" });
  changedAt(h, page, 1);
  await card(h, "B");
  const { covers } = (await list(h))[0] as Listed;
  expect(covers).toHaveLength(3);
  expect(covers[0]?.id).toBe(page);
  expect(covers.map((c) => c.id)).not.toContain(note);
});

it("a thread bb does not know stays in the list without a title, one without a name has one", async () => {
  const h = await host();
  await make(h, "thr_gone", "Left behind");
  await make(h, "thr_plain", "Card");
  h.threads.set("thr_plain", { title: " " });
  const titles = Object.fromEntries((await list(h)).map((c) => [c.threadId, c.title]));
  expect(titles).toEqual({ thr_gone: null, thr_plain: "Untitled thread" });
});

it("asks bb in parts: it takes 200 threads at once", async () => {
  const h = await host();
  await make(h, "thr_0", "Card");
  for (let i = 1; i <= 200; i++) h.db.prepare("INSERT INTO artifacts (id, thread_id, kind, title, content, x, y, w, h, placed_by, created_by, created_at, updated_at) VALUES (?, ?, 'text', 'T', '', 0, 0, 9, 9, 'agent', 'agent', 1, 1)").run(`i${i}`, `thr_${i}`);
  for (let i = 0; i <= 200; i++) h.threads.set(`thr_${i}`, { title: `Thread ${i}` });
  const all = await list(h);
  expect(all).toHaveLength(201);
  expect(all.every((c) => c.title?.startsWith("Thread"))).toBe(true);
});

it("without an answer from bb it fails, it does not call the threads lost", async () => {
  const h = await host();
  await card(h, "A");
  h.turns.silent = true;
  await expect(list(h)).rejects.toThrow();
});

it("is read again after a change, a move to the archive and back", async () => {
  const h = await host();
  const told = h.harness.inspection.experimental_rpcInvalidations;
  const news = async (work: () => Promise<unknown>) => { const before = told.length; await work(); return told.slice(before).flat().includes("list"); };
  expect(await news(() => card(h, "A"))).toBe(true);
  for (const event of ["thread.archived", "thread.unarchived", "thread.deleted"] as const) {
    expect(await news(() => h.harness.behavior.emitThreadEvent(event, { thread: { id: T } } as never))).toBe(true);
  }
  expect(await list(h)).toEqual([]);
});
