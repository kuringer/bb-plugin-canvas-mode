import { randomUUID } from "node:crypto";
import { makeMessageDispatchHookContext, makeThreadResponse } from "@get-bb/plugin-sdk/testing";
import { expect, it } from "vitest";
import { COMMENT_COUNT } from "../shared/comments";
import type { Listed, Shareable, Snapshot, Turn } from "../shared/model";
import { type CanvasHost, card, draft, host, PNG, T } from "./fixture";

const NEW = "thr_new", THIRD = "thr_third";
const make = async (h: CanvasHost, threadId: string, name: string, input: object = { text: name }) => {
  const { text, error } = await h.tool("canvas_mode_create", { name, ...input }, threadId);
  const id = /^Created: (\w+)/.exec(text)?.[1];
  if (error || !id) throw new Error(text);
  return id;
};
const see = (h: CanvasHost, threadId: string) => h.rpc<Snapshot>("canvas", { threadId });
const names = async (h: CanvasHost, threadId: string) => (await see(h, threadId)).artifacts.map((a) => a.title);
const share = (h: CanvasHost, threadId = NEW, withId = T) => h.rpc<Snapshot>("share", { threadId, withId });
const leave = (h: CanvasHost, threadId: string) => h.rpc<Snapshot>("leave", { threadId });
const gone = (h: CanvasHost, threadId: string) => h.harness.behavior.emitThreadEvent("thread.deleted", { thread: makeThreadResponse({ id: threadId }) });
const compose = (h: CanvasHost, threadId: string) => h.rpc<{ text: string; version: number; comments: number[] }>("compose", { threadId, selected: [] });
/** What the next message tells the agent of the thread, then delivered. */
const told = async (h: CanvasHost, threadId: string) => {
  const { text, version, comments } = await compose(h, threadId);
  await h.rpc("sent", { threadId, version, comments, selected: [] });
  return text;
};
const line = (text: string) => ({ type: "text" as const, text, mentions: [] });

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

it("who stops sharing starts empty and the cards stay with the others, also when the canvas had its name", async () => {
  const h = await host();
  await card(h, "Plan");
  await share(h);
  await make(h, NEW, "Map");
  const before = (await see(h, T)).version;
  const left = await leave(h, T);
  expect(left).toMatchObject({ artifacts: [], comments: [], trashed: 0 });
  expect(left.canvas).not.toBe(T);
  expect(left.version).toBeGreaterThan(before);
  expect(await see(h, NEW)).not.toHaveProperty("others");
  expect(await names(h, NEW)).toEqual(["Plan", "Map"]);
  // Nothing was deleted by the user.
  expect(await told(h, T)).not.toMatch(/Deleted|shared|Agents of other/);
  await card(h, "Fresh");
  expect(await names(h, T)).toEqual(["Fresh"]);
  expect(await names(h, NEW)).toEqual(["Plan", "Map"]);
  // And back again.
  await share(h, T, NEW);
  expect(await names(h, NEW)).toEqual(["Plan", "Map", "Fresh"]);
});

it("a thread that shares a canvas already leaves the cards there when it joins another", async () => {
  const h = await host();
  await card(h, "Plan");
  await make(h, THIRD, "Other");
  await share(h);
  await share(h, NEW, THIRD);
  expect(await names(h, NEW)).toEqual(["Other"]);
  expect(await names(h, T)).toEqual(["Plan"]);
  expect(await see(h, T)).not.toHaveProperty("others");
});

it("a deleted thread takes the cards only when nobody else has them", async () => {
  const h = await host();
  await card(h, "Plan");
  await share(h);
  await share(h, THIRD);
  await gone(h, T);
  expect(await names(h, NEW)).toEqual(["Plan"]);
  expect((await see(h, NEW)).others).toEqual([THIRD]);
  await make(h, NEW, "More");
  await gone(h, THIRD);
  await gone(h, NEW);
  for (const table of ["artifacts", "canvases", "members", "link_known", "links", "seen", "pending_deletions", "versions"]) expect(h.rows(`SELECT * FROM ${table}`), table).toEqual([]);
});

it("the first message brings the canvas: by the pill, or by a line of its own", async () => {
  const h = await host();
  await card(h, "Plan");
  await h.dispatch("start-turn", NEW, { type: "text", text: "@Duna go on", mentions: [{ start: 0, end: 5, resource: { kind: "plugin", pluginId: "canvas-mode", itemId: `canvas:${T}`, label: "Duna" } }] });
  await h.dispatch("start-turn", THIRD, line(`Go on.\n@canvas:${T}\nThanks`));
  expect((await see(h, T)).others).toEqual([NEW, THIRD]);
  // Its session has not started yet, it needs no restart.
  expect(h.state.stopped).toBe(0);
  expect(h.rows(`SELECT enabled, reload FROM canvases WHERE thread_id IN ('${NEW}', '${THIRD}')`)).toEqual([{ enabled: 1, reload: 0 }, { enabled: 1, reload: 0 }]);
  // The same message once more, as from the queue.
  await h.dispatch("start-turn", THIRD, line(`@canvas:${T}`));
  expect(await names(h, T)).toEqual(["Plan"]);
});

