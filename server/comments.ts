import { createHash } from "node:crypto";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { type Annotation, COMMENT_COUNT, type Draft, draftSchema } from "../shared/comments";
import type { Artifact, ImageContent } from "../shared/model";

type Db = ReturnType<BbPluginApi["storage"]["database"]>;
type Row = Pick<Annotation, "id" | "seq" | "n" | "state" | "text"> & { artifact_id: string; anchor: string };

/** The card is on the canvas and so is its folder. */
const LIVE = "a.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM artifacts f WHERE f.id = a.parent AND f.deleted_at IS NOT NULL)";

export const commentMigrations = [
  `CREATE TABLE comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id TEXT NOT NULL, artifact_id TEXT NOT NULL,
    n INTEGER NOT NULL, seq INTEGER NOT NULL, anchor TEXT NOT NULL, text TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'draft', baseline TEXT, changed INTEGER NOT NULL DEFAULT 0
  )`,
  "CREATE INDEX comments_thread ON comments (thread_id, state)",
  "ALTER TABLE canvases ADD COLUMN ended_version INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE comments ADD COLUMN queue_id TEXT",
  "CREATE TABLE comment_queue (thread_id TEXT NOT NULL, id TEXT NOT NULL, version INTEGER NOT NULL, selected TEXT NOT NULL, PRIMARY KEY(thread_id, id))",
  "ALTER TABLE comments ADD COLUMN retry_of TEXT",
];

// A rename, a new copy of the same image, or an edit followed by a revert is not a content change.
const fingerprint = (a: Pick<Artifact, "content" | "kind">) =>
  a.kind === "image" ? (JSON.parse(a.content) as ImageContent).digest ?? null : createHash("sha256").update(a.content).digest("hex");

