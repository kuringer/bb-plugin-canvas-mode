import { expect, it } from "vitest";
import { COMMENT_COUNT } from "../shared/comments";
import type { Shareable, Turn } from "../shared/model";
import { card, draft, host, T } from "./fixture";
import { compose, gone, leave, line, make, NEW, names, see, share, THIRD, told } from "./sharing";

it("both threads have the same cards, and a change in one is there in the other", async () => {
  const h = await host();
  const id = await card(h, "Plan");
  const joined = await share(h);
  expect(joined).toMatchObject({ canvas: T, others: [T], artifacts: [{ id, title: "Plan" }] });
  expect(await see(h, T)).toMatchObject({ canvas: T, others: [NEW] });
  await h.tool("canvas_mode_update", { id, rev: 1, text: "Better" }, NEW);
  await make(h, NEW, "Map");
  expect((await see(h, T)).artifacts).toMatchObject([{ content: "Better", rev: 2 }, { title: "Map" }]);
  // The first agent has read an older revision: it must read again, nothing is overwritten.
  expect(await h.tool("canvas_mode_update", { id, rev: 1, text: "Mine" }, T)).toMatchObject({ error: true });
  expect(await h.rpc<Record<string, number>>("counts", { keys: [T, NEW] })).toEqual({ [T]: 2, [NEW]: 2 });
});

it("cards, folders, arrows and the trash of a thread that joins go under those already there", async () => {
  const h = await host();
  const plan = await card(h, "Plan");
  const [a, b, c] = [await make(h, NEW, "A"), await make(h, NEW, "B"), await make(h, NEW, "C")];
  await h.rpc("link", { threadId: NEW, links: [{ from: a, to: b, label: "then" }] });
  const { id: folder } = await h.rpc<{ id: string }>("group", { threadId: NEW, ids: [b] });
  await h.rpc("remove", { threadId: NEW, ids: [c] });
  const before = (await see(h, NEW)).artifacts;
  const all = await share(h);
  expect(all).toMatchObject({ trashed: 1, links: [{ from: a, to: b, label: "then" }] });
  const at = (id: string, list = all.artifacts) => list.find((x) => x.id === id) ?? expect.fail(id);
  const bottom = at(plan).y + at(plan).h;
  expect(at(a).y).toBeGreaterThan(bottom);
  expect(at(folder).y).toBeGreaterThan(bottom);
  // They keep their places to one another, and inside the folder nothing moves.
  expect(at(folder).x - at(a).x).toBe(at(folder, before).x - at(a, before).x);
  expect(at(folder).y - at(a).y).toBe(at(folder, before).y - at(a, before).y);
  expect(at(b)).toMatchObject({ parent: folder, x: at(b, before).x, y: at(b, before).y });
  await h.rpc("restore", { ids: [c] });
  expect(await names(h, T)).toContain("C");
});

it("each agent is told what the user did since its own last message, also deletions emptied from the trash", async () => {
  const h = await host();
  const id = await card(h, "Plan");
  await share(h);
  expect(await told(h, NEW)).toContain("Agents of other threads work on this canvas too");
  await told(h, T);
  await h.rpc("addNote", { threadId: NEW, text: "Use blue", x: 0, y: 900 });
  await h.rpc("remove", { threadId: NEW, ids: [id] });
  await h.rpc("purge", { threadId: NEW, ids: [id] });
  for (const thread of [NEW, T]) {
    const text = await told(h, thread);
    expect(text).toContain("Use blue");
    expect(text).toContain(`Deleted by the user (do not create them again):\n- ${id}`);
    expect(await told(h, thread)).not.toMatch(/Use blue|Deleted/);
  }
  expect(h.rows("SELECT * FROM pending_deletions")).toEqual([]);
});

it("a note the joining agent has not heard of is told to both, an old one to nobody again", async () => {
  const h = await host();
  await card(h, "Plan");
  await h.rpc("addNote", { threadId: NEW, text: "Old words", x: 0, y: 0 });
  await told(h, NEW);
  await h.rpc("addNote", { threadId: NEW, text: "Fresh words", x: 0, y: 200 });
  await share(h);
  for (const thread of [NEW, T]) {
    const text = await told(h, thread);
    expect(text).toContain("Fresh words");
    expect(text).not.toContain("Old words");
  }
});

it("tells each agent of an arrow once, and nobody of one an agent drew", async () => {
  const h = await host();
  const [a, b, c] = [await card(h, "A"), await card(h, "B"), await card(h, "C")];
  await h.rpc("link", { links: [{ from: a, to: b, label: "old" }] });
  await share(h);
  // It was there before the thread came.
  expect(await told(h, NEW)).not.toContain("Arrows");
  expect(await told(h, T)).toContain(`${a} -> ${b}`);
  await h.rpc("link", { threadId: NEW, links: [{ from: b, to: c, label: "new" }] });
  await h.tool("canvas_mode_link", { items: [{ from: a, to: c, label: "mine" }] }, T);
  for (const thread of [NEW, T]) {
    const text = await told(h, thread);
    expect(text).toContain(`${b} -> ${c}`);
    expect(text).not.toContain(`${a} -> ${c}`);
    expect(await told(h, thread)).not.toContain("Arrows");
  }
});

