// The canvas of each thread in the plugin's own database. Content (`rev`) and layout are separate writes:
// the agent changing an artifact never moves it, and the user moving it never touches its content.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { Draft } from "../shared/comments";
import { isFile } from "../shared/files";
import { type Actor, type Artifact, type Box, defaultSize, MIN_H, MIN_W, placeFree, type Snapshot } from "../shared/model";
import { type CommentEdit, commentsOf } from "./comments";
import { CanvasError, type CardName, type Db, type Footprint, LIVE, type NewArtifact, newId, type Row, rowsOf, titleOf, toArtifact } from "./db";
import { foldersOf } from "./folders";
import { linksOf, type UserLinks } from "./links";
import { MIGRATIONS } from "./migrations";
import { type File, versionsOf } from "./versions";

type CanvasRow = { thread_id: string; enabled: number; version: number; sent_version: number; working: string; ended_version: number; reload: number };

const sizeOf = (b: { w: number; h: number }) => ({ w: Math.max(MIN_W, Math.round(b.w)), h: Math.max(MIN_H, Math.round(b.h)) });

/** `text` = what the user saved (`mixed` = over a text of the agent); `artifact` differs when the agent rewrote or deleted the note since. */
export type UserNote = { artifact: Artifact; text: string; mixed: boolean; gone: boolean };
export type UserChanges = { version: number; notes: UserNote[]; deleted: CardName[]; restored: Artifact[]; /** Pictures, sounds and videos of the user, new or put back. */ files: Artifact[]; links: UserLinks };