it("shares nothing for a later message, words in a sentence, an empty canvas or an unknown thread, and the message still goes", async () => {
  const h = await host();
  await card(h, "Plan");
  expect(await h.dispatch("start-turn", NEW, line(`what does @canvas:${T} do?`))).toEqual({ action: "proceed" });
  expect(await h.dispatch("start-turn", NEW, line("@canvas:thr_nothing"))).toEqual({ action: "proceed" });
  expect(await h.dispatch("start-turn", T, line(`@canvas:${T}`))).toEqual({ action: "proceed" });
  expect(await see(h, T)).not.toHaveProperty("others");
  await expect(share(h, NEW, THIRD)).rejects.toThrow("nothing on that canvas");
});

it("lists a shared canvas once, by the thread the work goes on in, and offers the others", async () => {
  const h = await host();
  h.threads.set(T, { title: "Duna", archivedAt: 5 });
  h.threads.set(NEW, { title: "Duna 2" });
  h.threads.set(THIRD, { title: "Shop" });
  await card(h, "Plan");
  await make(h, THIRD, "Cart");
  h.db.prepare("UPDATE canvases SET changed_at = iif(thread_id = ?, 1, 2)").run(T);
  const offers = () => h.rpc<Shareable[]>("shareable", { threadId: NEW });
  h.turns.log.push({ type: "client/turn/requested", createdAt: 1, data: { input: [{ type: "text", text: `go on from @thread:${T}` }] } } as never);
  expect(await offers()).toEqual([
    { threadId: T, title: "Duna", archived: true, cards: 1, mentioned: true },
    { threadId: THIRD, title: "Shop", archived: false, cards: 1, mentioned: false },
  ]);
  await share(h);
  expect((await h.rpc<Listed[]>("list")).map(({ threadId, title, also, archived }) => ({ threadId, title, also, archived }))).toEqual([
    // A thread without cards changes nothing on the canvas, so the order stays.
    { threadId: THIRD, title: "Shop", also: undefined, archived: false },
    { threadId: NEW, title: "Duna 2", also: ["Duna"], archived: false },
  ]);
  expect((await offers()).map((o) => o.threadId)).toEqual([THIRD]);
});

it("the agent hears that the canvas is shared, and a running session restarts for it", async () => {
  const h = await host();
  await card(h, "Plan");
  await make(h, NEW, "Map");
  await h.dispatch("start-turn", NEW);
  expect(h.state.stopped).toBe(1);
  await share(h);
  await h.dispatch("start-turn", NEW);
  expect(h.state.stopped).toBe(2);
});

const say = (text: string, visibility?: "agent-only") => ({ type: "text" as const, text, mentions: [], ...(visibility ? { visibility } : {}) });

for (const how of ["is deleted", "joins it back", "joins another"] as const) it(`who left a canvas with its name keeps its state when the last one there ${how}`, async () => {
  const h = await host();
  await make(h, T, "Plan");
  await make(h, THIRD, "Else");
  await share(h);
  await leave(h, T);
  await h.rpc("addNote", { threadId: T, text: "Told already", x: 0, y: 0 });
  await told(h, T);
  const before = await see(h, T);
  if (how === "is deleted") await gone(h, NEW);
  else await share(h, NEW, how === "joins another" ? THIRD : T);
  const after = await see(h, T);
  expect(after.version).toBeGreaterThanOrEqual(before.version);
  expect(h.rows(`SELECT enabled FROM canvases WHERE thread_id = '${T}'`)).toEqual([{ enabled: 1 }]);
  expect(await told(h, T)).not.toContain("Told already");
});

it("an upload sent again after the thread left gives the file no second card", async () => {
  const h = await host();
  await make(h, T, "Plan");
  await share(h);
  const upload = randomUUID();
  const add = async () => {
    await h.harness.behavior.fetchHttp("POST", `/upload?id=${upload}&at=0`, { body: new Uint8Array(PNG), headers: { "content-type": "application/json" } });
    return h.rpc<{ id: string; snapshot: Snapshot }>("addFile", { threadId: T, parent: null, upload, name: "a.png", size: PNG.length, x: 0, y: 800, w: 200, h: 136 });
  };
  const first = await add();
  await leave(h, T);
  const again = await add();
  expect(again.id).toBe(first.id);
  expect(again.snapshot.artifacts).toEqual([]);
  const file = JSON.parse((await see(h, NEW)).artifacts.find((a) => a.id === first.id)?.content ?? "{}").file;
  expect((await h.harness.behavior.fetchHttp("GET", `/media?f=${file}`)).status).toBe(200);
});

