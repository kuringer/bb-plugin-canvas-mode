import { readdir } from "node:fs/promises";
import { createFakePluginHost, makeThreadResponse } from "@get-bb/plugin-sdk/testing";
import { expect, it, onTestFinished } from "vitest";
import { openStore } from "../server/store";
import type { Snapshot, Version } from "../shared/model";
import { card, deliver, draft, host, PNG, T } from "./fixture";

function storeForTest() {
  const { bb, harness } = createFakePluginHost({ pluginId: "canvas-mode" });
  onTestFinished(() => harness.lifecycle.dispose());
  return openStore(bb, () => {});
}

it("keeps content, author and time, not renames, and numbers the next write above all saved versions", async () => {
  const h = await host();
  const id = await card(h, "A");
  h.db.prepare("UPDATE artifacts SET updated_at = 17").run();
  await h.tool("canvas_mode_update", { id, rev: 1, text: "A" });
  await h.tool("canvas_mode_update", { id, rev: 2, name: "B" });
  expect(await h.rpc("versions", { id })).toEqual([{ n: 1, by: "agent", at: 17 }]);
  await h.tool("canvas_mode_update", { id, rev: 3, text: "Second" });
  expect(await h.rpc("version", { id, n: 1 })).toEqual({ content: "A" });
  const second = await h.only();
  expect(second).toMatchObject({ n: 2, kept: 1, rev: 4 });
  const list = await h.rpc<Version[]>("versions", { id });
  expect(list).toEqual([{ n: 2, at: expect.any(Number), by: "agent" }, { n: 1, at: 17, by: "agent" }]);
  const back = await h.rpc<Snapshot>("revert", { id, n: 1, rev: 4, known: [`${id}:4`] });
  expect(back.artifacts).toEqual([{ ...second, n: 1, content: "A", rev: 5 }]);
  expect(h.rows("SELECT body_rev FROM artifacts")).toEqual([{ body_rev: 5 }]);
  expect(await h.rpc("versions", { id })).toEqual(list);
  await expect(h.rpc("version", { id, n: 1 })).rejects.toThrow(/no saved version/);
  expect(await h.rpc("version", { id, n: 2 })).toEqual({ content: "Second" });
  await h.rpc("revert", { id, n: 1 });
  expect(await h.only()).toEqual(back.artifacts[0]);
  await h.rpc("revert", { id, n: 2, rev: 5 });
  expect(await h.only()).toEqual({ ...second, rev: 6 });
  await h.rpc("revert", { id, n: 1 });
  await h.tool("canvas_mode_update", { id, rev: 7, text: "Third" });
  expect(await h.only()).toMatchObject({ rev: 8, n: 3, kept: 2 });
  await expect(h.rpc("revert", { id, n: 2, rev: 7 })).rejects.toThrow(/changed meanwhile/);
  expect((await h.rpc<Version[]>("versions", { id })).map((v) => v.n)).toEqual([3, 2, 1]);
});

it("rejects a stale agent edit during a turn and does not credit the user's swap", async () => {
  const h = await host({ status: "active" });
  const id = await card(h, "Before");
  await h.tool("canvas_mode_update", { id, rev: 1, text: "After" });
  await h.rpc("putComment", { draft: draft(id) });
  await deliver(h);
  await h.tool("canvas_mode_update", { id, rev: 2, text: "Work" });
  await h.rpc("revert", { id, n: 1 });
  const stale = await h.tool("canvas_mode_update", { id, rev: 3, edits: [{ oldText: "Work", newText: "Lost" }] });
  expect(stale).toMatchObject({ error: true, text: expect.stringMatching(/changed meanwhile.*rev 4.*Version 1.*canvas_mode_read/) });
  expect(await h.only()).toMatchObject({ content: "Before", rev: 4, n: 1 });
  await h.idle();
  expect((await h.canvas()).comments).toMatchObject([{ state: "draft", changed: false }]);
});

it("keeps versions private to a live card in its thread, even inside a folder", async () => {
  const h = await host();
  const id = await card(h, "Before");
  await h.tool("canvas_mode_update", { id, rev: 1, text: "After" });
  const { id: folder } = await h.rpc<{ id: string }>("group", { ids: [id] });
  await h.rpc("remove", { ids: [folder] });
  for (const method of ["versions", "version", "revert"]) {
    await expect(h.rpc(method, { threadId: "another", id, n: 1 })).rejects.toThrow(/not on this thread/);
    await expect(h.rpc(method, { id, n: 1 })).rejects.toThrow(/deleted/);
  }
  await h.rpc("restore", { ids: [folder] });
  expect(await h.rpc("version", { id, n: 1 })).toEqual({ content: "Before" });
});

