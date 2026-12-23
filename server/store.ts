// The canvas of each thread in the plugin's own database. Content (`rev`) and layout are separate writes:
// the agent changing an artifact never moves it, and the user moving it never touches its content.
import { randomBytes } from "node:crypto";
import type { Draft } from "../shared/comments";
import { commentMigrations, commentsOf } from "./comments";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { foldersOf } from "./folders";
import { type Actor, type Artifact, type Box, defaultSize, type Kind, MIN_H, MIN_W, placeFree, type Snapshot } from "../shared/model";

export type Db = ReturnType<BbPluginApi["storage"]["database"]>;
export type Row = {
  id: string; thread_id: string; kind: Kind; title: string; content: string; rev: number;
  x: number; y: number; w: number; h: number; placed_by: Actor; created_by: Actor; user_seq: number; deleted_at: number | null;
  /** The last text the user wrote into a note. The agent may rewrite the note, this stays theirs. */
  user_text: string | null; deleted_by: Actor | null;
  /** First rev with a text of the agent. A text the user saves over such a rev is not only theirs: user_mixed. */
  agent_rev: number | null; user_mixed: number;
  parent: string | null;
  /** Where the card lay on the canvas before it went into a folder. */
  home_x: number | null; home_y: number | null;
};
type CanvasRow = { thread_id: string; enabled: number; version: number; sent_version: number; working: string; ended_version: number; reload: number };

/** Append-only (bb.storage.migrate). */
const MIGRATIONS = [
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
];
/** A card in a deleted folder is gone with it, but keeps no mark of its own: the folder brings it back. */
const LIVE = "deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM artifacts f WHERE f.id = a.parent AND f.deleted_at IS NOT NULL)";

/** Expected refusal with a message for the agent or for the user. */
export class CanvasError extends Error {}

export const toArtifact = (r: Row): Artifact => ({
  id: r.id, kind: r.kind, parent: r.parent, title: r.title, content: r.content, rev: r.rev, x: r.x, y: r.y, w: r.w, h: r.h, placedBy: r.placed_by, createdBy: r.created_by,
  writtenBy: r.user_text !== r.content ? "agent" : r.user_mixed ? "both" : "user",
});
/** Lowercase without look-alikes, first char is a letter: easy for the agent to repeat. */
const newId = () => {
  const abc = "abcdefghjkmnpqrstuvwxyz23456789";
  return [...randomBytes(5)].map((b, i) => abc[b % (i ? abc.length : 23)]).join("");
};
/** One line: a title goes into lists for the agent, where a new line would start a made-up entry. */
const titleOf = (s: string) => s.replace(/\s+/g, " ").trim() || "Untitled";
const sizeOf = (b: { w: number; h: number }) => ({ w: Math.max(MIN_W, Math.round(b.w)), h: Math.max(MIN_H, Math.round(b.h)) });

export type NewArtifact = { kind: Kind; title: string; content: string; parent?: string | null } & Partial<Box>;
/** `text` = what the user saved (`mixed` = over a text of the agent); `now` differs when the agent rewrote or deleted the note since. */
export type UserNote = { now: Artifact; text: string; mixed: boolean; gone: boolean };
export type UserChanges = { version: number; notes: UserNote[]; deleted: Artifact[]; restored: Artifact[] };

