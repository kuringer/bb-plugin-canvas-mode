import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { expect, it, onTestFinished } from "vitest";
import { MIGRATIONS } from "../server/migrations";
import { openStore } from "../server/store";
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