it("coalesces ongoing note edits, keeps a restored original and restores authorship, not the actor of the swap", () => {
  const s = storeForTest();
  const { id } = s.create(T, { kind: "note", title: "Note", content: "Mine" }, "user");
  let a = s.update(T, id, 1, { content: "Theirs" }).artifact;
  for (let i = 1; i <= 10; i++) a = s.saveNote(T, id, a.rev, `Edit ${i}`);
  expect(a).toMatchObject({ kept: 2, n: 3, writtenBy: "both" });
  expect(s.version(T, id, 2)).toBe("Theirs");
  expect(s.revert(T, id, 1, "user")).toMatchObject({ writtenBy: "user", content: "Mine" });
  expect(s.userChanges(T).notes).toMatchObject([{ text: "Mine", mixed: false }]);
  a = s.saveNote(T, id, s.get(T, id).rev, "Edited original");
  expect(a).toMatchObject({ kept: 3, n: 4, writtenBy: "user" });
  expect(s.version(T, id, 1)).toBe("Mine");
  expect(s.revert(T, id, 3, "user")).toMatchObject({ writtenBy: "both" });
  expect(s.userChanges(T).notes).toMatchObject([{ text: "Edit 10", mixed: true }]);
  expect(s.revert(T, id, 2, "user")).toMatchObject({ writtenBy: "agent" });
  expect(s.userChanges(T)).toMatchObject({ notes: [], restored: [{ id, n: 2 }] });
  const late = s.saveNote(T, id, a.rev, "Late edit");
  expect(late.id).not.toBe(id);
  expect(late.writtenBy).toBe("both");
});

it("seals even the highest note number after a round trip, then coalesces new edits", () => {
  const s = storeForTest();
  const { id } = s.create(T, { kind: "note", title: "Note", content: "Agent" }, "agent");
  s.saveNote(T, id, 1, "Second");
  s.revert(T, id, 1, "user");
  const back = s.revert(T, id, 2, "user");
  const edit = s.saveNote(T, id, back.rev, "Third");
  expect(edit).toMatchObject({ n: 3, writtenBy: "both" });
  expect(s.saveNote(T, id, edit.rev, "Still third")).toMatchObject({ n: 3, kept: 2 });
  expect(s.version(T, id, 2)).toBe("Second");
});

it("an agent swap delivers the unsent note, not a swap by the user", async () => {
  const h = await host();
  const id = await card(h, "Memo", { note: "Agent draft" });
  await h.rpc("saveNote", { id, baseRev: 1, text: "Unsent feedback" });
  await h.tool("canvas_mode_update", { id, rev: 2, version: 1 });
  const { text } = await h.compose([id]);
  expect(text).toContain("the text is from the agent, not from the user");
  expect(text).toContain("the agent rewrote it meanwhile:\n  > Unsent feedback");
  expect(text).not.toContain("Put back on the canvas by the user");
});

it("an agent swap restores the author without replacing newer words or trusting a stale editor", () => {
  const s = storeForTest();
  const { id } = s.create(T, { kind: "note", title: "Note", content: "Mine" }, "user");
  const agent = s.update(T, id, 1, { content: "Agent" }).artifact;
  s.saveNote(T, id, agent.rev, "Unsent");
  const back = s.revert(T, id, 1, "agent");
  expect(back.writtenBy).toBe("user");
  expect(s.userChanges(T).notes).toMatchObject([{ text: "Unsent", mixed: true }]);
  const late = s.saveNote(T, id, agent.rev, "Agent with edits");
  expect(late.id).not.toBe(id);
  expect(late.writtenBy).toBe("both");
  s.update(T, id, back.rev, { title: "Renamed" });
  const edited = s.saveNote(T, id, back.rev, "My new text");
  expect(edited).toMatchObject({ id, writtenBy: "user" });
  expect(s.update(T, id, edited.rev, { content: "New draft" }).artifact.writtenBy).toBe("agent");
});

it("restores a cleared note and clears the flag again on agent text", () => {
  const s = storeForTest();
  const { id } = s.create(T, { kind: "note", title: "Note", content: "Agent" }, "agent");
  s.saveNote(T, id, 1, "");
  s.update(T, id, 2, { content: "Next" });
  s.revert(T, id, 2, "user");
  expect(s.userChanges(T).notes).toMatchObject([{ text: "", mixed: true }]);
  s.revert(T, id, 1, "user");
  expect(s.userChanges(T).notes).toEqual([]);
});

