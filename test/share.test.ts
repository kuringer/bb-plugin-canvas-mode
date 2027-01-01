import { expect, it } from "vitest";
import type { Turn } from "../shared/model";
import { card, draft, host, T } from "./fixture";
import { compose, make, NEW, names, see, share, told } from "./sharing";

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