export function openStore(bb: Pick<BbPluginApi, "storage">, onChange: (threadId: string) => void, now: () => number = Date.now) {
  const db: Db = bb.storage.database();
  bb.storage.migrate(db, MIGRATIONS);
  const comments = commentsOf(db);

  const canvas = (threadId: string) => db.prepare("SELECT * FROM canvases WHERE thread_id = ?").get(threadId) as CanvasRow | undefined;
  const live = (threadId: string) =>
    (db.prepare(`SELECT * FROM artifacts a WHERE thread_id = ? AND ${LIVE} ORDER BY created_at, rowid`).all(threadId) as Row[]).map(toArtifact);
  const row = (threadId: string, id: string) => {
    const r = db.prepare("SELECT * FROM artifacts WHERE id = ? AND thread_id = ?").get(id, threadId) as Row | undefined;
    if (!r) throw new CanvasError(`Artifact ${id} is not on this thread's canvas. For a list call canvas_mode_read without ids.`);
    return r;
  };
  const gone = (threadId: string, r: Row) => r.deleted_at !== null || (r.parent !== null && row(threadId, r.parent).deleted_at !== null);
  const alive = (threadId: string, id: string) => {
    const r = row(threadId, id);
    if (gone(threadId, r)) throw new CanvasError(`Artifact ${id} is deleted.`);
    return r;
  };

  const surface = (threadId: string, parent: string | null) => live(threadId).filter((a) => a.parent === parent);
  const folder = (threadId: string, id: string) => {
    if (alive(threadId, id).kind !== "folder") throw new CanvasError(`${id} is not a folder.`);
    return id;
  };

  /** Runs `work` in a transaction under the next canvas version, then tells the clients. */
  function change<T>(threadId: string, work: (version: number) => T): T {
    const out = db.transaction(() => {
      db.prepare("INSERT INTO canvases (thread_id) VALUES (?) ON CONFLICT DO NOTHING").run(threadId);
      db.prepare("UPDATE canvases SET version = version + 1 WHERE thread_id = ?").run(threadId);
      return work(canvas(threadId)?.version ?? 0);
    })();
    onChange(threadId);
    return out;
  }

  function insert(threadId: string, a: NewArtifact, by: Actor, userSeq: number, mixed = false): Artifact {
    const base = defaultSize(a.kind, a.content);
    const size = sizeOf(a.kind === "folder" ? base : { w: a.w ?? base.w, h: a.h ?? base.h });
    const parent = a.parent ? folder(threadId, a.parent) : null;
    const at = a.x === undefined || a.y === undefined ? placeFree(surface(threadId, parent), size) : { x: Math.round(a.x), y: Math.round(a.y) };
    let id = newId();
    while (db.prepare("SELECT 1 FROM artifacts WHERE id = ?").get(id)) id = newId();
    db.prepare(
      `INSERT INTO artifacts (id, thread_id, parent, kind, title, content, x, y, w, h, placed_by, created_by, user_seq, user_text, agent_rev, user_mixed, created_at, updated_at)
       VALUES (@id, @threadId, @parent, @kind, @title, @content, @x, @y, @w, @h, @by, @by, @userSeq, @userText, @agentRev, @mixed, @at, @at)`,
    ).run({ id, threadId, parent, kind: a.kind, title: titleOf(a.title), content: a.content, x: at.x, y: at.y, w: size.w, h: size.h, by, userSeq, userText: by === "user" && a.kind !== "folder" ? a.content : null, agentRev: by === "agent" || mixed ? 1 : null, mixed: mixed ? 1 : 0, at: now() });
    return toArtifact(row(threadId, id));
  }

  const setContent = (id: string, title: string, content: string) =>
    db.prepare("UPDATE artifacts SET title = ?, content = ?, rev = rev + 1, updated_at = ? WHERE id = ?").run(titleOf(title), content, now(), id);
  const setTitle = (id: string, title: string) => db.prepare("UPDATE artifacts SET title = ?, rev = rev + 1, updated_at = ? WHERE id = ?").run(titleOf(title), now(), id);
  const setWorking = (threadId: string, ids: readonly string[]) => db.prepare("UPDATE canvases SET working = ? WHERE thread_id = ?").run(JSON.stringify(ids), threadId);
  const workingOf = (threadId: string) => JSON.parse(canvas(threadId)?.working ?? "[]") as string[];

  const delivered = (threadId: string, version: number, selected: string[], ids: number[], retryOf?: string) => {
    // A provider retry carries the original request, not notes written during the failed turn.
    if (!retryOf) db.prepare("UPDATE canvases SET sent_version = max(sent_version, ?) WHERE thread_id = ?").run(version, threadId);
    const cards = comments.sent(threadId, version, ids, retryOf);
    if (selected.length || cards.length) setWorking(threadId, [...new Set([...selected, ...cards])]);
  };

  const folders = foldersOf({ db, live, row, alive, folder, surface, insert, setTitle, change, forgetComments: comments.forgetCard, now });

  return {
    live,
    folders,
    version: (threadId: string) => canvas(threadId)?.version ?? 0,
    snapshot(threadId: string): Snapshot {
      const artifacts = live(threadId);
      const pins = comments.list(threadId);
      const working = new Set(workingOf(threadId));
      for (const c of pins) if (c.state === "working") working.add(c.artifactId);
      return { version: canvas(threadId)?.version ?? 0, artifacts, comments: pins, trashed: folders.trashed(threadId), working: [...working].filter((id) => artifacts.some((a) => a.id === id)) };
    },
    drafts: (threadId: string) => comments.list(threadId).filter((c) => c.state === "draft"),
    putComment(threadId: string, draft: Draft, edit?: { id: number; seq: number }) {
      change(threadId, (v) => {
        if (alive(threadId, draft.artifactId).kind === "folder") throw new CanvasError("A folder takes no comments.");
        comments.put(threadId, v, draft, edit);
      });
    },
    dropComment(threadId: string, id: number, seq: number) {
      change(threadId, () => comments.drop(threadId, id, seq));
    },
    get: (threadId: string, id: string) => toArtifact(alive(threadId, id)),

    /** Canvas mode of the thread: decides whether its agent gets the canvas_mode_* tools. On since the first note or message from the canvas, a look at an empty one costs the thread nothing. */
    enabled: (threadId: string) => canvas(threadId)?.enabled === 1,
    enable(threadId: string) {
      if (canvas(threadId)?.enabled === 1) return;
      change(threadId, () => db.prepare("UPDATE canvases SET enabled = 1, reload = 1 WHERE thread_id = ?").run(threadId));
    },
    /** The agent session of a new canvas still has to restart to get the tools. Kept here, so a plugin reload does not forget it. */
    needsReload: (threadId: string) => canvas(threadId)?.reload === 1,
    reloaded: (threadId: string) => void db.prepare("UPDATE canvases SET reload = 0 WHERE thread_id = ?").run(threadId),

    create: (threadId: string, a: NewArtifact, by: Actor) =>
      change(threadId, (v) => {
        const made = insert(threadId, a, by, by === "user" ? v : 0);
        if (by === "agent") setWorking(threadId, [made.id]);
        return made;
      }),

    /** Agent changes content. `rev` = what it last read; a newer one means someone changed it meanwhile. */
    update: (threadId: string, id: string, rev: number, patch: { title?: string; content?: string }, previousImage?: string) =>
      change(threadId, () => {
        const r = alive(threadId, id);
        if (r.rev !== rev) throw new CanvasError(`Artifact ${id} changed meanwhile (rev ${r.rev}, you have ${rev}). Read it with canvas_mode_read and redo the change.`);
        setContent(id, patch.title ?? r.title, patch.content ?? r.content);
        if (patch.content !== undefined && patch.content !== r.content) comments.contentChanged(id, true, previousImage);
        if (r.agent_rev === null && patch.content !== undefined && patch.content !== r.content) db.prepare("UPDATE artifacts SET agent_rev = rev WHERE id = ?").run(id);
        setWorking(threadId, [id]);
        return toArtifact(row(threadId, id));
      }),

    /**
     * The user saves a note they edited from `baseRev`. When the agent rewrote it meanwhile, both texts stay:
     * the user's text becomes a new note next to it.
     */
    saveNote: (threadId: string, id: string, baseRev: number, text: string): Artifact =>
      change(threadId, (v) => {
        const r = row(threadId, id);
        if (r.kind !== "note") throw new CanvasError(`${id} is not a note.`);
        const mixed = r.agent_rev !== null && r.agent_rev <= baseRev;
        const lost = gone(threadId, r);
        if (lost || (r.rev !== baseRev && r.content !== text)) {
          const parent = r.parent !== null && row(threadId, r.parent).deleted_at === null ? r.parent : null;
          return insert(threadId, { kind: "note", title: r.title, content: text, parent, x: r.x + r.w + 16, y: r.y, w: r.w, h: r.h }, "user", v, mixed);
        }
        if (r.content !== text) {
          setContent(id, r.title, text);
          comments.contentChanged(id, false);
          db.prepare("UPDATE artifacts SET user_seq = ?, user_text = ?, user_mixed = ? WHERE id = ?").run(v, text, mixed ? 1 : 0, id);
        }
        return toArtifact(row(threadId, id));
      }),

    layout(threadId: string, items: readonly ({ id: string } & Partial<Box>)[], by: Actor): number {
      return change(threadId, (v) => {
        for (const item of items) {
          const r = by === "user" ? row(threadId, item.id) : alive(threadId, item.id);
          const size = r.kind === "folder" ? r : sizeOf({ w: item.w ?? r.w, h: item.h ?? r.h });
          db.prepare("UPDATE artifacts SET x = ?, y = ?, w = ?, h = ?, placed_by = ? WHERE id = ?").run(
            Math.round(item.x ?? r.x), Math.round(item.y ?? r.y), size.w, size.h, by, item.id,
          );
        }
        return v;
      });
    },

    remove: (threadId: string, ids: readonly string[], by: Actor) =>
      change(threadId, (v) => {
        for (const id of ids) {
          const r = row(threadId, id);
          if (r.deleted_at === null) db.prepare("UPDATE artifacts SET deleted_at = ?, deleted_by = ?, user_seq = ? WHERE id = ?").run(now(), by, by === "user" ? v : r.user_seq, id);
        }
        return v;
      }),
    restore: (threadId: string, ids: readonly string[]) =>
      change(threadId, (v) => {
        // A folder first, so a card finds the one it was in.
        const rows = ids.map((id) => row(threadId, id)).sort((a, b) => Number(b.kind === "folder") - Number(a.kind === "folder"));
        for (const r of rows) {
          const id = r.id;
          if (r.deleted_at === null) continue;
          // Always told: the deletion may wait in a queued message, and a needless "restored" does no harm.
          db.prepare("UPDATE artifacts SET deleted_at = NULL, deleted_by = NULL, user_seq = ? WHERE id = ?").run(v, id);
          // Notes that went with the folder may have missed a message meanwhile.
          if (r.kind === "folder") db.prepare("UPDATE artifacts SET user_seq = ? WHERE parent = ? AND deleted_at IS NULL AND user_text IS NOT NULL").run(v, id);
          // Its folder is still in the trash or gone for good: the card comes back on the canvas.
          if (r.parent !== null && !live(threadId).some((a) => a.id === r.parent)) folders.put(threadId, { ...r, deleted_at: null }, null);
        }
        comments.checkLimit(threadId);
        return v;
      }),

    /** Notes the user added or changed and artifacts they deleted since the last message from the canvas. */
    userChanges(threadId: string): UserChanges {
      const c = canvas(threadId);
      const rows = db.prepare("SELECT * FROM artifacts WHERE thread_id = ? AND user_seq > ? ORDER BY user_seq").all(threadId, c?.sent_version ?? 0) as Row[];
      return {
        version: c?.version ?? 0,
        // A note in a folder the user deleted went with it. A folder the agent deleted takes no words of the user along.
        notes: rows.filter((r) => r.user_text && r.deleted_by !== "user" && !(r.parent !== null && row(threadId, r.parent).deleted_by === "user")).map((r) => ({ now: toArtifact(r), text: r.user_text ?? "", mixed: r.user_mixed === 1, gone: gone(threadId, r) })),
        deleted: rows.filter((r) => r.deleted_by === "user").map(toArtifact),
        restored: rows.filter((r) => r.user_text === null && r.deleted_at === null).map(toArtifact),
      };
    },
    queued: comments.queued,
    tracked: comments.tracked,
    unlock(threadId: string, id: string) {
      if (comments.queued(threadId).includes(id)) change(threadId, () => comments.unlock(threadId, id));
    },
    retry(threadId: string, id: string, request: string) {
      const ended = canvas(threadId)?.ended_version;
      if (!ended) return;
      const pins = comments.retryPins(threadId, ended, request);
      if (pins.length) change(threadId, (v) => comments.queue(threadId, id, v, [], pins));
    },
    queue(threadId: string, id: string, version: number, selected: string[], ids: number[]) {
      if (!canvas(threadId)) return;
      change(threadId, () => comments.queue(threadId, id, version, selected, ids));
    },
    release(threadId: string, id: string, dispatched: boolean, retryOf?: string) {
      if (!comments.tracked(threadId).includes(id)) return false;
      change(threadId, (v) => {
        const msg = comments.release(threadId, id, v, dispatched);
        if (dispatched) delivered(threadId, msg.version, msg.selected, msg.ids, retryOf);
      });
      return true;
    },
    ended: (threadId: string) => canvas(threadId)?.ended_version ?? 0,
    markSent(threadId: string, version: number, selected: string[], ids: number[], lastEnd: number) {
      const current = canvas(threadId);
      if (!current || version > current.version || current.ended_version > lastEnd) return;
      change(threadId, () => delivered(threadId, version, selected, ids));
    },
    finishTurn(threadId: string, failed: boolean, request?: string) {
      if (!workingOf(threadId).length && !comments.hasOpen(threadId)) return;
      return change(threadId, (v) => {
        db.prepare("UPDATE canvases SET working = '[]', ended_version = ? WHERE thread_id = ?").run(v, threadId);
        return comments.finish(threadId, v, failed, request) ? v : undefined;
      });
    },
    confirm(threadId: string, seq: number, success: boolean) {
      if (canvas(threadId)) change(threadId, () => comments.confirm(threadId, seq, success));
    },

    setWorking(threadId: string, ids: readonly string[]) {
      if (!canvas(threadId) || JSON.stringify(workingOf(threadId)) === JSON.stringify(ids)) return;
      change(threadId, () => setWorking(threadId, ids));
    },
    /** bb restarted: no turn of the old process runs any more, or its next tool call marks the artifact again. */
    clearAllWorking() {
      db.prepare("UPDATE canvases SET working = '[]'").run();
      // No proof that the same turn is still running after a restart.
      comments.reset();
    },
    /** The thread is gone: deletes its canvas and returns what was on it (also the deleted artifacts). */
    forget(threadId: string): Artifact[] {
      const gone = (db.prepare("SELECT * FROM artifacts WHERE thread_id = ?").all(threadId) as Row[]).map(toArtifact);
      db.transaction(() => {
        comments.forget(threadId);
        db.prepare("DELETE FROM artifacts WHERE thread_id = ?").run(threadId);
        db.prepare("DELETE FROM canvases WHERE thread_id = ?").run(threadId);
      })();
      return gone;
    },
  };
}
export type Store = ReturnType<typeof openStore>;
