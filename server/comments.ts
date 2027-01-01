// Track drafts through delivery and finish them only for confirmed changes or answers.
import { createHash } from "node:crypto";
import { type Annotation, COMMENT_COUNT, type Draft, draftSchema } from "../shared/comments";
import type { Artifact, MediaContent } from "../shared/model";
import { CanvasError, type Db, LIVE } from "./db";

type Row = Pick<Annotation, "id" | "seq" | "n" | "state" | "text" | "reply"> & { artifact_id: string; anchor: string; changed: number; seen: number };

type Pending = { n: number; text: string; state: "queued" | "working" | "checking"; queue_id: string | null; retry_of: string | null; sent_at: number };
export type CommentEdit = { id: number; seq: number; /** A reply to an answer. */ isReply?: boolean };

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

// A rename, a new copy of the same file, or an edit followed by a revert is not a content change.
const fingerprint = (a: Pick<Artifact, "content" | "kind">) =>
  a.kind === "image" || a.kind === "video" || a.kind === "audio" ? (JSON.parse(a.content) as MediaContent).digest ?? null : createHash("sha256").update(a.content).digest("hex");

/** All writes run inside the store's versioned transaction. seq protects a later edit from a late delivery receipt. */
export function commentsOf(db: Db, change: <T>(threadId: string, work: (version: number) => T) => T, home: (threadId: string) => string) {
  const list = (threadId: string): Annotation[] => {
    // Keep room for every open pin. Older answers beyond the snapshot window stay in storage.
    const rows = db.prepare(`WITH visible AS (
      SELECT c.* FROM comments c JOIN artifacts a ON c.artifact_id = a.id WHERE c.thread_id = ? AND a.thread_id = ? AND ${LIVE}
    ) SELECT id, seq, n, text, artifact_id, anchor, changed, seen,
      CASE WHEN state IN ('working', 'checking') THEN NULL ELSE reply END AS reply,
      CASE WHEN state = 'checking' THEN 'working' ELSE state END AS state FROM visible
      WHERE state != 'done' OR id IN (SELECT id FROM visible WHERE state = 'done'
        ORDER BY (seen = 0 AND reply IS NOT NULL) DESC, seq DESC, n DESC LIMIT ?) ORDER BY n`).all(threadId, home(threadId), COMMENT_COUNT) as Row[];
    return rows.map(({ id, seq, n, state, text, artifact_id, anchor, reply, changed, seen }) => ({
      id, seq, n, state, reply, changed: state === "done" && !!changed, seen: !!seen, ...draftSchema.parse({ artifactId: artifact_id, text, anchor: JSON.parse(anchor) }),
    }));
  };
  const checkLimit = (threadId: string) => {
    const { count } = db.prepare(`SELECT count(*) AS count FROM comments c JOIN artifacts a ON a.id = c.artifact_id
      WHERE c.thread_id = ? AND a.thread_id = ? AND c.state != 'done' AND ${LIVE}`).get(threadId, home(threadId)) as { count: number };
    if (count > COMMENT_COUNT) throw new CanvasError(`A canvas can hold at most ${COMMENT_COUNT} open comments.`);
  };
  /** `until` = only what was sent before then. */
  function finish(threadId: string, seq: number, failed: boolean, request?: string, until = Number.MAX_SAFE_INTEGER) {
    const pending = db.prepare(`SELECT c.id, c.changed, c.reply, c.previous_reply, c.baseline, a.kind, a.content FROM comments c
      JOIN artifacts a ON c.artifact_id = a.id WHERE c.thread_id = ? AND c.state = 'working' AND c.sent_at <= ?`)
      .all(threadId, until) as (Pick<Artifact, "kind" | "content"> & { id: number; changed: number; reply: string | null; previous_reply: string | null; baseline: string | null })[];
    let checking = false;
    for (const c of pending) {
      // Legacy images have no digest: do not claim a change without evidence.
      const proof = !failed && c.changed && c.baseline && c.baseline !== fingerprint(c);
      const check = proof || (!failed && c.reply);
      if (check) checking = true;
      // A retry can itself fail. bb queues the next attempt against the original request in the chain.
      db.prepare(`UPDATE comments SET state = ?, seq = ?, baseline = NULL, changed = ?, reply = ?,
        retry_of = CASE WHEN ? THEN coalesce(retry_of, ?) END WHERE id = ?`)
        .run(check ? "checking" : "draft", seq, proof ? 1 : 0, check ? c.reply : c.previous_reply, failed ? 1 : 0, request ?? "", c.id);
    }
    return checking;
  }
  function confirm(threadId: string, seq: number, success: boolean) {
    db.prepare(`UPDATE comments SET state = ?, reply = CASE WHEN ? THEN reply ELSE previous_reply END
      WHERE thread_id = ? AND seq = ? AND state = 'checking'`).run(success ? "done" : "draft", success ? 1 : 0, threadId, seq);
  }
  /** The turn of everything sent until then is over, and the plugin was not there. */
  function settle(threadId: string, until: number, success: boolean, request?: string) {
    change(threadId, (seq) => {
      finish(threadId, seq, !success, request, until);
      db.prepare("UPDATE comments SET seq = ? WHERE thread_id = ? AND state = 'checking' AND sent_at <= ?").run(seq, threadId, until);
      confirm(threadId, seq, success);
    });
  }
  return {
    list, checkLimit,
    put(threadId: string, version: number, draft: Draft, edit?: CommentEdit) {
      const { artifactId, text, anchor } = draftSchema.parse(draft);
      // A message sent while the user wrote a reply may have cleared the read answer: the reply is a new comment then.
      const cleared = edit?.isReply && !db.prepare("SELECT 1 FROM comments WHERE thread_id = ? AND id = ?").get(threadId, edit.id);
      if (edit && !cleared) {
        const result = db.prepare(`UPDATE comments SET text = ?, seq = ?, state = 'draft', seen = 0, changed = 0, queue_id = NULL, retry_of = NULL
          WHERE thread_id = ? AND artifact_id = ? AND id = ? AND seq = ? AND state IN ('draft', 'done')`)
          .run(text, version, threadId, artifactId, edit.id, edit.seq);
        if (!result.changes) throw new CanvasError("The comment changed meanwhile.");
        checkLimit(threadId);
        return;
      }
      const { n } = db.prepare("SELECT coalesce(max(n), 0) + 1 AS n FROM comments WHERE thread_id = ?").get(threadId) as { n: number };
      db.prepare("INSERT INTO comments (thread_id, artifact_id, n, seq, anchor, text) VALUES (?, ?, ?, ?, ?, ?)")
        .run(threadId, artifactId, n, version, JSON.stringify(anchor), text);
      checkLimit(threadId);
    },
    // A receipt for an earlier send cannot clear an answer opened after that send.
    seen: (threadId: string, id: number, seq: number) => change(threadId, (v) => {
      db.prepare("UPDATE comments SET seen = ? WHERE thread_id = ? AND id = ? AND seq = ? AND state = 'done' AND seen = 0").run(v, threadId, id, seq);
    }),
    reply: (threadId: string, items: { comment: number; text: string }[]) => change(threadId, () => {
      const valid = db.prepare("SELECT n FROM comments WHERE thread_id = ? AND state = 'working' ORDER BY n").all(threadId) as { n: number }[];
      const save = db.prepare("UPDATE comments SET reply = ? WHERE thread_id = ? AND n = ? AND state = 'working'");
      for (const { comment, text } of items) save.run(text, threadId, comment);
      return valid.map((c) => c.n);
    }),
    drop: (threadId: string, id: number, seq: number) => change(threadId, () => {
      db.prepare("DELETE FROM comments WHERE thread_id = ? AND id = ? AND seq = ? AND state IN ('done', 'draft')").run(threadId, id, seq);
    }),
    queue(threadId: string, id: string, version: number, selected: string[], ids: number[]) {
      const insert = db.prepare("INSERT OR IGNORE INTO comment_queue VALUES (?, ?, ?, ?)");
      if (!insert.run(threadId, id, version, JSON.stringify(selected)).changes) return;
      const mark = db.prepare("UPDATE comments SET state = 'queued', queue_id = ?, sent_at = ? WHERE thread_id = ? AND id = ? AND state = 'draft' AND seq <= ?");
      for (const pin of ids) mark.run(id, Date.now(), threadId, pin, version);
    },
    // Pins of the failed request; an edit or another message takes them out. bb does not always name the request when
    // the turn fails ('' then): its pins are known by the end sequence, and keep the name for a retry after a cancelled one.
    retryPins: (threadId: string, ended: number, request: string) => (db.prepare(`UPDATE comments SET retry_of = ?
      WHERE thread_id = ? AND state = 'draft' AND (retry_of = ? OR (retry_of = '' AND seq = ?)) RETURNING id`)
      .all(request, threadId, request, ended) as { id: number }[]).map((r) => r.id),
    /** What left the user and has no result yet. */
    pending: (threadId: string) => db.prepare(`SELECT n, text, state, queue_id, retry_of, sent_at FROM comments
      WHERE thread_id = ? AND state IN ('queued', 'working', 'checking')`).all(threadId) as Pending[],
    pendingThreads: () => (db.prepare("SELECT DISTINCT thread_id AS id FROM comments WHERE state IN ('queued', 'working', 'checking')")
      .all() as { id: string }[]).map((r) => r.id),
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
    sent(threadId: string, version: number, ids: readonly number[], retryOf?: string, at = Date.now()) {
      if (!retryOf) db.prepare("DELETE FROM comments WHERE thread_id = ? AND state = 'done' AND seq <= ? AND (reply IS NULL OR seen BETWEEN 1 AND ?)").run(threadId, version, version);
      const send = db.prepare(`UPDATE comments SET state = 'working', sent_at = ?, baseline = ?, previous_reply = reply, reply = NULL, changed = 0, queue_id = NULL, retry_of = ?
        WHERE thread_id = ? AND id = ? AND state = 'draft' AND seq <= ?`);
      const cards = new Set<string>();
      for (const id of ids) {
        const a = db.prepare(`SELECT a.id, a.kind, a.content FROM artifacts a JOIN comments c ON c.artifact_id = a.id
          WHERE c.thread_id = ? AND c.id = ? AND c.state = 'draft' AND c.seq <= ?`).get(threadId, id, version) as Artifact | undefined;
        if (!a) continue;
        send.run(at, fingerprint(a), retryOf ?? null, threadId, id, version);
        cards.add(a.id);
      }
      return [...cards];
    },
    /** A change by the agent of another thread proves nothing about the comments this one works on. */
    contentChanged(id: string, by: string | null, previousFile?: string) {
      const now = fingerprint(db.prepare("SELECT kind, content FROM artifacts WHERE id = ?").get(id) as Artifact);
      // An agent that took its own change back has changed nothing, whatever another one does later.
      db.prepare(`UPDATE comments SET changed = CASE WHEN @by IS NULL THEN 0 WHEN thread_id = @by THEN coalesce(baseline, @file) IS NOT @now ELSE changed END,
        baseline = coalesce(baseline, @file) WHERE artifact_id = @id AND state = 'working'`).run({ by, file: previousFile ?? null, id, now });
    },
    finish, confirm, settle,
    hasOpen: (threadId: string) => !!db.prepare("SELECT 1 FROM comments WHERE thread_id = ? AND state != 'done'").get(threadId),
    forgetCard: (id: string) => void db.prepare("DELETE FROM comments WHERE artifact_id = ?").run(id),
    forget(threadId: string) {
      db.prepare("DELETE FROM comment_queue WHERE thread_id = ?").run(threadId);
      db.prepare("DELETE FROM comments WHERE thread_id = ?").run(threadId);
    },
  };
}
export type Comments = ReturnType<typeof commentsOf>;
