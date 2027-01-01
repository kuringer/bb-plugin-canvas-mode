import { randomUUID } from "node:crypto";
import { makeThreadResponse } from "@get-bb/plugin-sdk/testing";
import { expect, it } from "vitest";
import { COMMENT_COUNT } from "../shared/comments";
import type { Snapshot } from "../shared/model";
import { card, draft, host, PNG, T } from "./fixture";
import { gone, leave, make, NEW, names, see, share, THIRD, told } from "./sharing";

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

it("cards do not move when the page said they stay with the others, who have left since", async () => {
  const h = await host();
  await make(h, T, "Plan");
  await make(h, THIRD, "Else");
  const { canvas } = await share(h);
  await leave(h, NEW);
  await expect(h.rpc("share", { threadId: T, withId: THIRD, canvas, moves: false })).rejects.toThrow("Your cards would move too.");
  expect(await names(h, T)).toEqual(["Plan"]);
  await h.rpc("share", { threadId: T, withId: THIRD, canvas, moves: true });
  expect(await names(h, THIRD)).toEqual(["Plan", "Else"]);
});

it("the limit of comments holds also for a thread whose old cards come back to it", async () => {
  const h = await host();
  const id = await make(h, T, "Plan");
  await share(h);
  await h.rpc("putComment", { threadId: NEW, draft: draft(id) });
  await told(h, NEW);
  await leave(h, NEW);
  await h.harness.behavior.emitThreadEvent("thread.failed", { thread: makeThreadResponse({ id: NEW }), error: "boom" });
  const mine = await make(h, NEW, "Mine");
  for (let i = 0; i < COMMENT_COUNT; i++) await h.rpc("putComment", { threadId: NEW, draft: draft(mine, `Words ${i}`) });
  await expect(share(h, T, NEW)).rejects.toThrow("at most");
  expect(await names(h, T)).toEqual(["Plan"]);
});