export function openStore(bb: Pick<BbPluginApi, "storage" | "log">, onChange: (threadId: string) => void) {
  const db: Db = bb.storage.database();
  bb.storage.migrate(db, MIGRATIONS);
  const comments = commentsOf(db, change);
  const versions = versionsOf(db, comments.contentChanged);

  const canvas = (threadId: string) => db.prepare("SELECT * FROM canvases WHERE thread_id = ?").get(threadId) as CanvasRow | undefined;
  const live = (threadId: string) =>
    (db.prepare(`SELECT * FROM artifacts a WHERE thread_id = ? AND ${LIVE} ORDER BY created_at, rowid`).all(threadId) as Row[]).map(toArtifact);
  const countLive = db.prepare(`SELECT count(*) AS n FROM artifacts a WHERE thread_id = ? AND kind != 'folder' AND ${LIVE}`);
  const { row, gone, liveRow } = rowsOf(db);
  const surface = (threadId: string, parent: string | null) =>
    db.prepare(`SELECT id, x, y, w, h FROM artifacts a WHERE thread_id = ? AND parent IS ? AND ${LIVE}`).all(threadId, parent) as Footprint[];
  const isLive = db.prepare(`SELECT 1 FROM artifacts a WHERE thread_id = ? AND id = ? AND ${LIVE}`);
  const folder = (threadId: string, id: string) => {
    if (liveRow(threadId, id).kind !== "folder") throw new CanvasError(`${id} is not a folder.`);
    return id;
  };

  const forgotten = new Set<string>();
  /** Runs `work` in a transaction under the next canvas version, then tells the clients. */
  function change<T>(threadId: string, work: (version: number) => T): T {
    // A file may arrive after its thread is gone: nobody would ever clear it.
    if (forgotten.has(threadId)) throw new CanvasError("The thread is deleted.");
    const out = db.transaction(() => {
      db.prepare("INSERT INTO canvases (thread_id) VALUES (?) ON CONFLICT DO NOTHING").run(threadId);
      db.prepare("UPDATE canvases SET version = version + 1 WHERE thread_id = ?").run(threadId);
      return work(canvas(threadId)?.version ?? 0);
    })();
    // A failed notification after commit must not make the caller discard a file the card now owns.
    try { onChange(threadId); } catch (e) { bb.log.warn(`canvas-mode: could not announce a change: ${e}`); }
    return out;
  }

  function insert(threadId: string, a: NewArtifact, by: Actor, userSeq: number, mixed = false): Artifact {
    const base = defaultSize(a.kind, a.content);
    const size = sizeOf(a.kind === "folder" ? base : { w: a.w ?? base.w, h: a.h ?? base.h });
    const parent = a.parent ? folder(threadId, a.parent) : null;
    const at = a.x === undefined || a.y === undefined ? placeFree(surface(threadId, parent), size) : { x: Math.round(a.x), y: Math.round(a.y) };
    const id = newId(db);
    db.prepare(
      `INSERT INTO artifacts (id, thread_id, parent, kind, title, content, x, y, w, h, placed_by, created_by, user_seq, user_text, agent_rev, user_mixed, back_by, created_at, updated_at)
       VALUES (@id, @threadId, @parent, @kind, @title, @content, @x, @y, @w, @h, @by, @by, @userSeq, @userText, @agentRev, @mixed, @author, @at, @at)`,
    ).run({
      id, threadId, parent, kind: a.kind, title: titleOf(a.title), content: a.content,
      x: at.x, y: at.y, w: size.w, h: size.h, by, userSeq,
      userText: by === "user" && a.kind === "note" ? a.content : null,
      // A file has no words, its author stands apart.
      author: by === "user" && isFile(a.kind) ? by : null,
      agentRev: by === "agent" || mixed ? 1 : null, mixed: mixed ? 1 : 0, at: Date.now(),
    });
    return toArtifact(row(threadId, id));
  }

  const setWorking = (threadId: string, ids: readonly string[]) => db.prepare("UPDATE canvases SET working = ? WHERE thread_id = ?").run(JSON.stringify(ids), threadId);
  const workingOf = (threadId: string) => JSON.parse(canvas(threadId)?.working ?? "[]") as string[];

  const delivered = (threadId: string, version: number, selected: string[], ids: number[], retryOf?: string) => {
    // A provider retry carries the original request, not notes written during the failed turn.
    if (!retryOf) {
      db.prepare("UPDATE canvases SET sent_version = max(sent_version, ?) WHERE thread_id = ?").run(version, threadId);
      db.prepare("DELETE FROM pending_deletions WHERE thread_id = ? AND user_seq <= ?").run(threadId, version);
      links.told(threadId, version);
    }
    const cards = comments.sent(threadId, version, ids, retryOf);
    if (selected.length || cards.length) setWorking(threadId, [...new Set([...selected, ...cards])]);
  };

  const links = linksOf({ db, liveRow, change });
  const forgetCard = (r: Row) => {
    comments.forgetCard(r.id);
    links.forgetCard(r.id);
    return versions.forgetCard(r);
  };
  const folders = foldersOf({ db, row, liveRow, folder, surface, insert, setTitle: versions.setTitle, change, forgetCard });

  function restore(threadId: string, ids: readonly string[], v: number) {
    // A folder first, so a card finds the one it was in.
    const rows = ids.map((id) => row(threadId, id)).sort((a, b) => Number(b.kind === "folder") - Number(a.kind === "folder"));
    for (const r of rows) {
      const id = r.id;
      if (r.deleted_at === null) continue;
      // Always told: the deletion may wait in a queued message, and a needless "restored" does no harm.
      db.prepare("UPDATE artifacts SET deleted_at = NULL, deleted_by = NULL, user_seq = ? WHERE id = ?").run(v, id);
      // Notes and files of the user that went with the folder may have missed a message meanwhile.
      if (r.kind === "folder") db.prepare("UPDATE artifacts SET user_seq = ? WHERE parent = ? AND deleted_at IS NULL AND (user_text IS NOT NULL OR back_by = 'user')").run(v, id);
      // Its folder is still in the trash or gone for good: the card comes back on the canvas.
      if (r.parent !== null && !isLive.get(threadId, r.parent)) folders.put(threadId, { ...r, deleted_at: null }, null);
    }
    comments.checkLimit(threadId);
  }

  return {
    live,
    /** Cards on the canvas and in its folders; a folder is not a card. */
    count: (threadId: string) => (countLive.get(threadId) as { n: number }).n,
    folders,
    links,
    snapshot(threadId: string, known: readonly string[] = []): Snapshot {
      const has = new Set(known);
      const same: string[] = [];
      const artifacts = live(threadId).map((a) => {
        if (!a.content || !has.has(`${a.id}:${a.rev}`)) return a;
        same.push(a.id);
        return { ...a, content: "" };
      });
      const pins = comments.list(threadId);
      const working = new Set(workingOf(threadId));
      for (const c of pins) if (c.state === "working") working.add(c.artifactId);
      return { version: canvas(threadId)?.version ?? 0, artifacts, links: links.list(threadId), comments: pins, trashed: folders.trashed(threadId), working: [...working].filter((id) => artifacts.some((a) => a.id === id)), ...(same.length && { same }) };
    },
    drafts: (threadId: string) => comments.list(threadId).filter((c) => c.state === "draft"),
    putComment(threadId: string, draft: Draft, edit?: CommentEdit) {
      change(threadId, (v) => {
        if (liveRow(threadId, draft.artifactId).kind === "folder") throw new CanvasError("A folder takes no comments.");
        comments.put(threadId, v, draft, edit);
      });
    },
    seenComment: comments.seen,
    dropComment: comments.drop,
    reply: comments.reply,
    /** Every time the agent made or changed a card that is still there, oldest first. */
    written(threadId: string) {
      const rows = db.prepare(`SELECT id, rev, title, created_by, created_at, changes FROM artifacts a WHERE thread_id = ? AND (created_by = 'agent' OR changes <> '[]') AND ${LIVE} ORDER BY rowid`)
        .all(threadId) as (Pick<Row, "id" | "rev" | "title" | "created_by" | "changes"> & { created_at: number })[];
      return rows.flatMap(({ id, rev, title, created_by, created_at, changes }) => {
        const later = (JSON.parse(changes) as number[]).map((at) => ({ at, isNew: false, card: { id, rev, title } }));
        return created_by === "agent" ? [{ at: created_at, isNew: true, card: { id, rev, title } }, ...later] : later;
      }).sort((a, b) => a.at - b.at);
    },
    get: (threadId: string, id: string, rev?: number) => toArtifact(liveRow(threadId, id, rev)),
    kept: versions.kept,
    versions: (threadId: string, id: string) => versions.list(liveRow(threadId, id)),
    version: (threadId: string, id: string, n: number) => versions.content(liveRow(threadId, id).id, n),
    /** Also those in the trash. */
    cards: (threadId: string, ids: readonly string[]) => ids.flatMap((id) => {
      const r = db.prepare("SELECT * FROM artifacts WHERE thread_id = ? AND id = ?").get(threadId, id) as Row | undefined;
      return r ? [toArtifact(r)] : [];
    }),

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
    update: (threadId: string, id: string, rev: number, patch: { title?: string; content?: string }, previousFile?: string) =>
      change(threadId, () => {
        const r = liveRow(threadId, id, rev);
        const dropped = versions.update(r, patch, previousFile);
        setWorking(threadId, [id]);
        return { artifact: toArtifact(row(threadId, id)), dropped };
      }),

    revert: (threadId: string, id: string, n: number, by: Actor, rev?: number, previousFile?: string, title?: string) =>
      change(threadId, (v) => {
        const r = liveRow(threadId, id, rev);
        if (n !== r.n) versions.swap(r, n, by, v, previousFile, title);
        else if (title !== undefined && title !== r.title) versions.setTitle(id, title);
        else return toArtifact(r);
        if (by === "agent") setWorking(threadId, [id]);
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
        const current = r.body_rev <= baseRev && baseRev <= r.rev;
        const mixed = current ? toArtifact(r).writtenBy !== "user" : r.agent_rev !== null && r.agent_rev <= baseRev;
        if (gone(threadId, r) || (!current && r.content !== text)) {
          const parent = r.parent !== null && row(threadId, r.parent).deleted_at === null ? r.parent : null;
          return insert(threadId, { kind: "note", title: r.title, content: text, parent, x: r.x + r.w + 16, y: r.y, w: r.w, h: r.h }, "user", v, mixed);
        }
        if (r.content !== text) versions.saveNote(r, text, mixed, v);
        return toArtifact(row(threadId, id));
      }),

    layout(threadId: string, items: readonly ({ id: string; parent?: string | null } & Partial<Box>)[], by: Actor): number {
      return change(threadId, (v) => {
        const returned = new Set<string>();
        for (const { id, parent, x, y, w, h } of items) {
          const userLayout = by === "user" && parent === undefined;
          const r = userLayout ? row(threadId, id) : liveRow(threadId, id);
          if (parent != null) folder(threadId, parent);
          const size = r.kind === "folder" ? r : sizeOf({ w: w ?? r.w, h: h ?? r.h });
          const at = userLayout || x !== undefined || y !== undefined ? { x: x ?? r.x, y: y ?? r.y, by } : undefined;
          folders.put(threadId, r, parent === undefined ? r.parent : parent, at, returned, size);
        }
        return v;
      });
    },

    remove: (threadId: string, ids: readonly string[], by: Actor) =>
      change(threadId, (v) => {
        for (const id of ids) {
          const r = row(threadId, id);
          if (r.deleted_at === null) db.prepare("UPDATE artifacts SET deleted_at = ?, deleted_by = ?, user_seq = ? WHERE id = ?").run(Date.now(), by, by === "user" ? v : r.user_seq, id);
        }
      }),
    restore: (threadId: string, ids: readonly string[]) => change(threadId, (v) => restore(threadId, ids, v)),
    regroup: (threadId: string, id: string, items: readonly { id: string; x: number; y: number }[]) =>
      change(threadId, (v) => {
        restore(threadId, [id], v);
        folder(threadId, id);
        for (const { id: child, x, y } of items) {
          if (isLive.get(threadId, child)) folders.put(threadId, row(threadId, child), id, { x, y, by: "user" });
        }
      }),

    /** Notes and card changes since the last delivered canvas message, plus arrow changes not known to the agent. */
    userChanges(threadId: string): UserChanges {
      const c = canvas(threadId);
      const sent = c?.sent_version ?? 0;
      const rows = db.prepare("SELECT * FROM artifacts WHERE thread_id = ? AND user_seq > ? AND deleted_by IS NOT 'user' ORDER BY user_seq").all(threadId, sent) as Row[];
      const folderDeletedByUser = (r: Row) => r.parent !== null && row(threadId, r.parent).deleted_by === "user";
      const back = rows.filter((r) => r.user_text === null && !gone(threadId, r));
      const own = (r: Row) => r.created_by === "user" && isFile(r.kind);
      return {
        version: c?.version ?? 0,
        // A note in a folder the user deleted went with it. A folder the agent deleted takes no words of the user along.
        notes: rows.filter((r) => (r.user_text || r.user_cleared) && !folderDeletedByUser(r)).map((r) => ({
          artifact: toArtifact(r), text: r.user_text ?? "", mixed: r.user_mixed === 1, gone: gone(threadId, r),
        })),
        deleted: folders.deleted(threadId, sent),
        restored: back.filter((r) => !own(r)).map(toArtifact),
        files: back.filter(own).map(toArtifact),
        links: links.byUser(threadId),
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
      // A failed start may precede the receipt that would mark a selection as working.
      if (failed ? !canvas(threadId) : !workingOf(threadId).length && !comments.hasOpen(threadId)) return;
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
    /** The thread is gone: return all its files, including the trash and saved versions. */
    forget(threadId: string): File[] {
      forgotten.add(threadId);
      return db.transaction(() => {
        const cards = db.prepare("SELECT id, kind, content FROM artifacts WHERE thread_id = ?").all(threadId) as Pick<Row, "id" | "kind" | "content">[];
        comments.forget(threadId);
        db.prepare("DELETE FROM links WHERE thread_id = ?").run(threadId);
        db.prepare("DELETE FROM pending_deletions WHERE thread_id = ?").run(threadId);
        db.prepare("DELETE FROM artifacts WHERE thread_id = ?").run(threadId);
        db.prepare("DELETE FROM canvases WHERE thread_id = ?").run(threadId);
        return cards.flatMap(versions.forgetCard);
      })();
    },
  };
}
export type Store = ReturnType<typeof openStore>;
