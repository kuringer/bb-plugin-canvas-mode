// The plugin loads again (an update, a restart of bb) while the agent works on comments, or while they wait in the queue.
import { expect, it, vi } from "vitest";
import { answer, type CanvasHost, deliver, draft, draftHost } from "./fixture";

const states = async (h: CanvasHost) => (await h.canvas()).comments.map((c) => c.state);
const is = (h: CanvasHost, ...all: string[]) => vi.waitFor(async () => expect(await states(h)).toEqual(all));
/** Time for work after the start, then nothing may be different. */
const stays = async (h: CanvasHost, ...all: string[]) => { await new Promise((next) => setTimeout(next, 30)); expect(await states(h)).toEqual(all); };
const log = (h: CanvasHost, type: string, data: object) => h.turns.log.push({ type, createdAt: Date.now() + 1, data });
const ended = (h: CanvasHost, status: string) => log(h, "turn/completed", { status });
const asked = (h: CanvasHost, text: string) => log(h, "client/turn/requested", { input: [{ type: "text", text }] });

it("a sent comment stays with the turn that still runs: the answer is saved and the end finishes it", async () => {
  const { h } = await draftHost();
  await deliver(h);
  await h.reload();
  await stays(h, "working");
  expect((await h.compose()).comments).toEqual([]);
  expect((await answer(h, 1, "Here it is.")).error).toBe(false);
  ended(h, "completed");
  h.turns.log.forEach((e) => { e.createdAt = Date.now(); });
  await h.idle();
  expect((await h.canvas()).comments).toMatchObject([{ state: "done", reply: "Here it is." }]);
});

it("a change made before the reload still earns the check mark after it", async () => {
  const { h, id } = await draftHost();
  await deliver(h);
  await h.tool("canvas_mode_update", { id, rev: 1, note: "New" });
  await h.reload();
  await h.idle();
  expect((await h.canvas()).comments).toMatchObject([{ state: "done", changed: true }]);
});

it.each([
  { end: "completed", state: "done", reply: "Answer" },
  { end: "failed", state: "draft", reply: null },
  { end: "interrupted", state: "draft", reply: null },
])("the turn ended ($end) while the plugin was away", async ({ end, state, reply }) => {
  const { h } = await draftHost();
  await deliver(h);
  await answer(h, 1, "Answer");
  if (end === "interrupted") log(h, "system/thread/interrupted", {});
  else ended(h, end);
  // The next turn is about something else.
  await h.reload();
  await is(h, state);
  expect((await h.canvas()).comments).toMatchObject([{ reply, text: "Edit this" }]);
  expect((await h.compose()).comments).toHaveLength(state === "draft" ? 1 : 0);
});

it("an answer whose turn was being checked is checked again", async () => {
  const { h } = await draftHost();
  await deliver(h);
  await answer(h, 1, "Answer");
  h.db.prepare("UPDATE comments SET state = 'checking'").run();
  ended(h, "completed");
  await h.reload();
  await is(h, "done");
  expect((await h.canvas()).comments[0]?.reply).toBe("Answer");
});

it("the turn is gone without an end, as after a crash: the comment can be sent again", async () => {
  const { h } = await draftHost();
  await deliver(h);
  h.state.status = "error";
  await h.reload();
  await is(h, "draft");
  await deliver(h);
  h.state.status = "active";
  await stays(h, "working");
});

it("without an answer from bb nothing is decided, the next opening asks again", async () => {
  const { h } = await draftHost();
  await deliver(h);
  h.state.status = "idle";
  h.turns.silent = true;
  await h.reload();
  await stays(h, "working");
  h.turns.silent = false;
  await h.rpc("open");
  expect(await states(h)).toEqual(["draft"]);
});

it("an end from before does not touch a comment sent after the reload", async () => {
  const { h, id } = await draftHost();
  h.turns.silent = true;
  await deliver(h);
  ended(h, "failed");
  await h.reload();
  await new Promise((next) => setTimeout(next, 5));
  await h.rpc("putComment", { draft: draft(id, "Second") });
  await deliver(h);
  h.turns.silent = false;
  await h.rpc("open");
  expect(await states(h)).toEqual(["draft", "working"]);
});

it.each([
  { sent: "went out", text: "Look\nComment 1: Edit this", state: "working" },
  { sent: "was cancelled", text: "Something else", state: "draft" },
])("a queued message $sent while the plugin was away", async ({ text, state }) => {
  const { h } = await draftHost();
  h.turns.queue = [{ id: "q" }];
  await h.rpc("sent", { ...await h.compose(), selected: [], queueId: "q" });
  h.turns.queue = [];
  asked(h, text);
  await h.reload();
  await is(h, state);
  if (state === "draft") return;
  expect((await answer(h, 1, "Done")).error).toBe(false);
  ended(h, "completed");
  h.turns.log.forEach((e) => { e.createdAt = Date.now(); });
  await h.idle();
  await is(h, "done");
});

it("a queued message went out and its turn ended while the plugin was away", async () => {
  const { h } = await draftHost();
  h.turns.queue = [{ id: "q" }];
  await h.rpc("sent", { ...await h.compose(), selected: [], queueId: "q" });
  h.turns.queue = [];
  asked(h, "Comment 1: Edit this");
  h.turns.log.push({ type: "turn/completed", createdAt: Date.now() + 5, data: { status: "failed" } });
  await new Promise((next) => setTimeout(next, 10));
  await h.reload();
  await is(h, "draft");
});