it("an example in a block of code, a quote, a text for the agent only and a side chat share nothing", async () => {
  const h = await host();
  await make(h, T, "Plan");
  const hook = h.harness.inspection.registrations.hooks["message.dispatch"];
  const pill = { start: 0, end: 6, resource: { kind: "plugin" as const, pluginId: "canvas-mode", itemId: `canvas:${T}`, label: "Canvas" } };
  const start = (id: string, blocks: object[], thread = {}) => hook?.(makeMessageDispatchHookContext({ thread: { id, status: "pending", ...thread }, attempt: "start-turn", initiator: "user", input: { blocks: blocks as never } }));
  await start("thr_code", [say(`Look:\n\n\`\`\`text\n@canvas:${T}\n\`\`\`\nThanks`)]);
  await start("thr_open", [say(`Look:\n~~~\n@canvas:${T}`)]);
  await start("thr_quote", [say(`> @canvas:${T}`)]);
  await start("thr_hidden", [say("Hello"), { ...say("Canvas", "agent-only"), mentions: [pill] }, say(`@canvas:${T}`, "agent-only")]);
  await start("thr_side", [say(`@canvas:${T}`)], { originPluginId: "side-chat" });
  expect((await see(h, T)).others).toBeUndefined();
  await start("thr_after", [say(`\`\`\`\ncode\n\`\`\`\n@canvas:${T}`)]);
  expect((await see(h, T)).others).toEqual(["thr_after"]);
});

it("keeps a thread with unsent comments on the canvas they are about", async () => {
  const h = await host();
  const id = await make(h, T, "Plan");
  await make(h, THIRD, "Else");
  await share(h);
  await h.rpc("putComment", { threadId: NEW, draft: draft(id) });
  await expect(leave(h, NEW)).rejects.toThrow("Send or remove your comments first.");
  await expect(share(h, NEW, THIRD)).rejects.toThrow("Send or remove your comments first.");
  // The comments of the other thread are no reason.
  await leave(h, T);
  expect((await see(h, NEW)).comments).toHaveLength(1);
});

it("a window that shows the canvas before changes nothing on the one the thread has now", async () => {
  const h = await host();
  await make(h, T, "Plan");
  await make(h, THIRD, "Else");
  const old = await share(h);
  const now = await share(h, NEW, THIRD);
  await share(h, "thr_also", THIRD);
  await expect(h.rpc("leave", { threadId: NEW, canvas: old.canvas })).rejects.toThrow("another canvas now");
  await expect(h.rpc("share", { threadId: NEW, withId: T, canvas: old.canvas })).rejects.toThrow("another canvas now");
  expect((await see(h, NEW)).canvas).toBe(now.canvas);
});

it("a change of who is on the canvas is a new version of it", async () => {
  const h = await host();
  await make(h, T, "Plan");
  await make(h, THIRD, "Else");
  const versions = [(await share(h)).version];
  for (const step of [() => share(h, NEW, THIRD), () => share(h), () => leave(h, NEW), () => share(h), () => gone(h, NEW)]) {
    await step();
    versions.push((await see(h, T)).version);
  }
  expect(versions).toEqual([...new Set(versions)].sort((a, b) => a - b));
  expect((await see(h, T)).others).toBeUndefined();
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

it("an agent that comes back to a canvas is not told of its own arrows", async () => {
  const h = await host();
  const [from, to] = [await make(h, T, "A"), await make(h, T, "B")];
  await make(h, THIRD, "Else");
  await share(h);
  await share(h, NEW, THIRD);
  await h.tool("canvas_mode_link", { items: [{ from, to, label: "drawn meanwhile" }] }, T);
  await share(h);
  expect(await told(h, NEW)).not.toContain("drawn meanwhile");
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

it("comments that come back with a canvas do not go over the limit", async () => {
  const h = await host();
  const id = await make(h, T, "Plan");
  await share(h);
  await h.rpc("putComment", { threadId: NEW, draft: draft(id) });
  await told(h, NEW);
  await leave(h, NEW);
  await h.harness.behavior.emitThreadEvent("thread.failed", { thread: makeThreadResponse({ id: NEW }), error: "boom" });
  const mine = await make(h, NEW, "Mine");
  for (let i = 0; i < COMMENT_COUNT; i++) await h.rpc("putComment", { threadId: NEW, draft: draft(mine, `Words ${i}`) });
  await expect(share(h)).rejects.toThrow("at most");
  expect(await names(h, NEW)).toEqual(["Mine"]);
});
