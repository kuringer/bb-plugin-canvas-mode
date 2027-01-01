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
  return {
    gone: (threadId: string) => forgotten.has(threadId),
    /** From now on the thread has the canvas of `withId`. Its own cards go there too, unless others have them with it. */
    share(threadId: string, withId: string) {
      if (members.home(threadId) === members.home(withId)) return;
      if (forgotten.has(threadId)) throw new CanvasError("The thread is deleted.");
      const left = members.others(threadId);
      change(withId, (v) => members.join(threadId, withId, v));
      for (const id of left) onChange(id);
    },
    /** The thread starts an empty canvas, the cards stay with the others. */
    leave(threadId: string) {
      const left = members.others(threadId);
      if (!left.length) return;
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
        for (const table of ["links", "pending_deletions", "seen", "artifacts", "canvases"]) db.prepare(`DELETE FROM ${table} WHERE thread_id = ?`).run(canvasId);
        return cards.flatMap(versions.forgetCard);
      })();
      for (const id of left) onChange(id);
      return files;
    },
  };
}