it("drops the oldest video except the one just replaced, and never reuses a number", () => {
  const s = storeForTest();
  const clip = (i: number) => ({ kind: "video" as const, content: JSON.stringify({ file: `${i}.mp4`, digest: String(i) }) });
  const { id } = s.create(T, { title: "Film", ...clip(1) }, "agent");
  for (let i = 2; i <= 4; i++) expect(s.update(T, id, i - 1, clip(i)).dropped).toEqual([]);
  expect(s.update(T, id, 4, clip(5)).dropped).toEqual([clip(1)]);
  expect(() => s.revert(T, id, 1, "user")).toThrow(/no saved version/);
  s.revert(T, id, 2, "user");
  expect(s.update(T, id, 6, clip(6))).toMatchObject({ artifact: { n: 6, kept: 3 }, dropped: [clip(3)] });
  expect(s.versions(T, id).map((v) => v.n)).toEqual([6, 5, 4, 2]);
  expect(s.version(T, id, 2)).toBe(clip(2).content);
  expect(s.forget(T)).toEqual(expect.arrayContaining([clip(2), clip(4), clip(5), clip(6)]));
});

const files = { "/a.png": PNG, "/b.png": Buffer.concat([PNG, PNG]) };

it.each(["purge", "forget"])("%s removes the current and saved copies, not on trash or archive", async (action) => {
  const h = await host({ files });
  const id = await card(h, "Photo", { image: "/a.png" });
  await h.tool("canvas_mode_update", { id, rev: 1, image: "/b.png" });
  const { id: folder } = await h.rpc<{ id: string }>("group", { ids: [id] });
  await h.rpc("remove", { ids: [folder] });
  const thread = makeThreadResponse({ id: T });
  await h.harness.behavior.emitThreadEvent("thread.archived", { thread });
  const copies = async () => (await readdir(h.dir())).filter((f) => f.endsWith(".png"));
  expect(await copies()).toHaveLength(2);
  if (action === "purge") expect(await h.rpc("purge", { ids: [folder] })).toMatchObject({ ids: [folder, id] });
  else await h.harness.behavior.emitThreadEvent("thread.deleted", { thread });
  expect(h.rows("SELECT * FROM versions")).toEqual([]);
  expect(await copies()).toEqual([]);
});

it.each(["write", "commit"])("a failed %s discards only the new copy and rolls back history", async (step) => {
  const h = await host({ files });
  const id = await card(h, "Photo", { image: "/a.png" });
  const before = await h.only();
  h.db.exec(`CREATE TABLE guard (id TEXT REFERENCES artifacts(id) DEFERRABLE INITIALLY DEFERRED);
    CREATE TRIGGER refuse AFTER UPDATE OF content ON artifacts BEGIN
      ${step === "write" ? "SELECT RAISE(ABORT, 'write refused')" : "INSERT INTO guard VALUES ('missing')"};
    END`);
  await expect(h.tool("canvas_mode_update", { id, rev: 1, image: "/b.png" })).rejects.toThrow(/write refused|FOREIGN KEY/);
  expect(await h.only()).toEqual(before);
  expect(h.rows("SELECT * FROM versions")).toEqual([]);
  expect((await readdir(h.dir())).filter((f) => f.endsWith(".png"))).toEqual([JSON.parse(before.content).file]);
});

it.each([false, true])("credits an agent swap by bytes, even from a legacy image (legacy: %s)", async (legacy) => {
  const h = await host({ status: "active", files });
  const id = await card(h, "Photo", { image: "/a.png" });
  const original = await h.only();
  await h.tool("canvas_mode_update", { id, rev: 1, image: "/b.png" });
  if (legacy) h.db.prepare("UPDATE artifacts SET content = json_remove(content, '$.digest')").run();
  await h.rpc("putComment", { draft: draft(id) });
  await deliver(h);
  expect((await h.tool("canvas_mode_update", { id, rev: 2, version: 1 })).error).toBe(false);
  expect(await h.only()).toMatchObject({ rev: 3, n: 1, content: original.content });
  expect(h.rows("SELECT json_array_length(changes) AS writes FROM artifacts")).toEqual([{ writes: 2 }]);
  expect(h.rows("SELECT json_extract(content, '$.digest') AS digest FROM versions")).toEqual([{ digest: expect.any(String) }]);
  await h.idle();
  expect((await h.canvas()).comments).toMatchObject([{ state: "done", changed: true }]);
});