it("comments belong to the talk with 1 agent, and only its own change proves them", async () => {
  const h = await host({ status: "active" });
  const id = await card(h, "Here");
  await share(h);
  await h.rpc("putComment", { threadId: NEW, draft: draft(id) });
  expect((await see(h, T)).comments).toEqual([]);
  const { version, comments } = await compose(h, NEW);
  await h.rpc("sent", { threadId: NEW, version, comments, selected: [] });
  expect((await see(h, T)).working).toEqual([id]);
  await h.tool("canvas_mode_update", { id, rev: 1, text: "By the other one" }, T);
  await h.idle(NEW);
  expect((await see(h, NEW)).comments).toMatchObject([{ state: "draft" }]);
});

it("the chat shows only what the agent of that thread made", async () => {
  const h = await host();
  const plan = await card(h, "Plan");
  await share(h);
  const map = await make(h, NEW, "Map");
  await h.tool("canvas_mode_update", { id: plan, rev: 1, text: "Better" }, NEW);
  const turns = async (threadId: string) => (await h.rpc<Turn[]>("turns", { threadId })).flatMap((t) => t.cards.map((c) => [c.id, c.isNew]));
  expect(await turns(T)).toEqual([[plan, true]]);
  const made = await turns(NEW);
  expect(made).toHaveLength(2);
  expect(made).toEqual(expect.arrayContaining([[map, true], [plan, false]]));
});

it("an arrow the user drew before the thread joined is news for every agent", async () => {
  const h = await host();
  await make(h, T, "Plan");
  const [from, to, other] = [await make(h, NEW, "A"), await make(h, NEW, "B"), await make(h, NEW, "C")];
  await h.tool("canvas_mode_link", { items: [{ from, to: other, label: "by the agent" }] }, NEW);
  await h.rpc("link", { threadId: NEW, links: [{ from, to, label: "by the user" }] });
  await share(h);
  for (const id of [T, NEW]) {
    const text = await told(h, id);
    expect(text).toContain("by the user");
    expect(text).not.toContain("by the agent");
  }
});

it("joining marks only the cards that came as seen", async () => {
  const h = await host();
  const news = () => h.rpc<Record<string, { state: string }>>("news", { threadId: T });
  await news();
  await new Promise((next) => setTimeout(next, 3));
  const there = await make(h, T, "There");
  const came = await make(h, NEW, "Came");
  await share(h);
  const now = await news();
  expect([now[there]?.state, now[came]?.state]).toEqual(["new", "seen"]);
});

it("goes only to the canvas the user saw in the list", async () => {
  const h = await host();
  for (const id of [T, THIRD, "thr_other"]) h.threads.set(id, { title: id });
  await make(h, NEW, "Own work");
  await make(h, T, "Meant");
  await make(h, THIRD, "Unrelated");
  await share(h, "thr_other", T);
  const offers = await h.rpc<Shareable[]>("shareable", { threadId: NEW });
  const picked = offers.find((o) => o.canvas === T)?.threadId ?? "";
  const go = { threadId: NEW, withId: picked, canvas: NEW, to: T, moves: true };
  await share(h, picked, THIRD);
  await expect(h.rpc("share", go)).rejects.toThrow("another canvas");
  expect(await names(h, NEW)).toEqual(["Own work"]);
  expect(await names(h, THIRD)).toEqual(["Unrelated"]);
  await h.rpc("share", { ...go, to: THIRD });
  expect(await names(h, NEW)).toHaveLength(2);
});

it("words typed in a note are saved where the note is, also after another window left the canvas", async () => {
  const h = await host();
  const id = await make(h, T, "Note", { note: "Old words" });
  await make(h, THIRD, "Third");
  await share(h);
  await leave(h, NEW);
  await h.rpc("saveNote", { threadId: NEW, id, baseRev: 1, text: "Still in the editor" });
  expect((await see(h, T)).artifacts).toMatchObject([{ id, content: "Still in the editor" }]);
  expect((await see(h, NEW)).artifacts).toHaveLength(0);
  // The others took it further meanwhile.
  await share(h, T, THIRD);
  await h.rpc("saveNote", { threadId: NEW, id, baseRev: 2, text: "And later" });
  expect((await see(h, THIRD)).artifacts.find((a) => a.id === id)?.content).toBe("And later");
});

