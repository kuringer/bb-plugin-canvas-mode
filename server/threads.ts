// A thread comes to a canvas of another one, leaves it, or is deleted.
import type { Comments } from "./comments";
import { CanvasError, type Db, type Row } from "./db";
import type { Members } from "./members";
import type { File, Versions } from "./versions";

type Deps = {
  db: Db; members: Members; comments: Comments; versions: Versions;
  change(threadId: string, work: (version: number) => void): void;
  onChange(threadId: string): void;
};

export function threadsOf({ db, members, comments, versions, change, onChange }: Deps) {
  const forgotten = new Set<string>();
  /** The user decided about the canvas they saw. Another window may have given the thread another one since. */
  function check(threadId: string, canvas: string | undefined) {
    if (canvas !== undefined && canvas !== members.home(threadId)) throw new CanvasError("This thread has another canvas now.");
    // The cards stay behind, and the comments on them would be lost without a word.
    if (members.others(threadId).length && comments.list(threadId).some((c) => c.state === "draft")) throw new CanvasError("Send or remove your comments first.");
  }
  return {
    gone: (threadId: string) => forgotten.has(threadId),
    /** From now on the thread has the canvas of `withId`. Its own cards go there too, unless others have them with it. */
    share(threadId: string, withId: string, canvas?: string) {
      if (members.home(threadId) === members.home(withId)) return;
      if (forgotten.has(threadId)) throw new CanvasError("The thread is deleted.");
      check(threadId, canvas);
      const left = members.others(threadId);
      change(withId, (v) => {
        members.join(threadId, withId, v);
        // Comments on cards it had before can come back.
        comments.checkLimit(threadId);
      });
      for (const id of left) onChange(id);
    },
    /** The thread starts an empty canvas, the cards stay with the others. */
    leave(threadId: string, canvas?: string) {
      const left = members.others(threadId);
      if (!left.length) return;
      check(threadId, canvas);
      change(threadId, (v) => members.leave(threadId, v));
      for (const id of left) onChange(id);
    },
    /** The thread is gone: return all its files, including the trash and saved versions. Nothing while another thread has the canvas. */
    forget(threadId: string): File[] {
      const left = members.others(threadId);
      forgotten.add(threadId);
      const files = db.transaction(() => {
        comments.forget(threadId);
        const canvasId = members.forget(threadId);
        if (canvasId === null) return [];
        const cards = db.prepare("SELECT id, kind, content FROM artifacts WHERE thread_id = ?").all(canvasId) as Pick<Row, "id" | "kind" | "content">[];
        for (const table of ["links", "pending_deletions", "seen", "artifacts"]) db.prepare(`DELETE FROM ${table} WHERE thread_id = ?`).run(canvasId);
        members.dropCanvas(canvasId);
        return cards.flatMap(versions.forgetCard);
      })();
      for (const id of left) onChange(id);
      return files;
    },
  };
}
