// The tables of the plugin, in the order they came.
import { commentMigrations } from "./comments";

/** Milliseconds, also in an SQLite without unixepoch('subsec'). */
const NOW = "CAST(round((julianday('now') - 2440587.5) * 86400000) AS INTEGER)";

/** Append-only (bb.storage.migrate). */
export const MIGRATIONS = [
  `CREATE TABLE canvases (
    thread_id TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 0,
    sent_version INTEGER NOT NULL DEFAULT 0, working TEXT NOT NULL DEFAULT '[]'
  )`,
  `CREATE TABLE artifacts (
    id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, content TEXT NOT NULL,
    rev INTEGER NOT NULL DEFAULT 1, x REAL NOT NULL, y REAL NOT NULL, w REAL NOT NULL, h REAL NOT NULL,
    placed_by TEXT NOT NULL, created_by TEXT NOT NULL, user_seq INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER
  )`,
  `CREATE INDEX artifacts_thread ON artifacts (thread_id, deleted_at)`,
  `ALTER TABLE artifacts ADD COLUMN user_text TEXT`,
  `ALTER TABLE artifacts ADD COLUMN deleted_by TEXT`,
  `UPDATE artifacts SET user_text = content WHERE kind = 'note' AND created_by = 'user'`,
  `ALTER TABLE canvases ADD COLUMN reload INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE artifacts ADD COLUMN agent_rev INTEGER`,
  `ALTER TABLE artifacts ADD COLUMN user_mixed INTEGER NOT NULL DEFAULT 0`,
  `UPDATE artifacts SET agent_rev = 1, user_mixed = (user_text IS NOT NULL) WHERE created_by = 'agent'`,
  ...commentMigrations,
  "ALTER TABLE artifacts ADD COLUMN parent TEXT",
  "ALTER TABLE artifacts ADD COLUMN home_x REAL",
  "ALTER TABLE artifacts ADD COLUMN home_y REAL",
  "CREATE INDEX artifacts_parent ON artifacts (parent, deleted_at) WHERE parent IS NOT NULL",
  "ALTER TABLE artifacts ADD COLUMN changes TEXT NOT NULL DEFAULT '[]'",
  // The key is the pair: 1 arrow per direction. A removed one stays as `gone`: undo brings it back with its author.
  // `known` = the words the agent knows, NULL = it knows no such arrow. `agent_words` = JSON, what the agent wrote on it.
  `CREATE TABLE links (
    thread_id TEXT NOT NULL, from_id TEXT NOT NULL, to_id TEXT NOT NULL, label TEXT NOT NULL DEFAULT '',
    made_by TEXT NOT NULL, gone INTEGER NOT NULL DEFAULT 0, user_seq INTEGER NOT NULL DEFAULT 0,
    known TEXT, agent_words TEXT NOT NULL DEFAULT '[]', PRIMARY KEY (from_id, to_id)
  )`,
  "CREATE INDEX links_thread ON links (thread_id)",
  // The agents of canvases in use get the new tool with their next turn.
  "UPDATE canvases SET reload = 1 WHERE enabled = 1",
  // JSON [version, words or null = removed][]: what messages on their way to the agent say about the arrow.
  "ALTER TABLE links ADD COLUMN offered TEXT NOT NULL DEFAULT '[]'",
  "ALTER TABLE artifacts ADD COLUMN body_rev INTEGER NOT NULL DEFAULT 1",
  // Before this migration a rename was indistinguishable from a rewrite.
  "UPDATE artifacts SET body_rev = rev WHERE rev > 1",
  "ALTER TABLE artifacts ADD COLUMN user_cleared INTEGER NOT NULL DEFAULT 0",
  `CREATE TABLE pending_deletions (
    thread_id TEXT NOT NULL, id TEXT PRIMARY KEY, title TEXT NOT NULL,
    kind TEXT NOT NULL, rev INTEGER NOT NULL, user_seq INTEGER NOT NULL
  )`,
  "CREATE INDEX pending_deletions_thread ON pending_deletions (thread_id, user_seq)",
  // Existing sessions still have the create and update schemas without audio.
  "UPDATE canvases SET reload = 1 WHERE enabled = 1 AND reload = 0",
  "ALTER TABLE comments ADD COLUMN reply TEXT",
  "ALTER TABLE comments ADD COLUMN seen INTEGER NOT NULL DEFAULT 0",
  // The answer the user replies to, until the agent answers again. A failed turn gives it back.
  "ALTER TABLE comments ADD COLUMN previous_reply TEXT",
  // Existing sessions need canvas_mode_reply.
  "UPDATE canvases SET reload = 1 WHERE enabled = 1 AND reload = 0",
  `CREATE TABLE versions (
    artifact_id TEXT NOT NULL, n INTEGER NOT NULL, written_by TEXT NOT NULL, at INTEGER NOT NULL,
    content TEXT NOT NULL, PRIMARY KEY (artifact_id, n)
  )`,
  "ALTER TABLE artifacts ADD COLUMN n INTEGER NOT NULL DEFAULT 1",
  "ALTER TABLE artifacts ADD COLUMN kept INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE artifacts ADD COLUMN back_by TEXT",
  // Existing sessions need version on read and update.
  "UPDATE canvases SET reload = 1 WHERE enabled = 1 AND reload = 0",
  // When the comment left the user, in ms. What bb wrote down after it tells how its turn went.
  "ALTER TABLE comments ADD COLUMN sent_at INTEGER NOT NULL DEFAULT 0",
  "UPDATE comments SET sent_at = strftime('%s', 'now') * 1000 WHERE state IN ('queued', 'working', 'checking')",
  // Until when the user has seen a card, in ms. The row with an empty id is for the whole canvas.
  "CREATE TABLE seen (thread_id TEXT NOT NULL, id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (thread_id, id))",
  // When somebody last changed the cards, for the list of canvases. Comments, turns and a mere look do not count.
  "ALTER TABLE canvases ADD COLUMN changed_at INTEGER NOT NULL DEFAULT 0",
  // A card put back to an older version has the time of that version, the others tell when it was rewritten.
  `UPDATE canvases SET changed_at = coalesce((SELECT max(at) FROM (
      SELECT max(updated_at, coalesce(deleted_at, 0)) AS at FROM artifacts a WHERE a.thread_id = canvases.thread_id
      UNION ALL SELECT v.at FROM versions v JOIN artifacts a ON a.id = v.artifact_id WHERE a.thread_id = canvases.thread_id
      UNION ALL SELECT c.value FROM artifacts a, json_each(a.changes) c WHERE a.thread_id = canvases.thread_id
    )), 0)`,
  `CREATE TRIGGER canvas_got_card AFTER INSERT ON artifacts BEGIN
    UPDATE canvases SET changed_at = ${NOW} WHERE thread_id = new.thread_id;
  END`,
  `CREATE TRIGGER canvas_changed AFTER UPDATE OF title, content, x, y, w, h, parent, deleted_at ON artifacts
  WHEN (old.title, old.content, old.x, old.y, old.w, old.h, old.parent, old.deleted_at) IS NOT (new.title, new.content, new.x, new.y, new.w, new.h, new.parent, new.deleted_at) BEGIN
    UPDATE canvases SET changed_at = ${NOW} WHERE thread_id = new.thread_id;
  END`,
  // Threads that share a canvas (server/members.ts). A thread without a row has its own.
  "CREATE TABLE members (thread_id TEXT PRIMARY KEY, canvas_id TEXT NOT NULL)",
  "CREATE INDEX members_canvas ON members (canvas_id)",
  // What each agent knows of an arrow: the columns `known` and `offered` of `links`, now for every thread on the canvas.
  `CREATE TABLE link_known (
    thread_id TEXT NOT NULL, from_id TEXT NOT NULL, to_id TEXT NOT NULL, known TEXT, offered TEXT NOT NULL DEFAULT '[]',
    PRIMARY KEY (from_id, to_id, thread_id)
  )`,
  "INSERT INTO link_known SELECT thread_id, from_id, to_id, known, offered FROM links",
  "ALTER TABLE links DROP COLUMN known",
  "ALTER TABLE links DROP COLUMN offered",
  // The chat shows a card only in the thread whose agent wrote it: `changes` = [when, thread][].
  "ALTER TABLE artifacts ADD COLUMN made_in TEXT",
  "UPDATE artifacts SET made_in = thread_id",
  "UPDATE artifacts SET changes = (SELECT json_group_array(json_array(c.value, thread_id)) FROM json_each(changes) c) WHERE changes <> '[]'",
  // The canvases a thread has left, with the version its agent had of each: { canvas: sent_version }.
  "ALTER TABLE canvases ADD COLUMN away TEXT NOT NULL DEFAULT '{}'",
  // The version at which the thread came to its canvas: a message composed before was about another one.
  "ALTER TABLE canvases ADD COLUMN joined INTEGER NOT NULL DEFAULT 0",
];