it("an agent that comes back hears what the user did there since its last message, and nothing else", async () => {
  const h = await host();
  const [a, b, c] = [await make(h, T, "A"), await make(h, T, "B"), await make(h, T, "C")];
  await share(h);
  await h.rpc("addNote", { threadId: T, text: "Known note", x: 0, y: 0 });
  await h.rpc("link", { threadId: T, links: [{ from: a, to: b, label: "Known arrow" }] });
  expect(await told(h, NEW)).toContain("Known note");
  await h.rpc("addNote", { threadId: T, text: "Unread note", x: 0, y: 0 });
  await leave(h, NEW);
  await make(h, NEW, "Made while away");
  await h.rpc("link", { threadId: T, links: [{ from: b, to: c, label: "Unread arrow" }] });
  await h.tool("canvas_mode_link", { items: [{ from: a, to: c, label: "Arrow of the other agent" }] }, T);
  await told(h, T);
  await share(h);
  const text = await told(h, NEW);
  expect(text).toContain("Unread note");
  expect(text).toContain("Unread arrow");
  expect(text).not.toMatch(/Known note|Known arrow|Arrow of the other agent/);
  const next = await told(h, NEW);
  expect(next).not.toMatch(/Unread/);
  expect(await told(h, T)).not.toMatch(/Unread|Known/);
});

it("a card that comes back does not put another thread over the limit of comments", async () => {
  const h = await host();
  const [hidden, live] = [await make(h, T, "Hidden"), await make(h, T, "Live")];
  await share(h);
  await h.rpc("putComment", { threadId: NEW, draft: draft(hidden) });
  await h.rpc("remove", { threadId: T, ids: [hidden] });
  for (let i = 0; i < COMMENT_COUNT; i++) await h.rpc("putComment", { threadId: NEW, draft: draft(live, `Comment ${i}`) });
  await expect(h.rpc("restore", { threadId: T, ids: [hidden] })).rejects.toThrow("at most");
  expect(await names(h, T)).toEqual(["Live"]);
});

it("a deleted thread stays deleted after a reload, its canvas belongs to the others", async () => {
  const h = await host();
  await make(h, T, "Work");
  await share(h);
  await gone(h, T);
  await h.reload();
  await h.dispatch("start-turn", THIRD, line(`@canvas:${T}`));
  expect((await see(h, THIRD)).artifacts).toHaveLength(0);
  expect((await see(h, NEW)).others).toBeUndefined();
  expect(await names(h, NEW)).toEqual(["Work"]);
});

it("the change of another agent does not finish a comment whose agent took its own change back", async () => {
  const h = await host({ status: "active" });
  const id = await make(h, T, "Card", { text: "Original" });
  await share(h);
  await h.rpc("putComment", { threadId: NEW, draft: draft(id) });
  await told(h, NEW);
  const write = (thread: string, rev: number, text: string) => h.tool("canvas_mode_update", { id, rev, text }, thread);
  await write(NEW, 1, "Temporary");
  await write(NEW, 2, "Original");
  await write(T, 3, "By the other agent");
  await h.idle(NEW);
  expect((await see(h, NEW)).comments).toMatchObject([{ state: "draft", changed: false }]);
});

it("who comes back gets no words of an agent as the user's, and the arrows a third thread brought", async () => {
  const h = await host();
  const [a, b] = [await make(h, T, "A"), await make(h, T, "B")];
  await share(h);
  await told(h, NEW);
  await leave(h, NEW);
  await h.rpc("link", { threadId: T, links: [{ from: a, to: b, label: "User words" }] });
  await h.tool("canvas_mode_link", { items: [{ from: a, to: b, label: "Agent words" }] }, T);
  const [c, d] = [await make(h, THIRD, "C"), await make(h, THIRD, "D")];
  await h.rpc("link", { threadId: THIRD, links: [{ from: c, to: d, label: "Brought along" }] });
  await share(h, THIRD, T);
  await share(h);
  const text = await told(h, NEW);
  expect(text).toContain("Brought along");
  expect(text).not.toContain("Agent words");
});

it("a message about the canvas before, delivered late, does not hide news of this one", async () => {
  const h = await host();
  await make(h, T, "Keep");
  await share(h);
  await told(h, NEW);
  await leave(h, NEW);
  await h.rpc("addNote", { threadId: T, x: 0, y: 0, text: "Unread note" });
  await make(h, NEW, "Alone");
  const old = await compose(h, NEW);
  await share(h);
  await h.rpc("sent", { threadId: NEW, selected: [], version: old.version, comments: old.comments });
  expect(await told(h, NEW)).toContain("Unread note");
  expect(await told(h, NEW)).not.toContain("Unread note");
});

it("a new canvas never has the id of one that is gone", async () => {
  const h = await host();
  h.threads.set(T, { title: "Meant" });
  await make(h, "thr_source", "Own work");
  await make(h, T, "Meant");
  await make(h, THIRD, "Other");
  await share(h);
  const to = (await h.rpc<Shareable[]>("shareable", { threadId: "thr_source" })).find((o) => o.threadId === T)?.canvas;
  await share(h, T, THIRD);
  await share(h, NEW, THIRD);
  await leave(h, T);
  await make(h, T, "Different");
  await expect(h.rpc("share", { threadId: "thr_source", withId: T, to, canvas: "thr_source", moves: true })).rejects.toThrow("another canvas");
});
