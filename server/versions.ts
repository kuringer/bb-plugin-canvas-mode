// Only contents off the canvas live here. Every write runs in the transaction of the card.
import { isFile } from "../shared/files";
import type { Artifact, Kind, MediaContent, Version } from "../shared/model";
import { CanvasError, type Db, LIVE, type Row, titleOf, toArtifact } from "./db";

/** Who writes the content: the agent of a thread, null = the user. */
export type Writer = string | null;
export type File = Pick<Artifact, "kind" | "content">;
const KEEP: Partial<Record<Kind, number>> = { video: 3, audio: 10, image: 20 };
const missing = (id: string, n: number) => new CanvasError(`Artifact ${id} has no saved version ${n}.`);

export function versionsOf(db: Db, home: (threadId: string) => string, contentChanged: (id: string, by: Writer, previousFile?: string) => void) {
  const last = db.prepare("SELECT max(n) AS n FROM versions WHERE artifact_id = ?");
  const highest = (id: string) => (last.get(id) as { n: number | null }).n ?? 0;
  const keep = (r: Row, previousFile?: string) => {
    // A legacy picture needs its digest when it comes back, too.
    const content = previousFile ? JSON.stringify({ ...JSON.parse(r.content), digest: previousFile }) : r.content;
    db.prepare("INSERT INTO versions (artifact_id, n, written_by, at, content) VALUES (?, ?, ?, ?, ?)")
      .run(r.id, r.n, toArtifact(r).writtenBy, r.updated_at, content);
  };
  function next(r: Row, previousFile?: string): File[] {
    keep(r, previousFile);
    const limit = KEEP[r.kind] ?? 50;
    db.prepare("UPDATE artifacts SET n = ?, kept = min(kept + 1, ?) WHERE id = ?").run(highest(r.id) + 1, limit, r.id);
    if (r.kept < limit) return [];
    // Even if it was the oldest, the content just replaced must be there to go back to.
    const dropped = db.prepare(`DELETE FROM versions WHERE artifact_id = ? AND n =
      (SELECT min(n) FROM versions WHERE artifact_id = ? AND n != ?) RETURNING content`).get(r.id, r.id, r.n) as { content: string };
    return isFile(r.kind) ? [{ kind: r.kind, content: dropped.content }] : [];
  }
  const setTitle = (id: string, title: string) => db.prepare("UPDATE artifacts SET title = ?, rev = rev + 1 WHERE id = ?").run(titleOf(title), id);
  function setContent(r: Row, title: string, content: string, by: Writer, previousFile?: string, back?: Pick<Version, "at" | "by">) {
    db.prepare("UPDATE artifacts SET title = ?, content = ?, body_rev = rev + 1, rev = rev + 1, updated_at = ?, back_by = ? WHERE id = ?")
      .run(titleOf(title), content, back?.at ?? Date.now(), back?.by ?? null, r.id);
    contentChanged(r.id, by, previousFile);
    if (by !== null) db.prepare("UPDATE artifacts SET agent_rev = coalesce(agent_rev, rev), changes = json_insert(changes, '$[#]', json_array(?, ?)) WHERE id = ?").run(Date.now(), by, r.id);
  }
  function setWords(id: string, text: string | null, mixed: boolean, seq: number) {
    db.prepare("UPDATE artifacts SET user_seq = ?, user_text = ?, user_mixed = ?, user_cleared = ? WHERE id = ?")
      .run(seq, text, mixed ? 1 : 0, text === "" ? 1 : 0, id);
  }

  const kept = ({ id }: Artifact | Row) => db.prepare("SELECT n, written_by AS 'by', at FROM versions WHERE artifact_id = ? ORDER BY n").all(id) as Version[];

  return {
    /** Every time the agent of this thread made or changed a card that is still there, oldest first. */
    written(threadId: string) {
      const rows = db.prepare(`SELECT id, rev, title, created_by, made_in, created_at, changes FROM artifacts a WHERE thread_id = ? AND (created_by = 'agent' OR changes <> '[]') AND ${LIVE} ORDER BY rowid`)
        .all(home(threadId)) as (Pick<Row, "id" | "rev" | "title" | "created_by" | "changes" | "made_in"> & { created_at: number })[];
      return rows.flatMap(({ id, rev, title, created_by, made_in, created_at, changes }) => {
        const later = (JSON.parse(changes) as [at: number, thread: string][]).filter(([, by]) => by === threadId).map(([at]) => ({ at, isNew: false, card: { id, rev, title } }));
        return created_by === "agent" && made_in === threadId ? [{ at: created_at, isNew: true, card: { id, rev, title } }, ...later] : later;
      }).sort((a, b) => a.at - b.at);
    },
    setTitle,
    kept,
    list(r: Row): Version[] {
      const saved = kept(r);
      saved.push({ n: r.n, at: r.updated_at, by: toArtifact(r).writtenBy });
      return saved.sort((a, b) => b.n - a.n);
    },
    content(id: string, n: number) {
      const saved = db.prepare("SELECT content FROM versions WHERE artifact_id = ? AND n = ?").get(id, n) as { content: string } | undefined;
      if (!saved) throw missing(id, n);
      return saved.content;
    },
    update(r: Row, by: string, { title = r.title, content }: { title?: string; content?: string }, previousFile?: string): File[] {
      if (content === undefined || content === r.content) {
        setTitle(r.id, title);
        return [];
      }
      if (isFile(r.kind)) {
        const digest = (JSON.parse(content) as MediaContent).digest;
        if (digest && digest === (previousFile ?? (JSON.parse(r.content) as MediaContent).digest)) {
          setTitle(r.id, title);
          return [{ kind: r.kind, content }];
        }
      }
      const dropped = next(r, previousFile);
      setContent(r, title, content, by, previousFile);
      return dropped;
    },
    saveNote(r: Row, text: string, mixed: boolean, seq: number) {
      if (r.back_by !== null || r.user_text !== r.content) next(r);
      setContent(r, r.title, text, null);
      setWords(r.id, text, mixed, seq);
    },
    swap(r: Row, n: number, by: Writer, seq: number, previousFile?: string, title = r.title) {
      const saved = db.prepare("DELETE FROM versions WHERE artifact_id = ? AND n = ? RETURNING written_by AS 'by', at, content")
        .get(r.id, n) as (Pick<Version, "at" | "by"> & { content: string }) | undefined;
      if (!saved) throw missing(r.id, n);
      keep(r, previousFile);
      db.prepare("UPDATE artifacts SET n = ? WHERE id = ?").run(n, r.id);
      setContent(r, title, saved.content, by, previousFile, saved);
      if (by === null) setWords(r.id, saved.by === "agent" || isFile(r.kind) ? null : saved.content, saved.by === "both", seq);
    },
    forgetCard({ id, kind, content }: Pick<Row, "id" | "kind" | "content">): File[] {
      const files: File[] = [];
      if (isFile(kind)) {
        files.push({ kind, content });
        for (const v of db.prepare("SELECT content FROM versions WHERE artifact_id = ?").all(id) as { content: string }[]) files.push({ kind, content: v.content });
      }
      db.prepare("DELETE FROM versions WHERE artifact_id = ?").run(id);
      return files;
    },
  };
}
export type Versions = ReturnType<typeof versionsOf>;
