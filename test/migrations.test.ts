import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { expect, it, onTestFinished } from "vitest";
import { MIGRATIONS } from "../server/migrations";
import { openStore } from "../server/store";
import { contract } from "../shared/contract";
import { T } from "./fixture";

it("upgrades a 0.4.1 canvas without treating older edits as renames or empty notes as clears", () => {
  const { bb, harness } = createFakePluginHost({ pluginId: "canvas-mode" });
  onTestFinished(() => harness.lifecycle.dispose());
  const db = bb.storage.database();
  bb.storage.migrate(db, MIGRATIONS.slice(0, 25));
  db.prepare("INSERT INTO canvases (thread_id, version) VALUES (?, 4)").run(T);
  db.prepare(`INSERT INTO artifacts (thread_id, id, kind, title, content, user_text, rev, user_seq, placed_by, created_by, x, y, w, h, created_at, updated_at)
    VALUES (?, 'old', 'note', 'Note', '', '', 3, 4, 'user', 'user', 0, 0, 220, 96, 1, 1)`).run(T);
  const store = openStore(bb, () => {});
  expect(store.userChanges(T).notes).toEqual([]);
  expect(store.saveNote(T, "old", 2, "stale").id).not.toBe("old");
  store.remove(T, ["old"], "user");
  const user_seq = store.userChanges(T).version;
  store.folders.purge(T, ["old"]);
  expect(db.prepare("SELECT * FROM pending_deletions").all()).toEqual([
    { thread_id: T, id: "old", kind: "note", title: "Note", rev: 3, user_seq },
  ]);
  store.forget(T);
  expect(db.prepare("SELECT * FROM pending_deletions").all()).toEqual([]);
});

it("upgrades existing pins and requests the reply tool only for enabled sessions", () => {
  const { bb, harness } = createFakePluginHost({ pluginId: "canvas-mode" });
  onTestFinished(() => harness.lifecycle.dispose());
  const db = bb.storage.database();
  bb.storage.migrate(db, MIGRATIONS.slice(0, MIGRATIONS.indexOf("ALTER TABLE comments ADD COLUMN reply TEXT")));
  db.prepare("INSERT INTO canvases (thread_id, enabled, version) VALUES (?, 1, 8), ('other', 0, 0)").run(T);
  db.prepare(`INSERT INTO artifacts (thread_id, id, kind, title, content, placed_by, created_by, x, y, w, h, created_at, updated_at)
    VALUES (?, 'old', 'note', 'Note', 'Test', 'user', 'user', 0, 0, 220, 96, 1, 1)`).run(T);
  const anchor = JSON.stringify({ kind: "note", label: "Note", key: "note", quote: "Test", x: 0, y: 0, rev: 1 });
  for (const [i, state] of ["done", "draft", "working", "queued"].entries()) {
    db.prepare(`INSERT INTO comments (thread_id, artifact_id, n, seq, anchor, text, state, changed, queue_id)
      VALUES (?, 'old', ?, 5, ?, 'Edit', ?, ?, ?)`).run(T, i + 1, anchor, state, state === "done" ? 1 : 0, state === "queued" ? "q" : null);
  }
  const store = openStore(bb, () => {});
  expect(store.needsReload(T)).toBe(true);
  expect(store.needsReload("other")).toBe(false);
  expect(db.prepare("SELECT n FROM comments WHERE sent_at > 0 ORDER BY n").all()).toEqual([{ n: 3 }, { n: 4 }]);
  expect(store.snapshot(T).comments).toMatchObject([
    { n: 1, state: "done", changed: true, reply: null, seen: false },
    { n: 2, state: "draft", reply: null },
    { n: 3, state: "working", reply: null },
    { n: 4, state: "queued", reply: null },
  ]);
  expect(store.pending(T).find((c) => c.state === "queued")?.queue_id).toBe("q");
});