/** All writes run inside the store's versioned transaction. seq protects a later edit from a late delivery receipt. */
export function commentsOf(db: Db) {
  const list = (threadId: string): Annotation[] => {
    const rows = db.prepare(`SELECT c.id, c.seq, c.n, c.text, c.artifact_id, c.anchor,
      CASE WHEN c.state = 'checking' THEN 'working' ELSE c.state END AS state FROM comments c JOIN artifacts a ON c.artifact_id = a.id
      WHERE c.thread_id = ? AND ${LIVE} ORDER BY c.n`).all(threadId) as Row[];
    return rows.map(({ id, seq, n, state, text, artifact_id, anchor }) => ({
      id, seq, n, state, ...draftSchema.parse({ artifactId: artifact_id, text, anchor: JSON.parse(anchor) }),
    }));
  };
  const checkLimit = (threadId: string) => {
    const { count } = db.prepare(`SELECT count(*) AS count FROM comments c JOIN artifacts a ON a.id = c.artifact_id
      WHERE c.thread_id = ? AND ${LIVE}`).get(threadId) as { count: number };
    if (count > COMMENT_COUNT) throw new Error(`A canvas can hold at most ${COMMENT_COUNT} visible comments.`);
  };
  return {
    list, checkLimit,
    put(threadId: string, version: number, draft: Draft, edit?: { id: number; seq: number }) {
      const { artifactId, text, anchor } = draftSchema.parse(draft);
      if (edit) {
        const result = db.prepare(`UPDATE comments SET text = ?, seq = ?, queue_id = NULL, retry_of = NULL
          WHERE thread_id = ? AND artifact_id = ? AND id = ? AND seq = ? AND state = 'draft'`)
          .run(text, version, threadId, artifactId, edit.id, edit.seq);
        if (!result.changes) throw new Error("The comment changed meanwhile.");
        return;
      }
      const { n } = db.prepare("SELECT coalesce(max(n), 0) + 1 AS n FROM comments WHERE thread_id = ?").get(threadId) as { n: number };
      db.prepare("INSERT INTO comments (thread_id, artifact_id, n, seq, anchor, text) VALUES (?, ?, ?, ?, ?, ?)")
        .run(threadId, artifactId, n, version, JSON.stringify(anchor), text);
      checkLimit(threadId);
    },
    drop(threadId: string, id: number, seq: number) {
      db.prepare("DELETE FROM comments WHERE thread_id = ? AND id = ? AND seq = ? AND state IN ('done', 'draft')").run(threadId, id, seq);
    },
    queue(threadId: string, id: string, version: number, selected: string[], ids: number[]) {
      const insert = db.prepare("INSERT OR IGNORE INTO comment_queue VALUES (?, ?, ?, ?)");
      if (!insert.run(threadId, id, version, JSON.stringify(selected)).changes) return;
      const mark = db.prepare("UPDATE comments SET state = 'queued', queue_id = ? WHERE thread_id = ? AND id = ? AND state = 'draft' AND seq <= ?");
      for (const pin of ids) mark.run(id, threadId, pin, version);
    },
    // Pins of the failed request; an edit or another message takes them out. bb does not always name the request when
    // the turn fails ('' then): its pins are known by the end sequence, and keep the name for a retry after a cancelled one.
    retryPins: (threadId: string, ended: number, request: string) => (db.prepare(`UPDATE comments SET retry_of = ?
      WHERE thread_id = ? AND state = 'draft' AND (retry_of = ? OR (retry_of = '' AND seq = ?)) RETURNING id`)
      .all(request, threadId, request, ended) as { id: number }[]).map((r) => r.id),
    queued: (threadId: string) => (db.prepare("SELECT DISTINCT queue_id AS id FROM comments WHERE thread_id = ? AND state = 'queued'")
      .all(threadId) as { id: string }[]).map((r) => r.id),
    tracked: (threadId: string) => (db.prepare("SELECT id FROM comment_queue WHERE thread_id = ?").all(threadId) as { id: string }[]).map((r) => r.id),
    // A row missing from list() can still be claimed. Keep its exact binding until edit, cancellation or dispatch.
    unlock(threadId: string, id: string) {
      db.prepare("UPDATE comments SET state = 'draft' WHERE thread_id = ? AND queue_id = ? AND state = 'queued'").run(threadId, id);
    },
    release(threadId: string, id: string, seq: number, dispatched: boolean) {
      const row = db.prepare("DELETE FROM comment_queue WHERE thread_id = ? AND id = ? RETURNING version, selected").get(threadId, id) as { version: number; selected: string };
      const pins = db.prepare(`UPDATE comments SET state = 'draft', queue_id = NULL, seq = CASE WHEN ? THEN seq ELSE ? END
        WHERE thread_id = ? AND queue_id = ? AND seq <= ? RETURNING id`).all(dispatched ? 1 : 0, seq, threadId, id, row.version) as { id: number }[];
      return { version: row.version, selected: JSON.parse(row.selected) as string[], ids: pins.map((c) => c.id) };
    },
    sent(threadId: string, version: number, ids: readonly number[], retryOf?: string) {
      if (!retryOf) db.prepare("DELETE FROM comments WHERE thread_id = ? AND state = 'done' AND seq <= ?").run(threadId, version);
      const send = db.prepare(`UPDATE comments SET state = 'working', baseline = ?, changed = 0, queue_id = NULL, retry_of = ?
        WHERE thread_id = ? AND id = ? AND state = 'draft' AND seq <= ?`);
      const cards = new Set<string>();
      for (const id of ids) {
        const a = db.prepare(`SELECT a.id, a.kind, a.content FROM artifacts a JOIN comments c ON c.artifact_id = a.id
          WHERE c.thread_id = ? AND c.id = ? AND c.state = 'draft' AND c.seq <= ?`).get(threadId, id, version) as Artifact | undefined;
        if (!a) continue;
        send.run(fingerprint(a), retryOf ?? null, threadId, id, version);
        cards.add(a.id);
      }
      return [...cards];
    },
    contentChanged(id: string, agent: boolean, previousImage?: string) {
      db.prepare("UPDATE comments SET changed = ?, baseline = coalesce(baseline, ?) WHERE artifact_id = ? AND state = 'working'")
        .run(agent ? 1 : 0, previousImage ?? null, id);
    },
    finish(threadId: string, seq: number, failed: boolean, request?: string) {
      const pending = db.prepare(`SELECT c.id, c.changed, c.baseline, a.kind, a.content FROM comments c
        JOIN artifacts a ON c.artifact_id = a.id WHERE c.thread_id = ? AND c.state = 'working'`)
        .all(threadId) as (Pick<Artifact, "kind" | "content"> & { id: number; changed: number; baseline: string | null })[];
      let checking = false;
      for (const c of pending) {
        // Legacy images have no digest: do not claim a change without evidence.
        const check = !failed && c.changed && c.baseline && c.baseline !== fingerprint(c);
        if (check) checking = true;
        // A retry can itself fail. bb queues the next attempt against the original request in the chain.
        db.prepare(`UPDATE comments SET state = ?, seq = ?, baseline = NULL,
          retry_of = CASE WHEN ? THEN coalesce(retry_of, ?) END WHERE id = ?`)
          .run(check ? "checking" : "draft", seq, failed ? 1 : 0, request ?? "", c.id);
      }
      return checking;
    },
    confirm(threadId: string, seq: number, success: boolean) {
      db.prepare("UPDATE comments SET state = ? WHERE thread_id = ? AND seq = ? AND state = 'checking'").run(success ? "done" : "draft", threadId, seq);
    },
    hasOpen: (threadId: string) => !!db.prepare("SELECT 1 FROM comments WHERE thread_id = ? AND state != 'done'").get(threadId),
    reset: () => db.prepare("UPDATE comments SET state = 'draft', baseline = NULL WHERE state IN ('working', 'checking')").run(),
    forgetCard: (id: string) => void db.prepare("DELETE FROM comments WHERE artifact_id = ?").run(id),
    forget(threadId: string) {
      db.prepare("DELETE FROM comment_queue WHERE thread_id = ?").run(threadId);
      db.prepare("DELETE FROM comments WHERE thread_id = ?").run(threadId);
    },
  };
}
