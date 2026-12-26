import { makeQueueEntry, makeThreadResponse } from "@get-bb/plugin-sdk/testing";
import { expect, it } from "vitest";
import type { Artifact } from "../shared/model";
import { card, deliver, draft, host, T } from "./fixture";

it("a rename during an edit keeps the new name and the user's text on the same note", async () => {
  const h = await host();
  const { id, rev } = await h.rpc<Artifact>("addNote", { text: "Before", x: 0, y: 0 });
  await h.tool("canvas_mode_update", { id, rev, name: "Budget" });
  expect(await h.only()).toMatchObject({ title: "Budget", rev: 2 });
  await h.rpc("saveNote", { id, baseRev: rev, text: "After" });
  expect((await h.canvas()).artifacts).toMatchObject([{ id, title: "Budget", content: "After", rev: 3, writtenBy: "user" }]);
});

it("reports a cleared note once, not an untouched blank note", async () => {
  const h = await host();
  const { id, rev } = await h.rpc<Artifact>("addNote", { text: "Use red", x: 0, y: 0 });
  const first = await h.compose();
  expect(first.text).toContain("> Use red");
  await h.rpc("sent", { version: first.version, selected: [] });
  const blank = await h.rpc<Artifact>("addNote", { text: "", x: 500, y: 0 });
  await h.rpc("saveNote", { id, baseRev: rev, text: "" });
  const { text, version } = await h.compose();
  expect(text).toContain(`- ${id} (rev 2), cleared by the user`);
  expect(text).not.toContain(blank.id);
  expect(text).not.toContain("Use red");
  await h.rpc("sent", { version, selected: [] });
  expect((await h.compose()).text).not.toContain("cleared");
});

it("keeps only pending deletion notices through purge, with their original delivery version", async () => {
  const h = await host();
  const a = await card(h, "Retired", { text: "Old body" });
  const b = await card(h, "Later");
  await h.rpc("remove", { ids: [a] });
  const first = await h.compose();
  await h.rpc("purge", { ids: [a] });
  await h.rpc("remove", { ids: [b] });
  expect((await h.compose()).text).toContain(`- ${a} "Retired" (text, rev 1)`);
  await h.rpc("purge", { ids: [b] });
  await h.reload();
  await h.rpc("sent", { version: first.version, selected: [] });
  const next = await h.compose();
  expect(next.text).not.toContain("Retired");
  expect(next.text).toContain(`- ${b} "Later"`);
  await h.rpc("sent", { version: next.version, selected: [] });
  expect((await h.compose()).text).not.toContain("Deleted by the user");
});

it("mentions only a saved version of a live card in this thread, without putting its content in the message", async () => {
  const h = await host();
  const id = await card(h, "Page", { html: "Old body" });
  await h.tool("canvas_mode_update", { id, rev: 1, html: "New body" });
  const looking = (n: number, threadId = T) => h.rpc<{ text: string; visible: string }>("compose", { threadId, selected: [], viewing: { id, n } });
  const msg = await looking(1);
  expect(msg.visible).toBe("");
  expect(msg.text).toContain(`looking at version 1 of ${id}`);
  expect(msg.text).toContain(`NOT on the canvas. Read it with canvas_mode_read, ids ["${id}"], version 1`);
  expect(msg.text).not.toContain("Old body");
  for (const n of [0, 2, 3]) expect((await looking(n)).text).not.toContain("looking at");
  expect((await looking(1, "other")).text).not.toContain("looking at");
  await h.rpc("remove", { ids: [id] });
  expect((await looking(1)).text).not.toContain("looking at");
});

it("does not let a stale receipt or a provider retry acknowledge a later swap", async () => {
  const h = await host({ status: "active" });
  const id = await card(h, "One");
  await h.tool("canvas_mode_update", { id, rev: 1, text: "Two" });
  await h.rpc("putComment", { draft: draft(id) });
  await deliver(h);
  await h.harness.behavior.emitThreadEvent("thread.failed", { thread: makeThreadResponse({ id: T }), error: "busy" });
  const before = await h.compose();
  await h.rpc("revert", { id, n: 1 });
  const report = `Put back on the canvas by the user:\n- ${id} "One" (text, rev 3). Version 1 is on the canvas now`;
  expect((await h.compose()).text).toContain(report);
  await h.rpc("sent", { version: before.version, selected: [] });
  const entry = makeQueueEntry({ id: "retry", threadId: T, payload: { kind: "retry", attempt: 2, retryOfTurnRequestId: "x", reason: "Overloaded" } });
  await h.harness.behavior.emitThreadEvent("message.queued", { entry });
  await h.harness.behavior.emitThreadEvent("message.dispatched", { entry });
  expect((await h.canvas()).comments).toMatchObject([{ state: "working" }]);
  expect((await h.compose()).text).toContain(report);
  await deliver(h);
  expect((await h.compose()).text).not.toContain("Put back");
});

it("does not say the user put back the version the agent put there later", async () => {
  const h = await host();
  const id = await card(h, "One");
  await h.tool("canvas_mode_update", { id, rev: 1, text: "Two" });
  await h.tool("canvas_mode_update", { id, rev: 2, text: "Three" });
  await h.rpc("revert", { id, n: 2 });
  await h.tool("canvas_mode_update", { id, rev: 4, version: 1 });
  expect((await h.compose()).text).toContain(`Put back on the canvas by the user:\n- ${id} "One" (text, rev 5). Version 1 is on the canvas now`);
});