it("starts 0.6.0 cards at version 1 and refreshes the tools of enabled canvases only", () => {
  const { bb, harness } = createFakePluginHost({ pluginId: "canvas-mode" });
  onTestFinished(() => harness.lifecycle.dispose());
  const db = bb.storage.database();
  bb.storage.migrate(db, MIGRATIONS.slice(0, MIGRATIONS.findIndex((sql) => sql.startsWith("CREATE TABLE versions "))));
  db.prepare("INSERT INTO canvases (thread_id, enabled, version) VALUES (?, 1, 8), ('other', 0, 0)").run(T);
  db.prepare(`INSERT INTO artifacts (thread_id, id, kind, title, content, rev, body_rev, placed_by, created_by, x, y, w, h, created_at, updated_at)
    VALUES (?, 'old', 'page', 'Page', 'Before', 7, 6, 'user', 'agent', 0, 0, 220, 96, 1, 5)`).run(T);
  const store = openStore(bb, () => {});
  expect(store.needsReload(T)).toBe(true);
  expect(store.needsReload("other")).toBe(false);
  expect(contract.canvas.output.parse(store.snapshot(T))).toMatchObject({
    version: 8, artifacts: [{ id: "old", rev: 7, n: 1, kept: 0, content: "Before" }],
  });
  expect(store.versions(T, "old")).toEqual([{ n: 1, at: 5, by: "agent" }]);
  store.update(T, "old", 7, { content: "After" });
  expect(store.version(T, "old", 1)).toBe("Before");
});

it("takes the last change of an old canvas from its cards, also from the deleted ones", () => {
  const { bb, harness } = createFakePluginHost({ pluginId: "canvas-mode" });
  onTestFinished(() => harness.lifecycle.dispose());
  const db = bb.storage.database();
  bb.storage.migrate(db, MIGRATIONS.slice(0, MIGRATIONS.findIndex((m) => m.includes("ADD COLUMN changed_at"))));
  db.prepare("INSERT INTO canvases (thread_id) VALUES (?), ('empty')").run(T);
  const add = db.prepare(`INSERT INTO artifacts (thread_id, id, kind, title, content, placed_by, created_by, x, y, w, h, created_at, updated_at, deleted_at)
    VALUES (?, ?, 'text', 'Card', '', 'agent', 'agent', 0, 0, 9, 9, 1, ?, ?)`);
  add.run(T, "a", 5, null);
  add.run(T, "b", 3, 8);
  // Put back to the version from 2: the agent did it at 40, the version it replaced is from 30.
  db.prepare("INSERT INTO canvases (thread_id) VALUES ('back'), ('kept')").run();
  add.run("back", "c", 2, null);
  db.prepare("UPDATE artifacts SET changes = '[30,40]' WHERE id = 'c'").run();
  add.run("kept", "d", 2, null);
  db.prepare("INSERT INTO versions (artifact_id, n, written_by, at, content) VALUES ('d', 2, 'user', 30, '')").run();
  openStore(bb, () => {});
  expect(db.prepare("SELECT thread_id, changed_at FROM canvases ORDER BY changed_at").all()).toEqual([{ thread_id: "empty", changed_at: 0 }, { thread_id: T, changed_at: 8 }, { thread_id: "kept", changed_at: 30 }, { thread_id: "back", changed_at: 40 }]);
});

it("keeps what each agent knows of arrows and which thread made a card when canvases can be shared", () => {
  const { bb, harness } = createFakePluginHost({ pluginId: "canvas-mode" });
  onTestFinished(() => harness.lifecycle.dispose());
  const db = bb.storage.database();
  bb.storage.migrate(db, MIGRATIONS.slice(0, MIGRATIONS.findIndex((sql) => sql.startsWith("CREATE TABLE members "))));
  db.prepare("INSERT INTO canvases (thread_id, enabled, version) VALUES (?, 1, 8)").run(T);
  const add = db.prepare(`INSERT INTO artifacts (thread_id, id, kind, title, content, placed_by, created_by, x, y, w, h, created_at, updated_at, changes)
    VALUES (?, ?, 'text', 'Card', 'Text', 'agent', 'agent', 0, 0, 220, 96, 1, 1, ?)`);
  add.run(T, "a", "[5,9]");
  add.run(T, "b", "[]");
  db.prepare("INSERT INTO links (thread_id, from_id, to_id, label, made_by, user_seq, known) VALUES (?, 'a', 'b', 'then', 'user', 3, 'then')").run(T);
  const store = openStore(bb, () => {});
  expect(store.written(T).map(({ at, isNew, card }) => [card.id, at, isNew])).toEqual([["a", 1, true], ["b", 1, true], ["a", 5, false], ["a", 9, false]]);
  expect(store.links.list(T)).toEqual([{ from: "a", to: "b", label: "then", madeBy: "user" }]);
  // The agent knew the arrow: no news.
  expect(store.userChanges(T).links).toEqual({ drawn: [], removed: [] });
  store.links.put(T, [{ from: "a", to: "b", label: "after" }], "user");
  expect(store.userChanges(T).links.drawn).toHaveLength(1);
});
