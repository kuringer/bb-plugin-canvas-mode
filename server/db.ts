// Artifact rows and visibility shared by the store, folders and comments.
import { randomBytes } from "node:crypto";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { Actor, Artifact, Box, Kind } from "../shared/model";

export type Db = ReturnType<BbPluginApi["storage"]["database"]>;
export type Row = {
  id: string; thread_id: string; kind: Kind; title: string; content: string; rev: number; body_rev: number;
  x: number; y: number; w: number; h: number; placed_by: Actor; created_by: Actor; user_seq: number; deleted_at: number | null;
  /** The last text the user wrote into a note. The agent may rewrite the note, this stays theirs. */
  user_text: string | null; user_cleared: number; deleted_by: Actor | null;
  /** First rev with a text of the agent. A text the user saves over such a rev is not only theirs: user_mixed. */
  agent_rev: number | null; user_mixed: number;
  parent: string | null;
  n: number; kept: number; updated_at: number;
  /** A restored version is sealed. Its author is independent of the words awaiting delivery. */
  back_by: Artifact["writtenBy"] | null;
  /** Where the card lay on the canvas before it went into a folder. */
  home_x: number | null; home_y: number | null;
  /** JSON [when, thread][]: when an agent changed the content after the card was made. */
  changes: string;
  /** The thread the card was made in. */
  made_in: string;
};
export type CardName = Pick<Artifact, "id" | "title" | "kind" | "rev">;
export type Footprint = Box & { id: string };
export type NewArtifact = { kind: Kind; title: string; content: string; parent?: string | null } & Partial<Box>;

/** One line: a title goes into lists for the agent, where a new line would start a made-up entry. */
export const titleOf = (s: string) => s.replace(/\s+/g, " ").trim() || "Untitled";

/** Lowercase without look-alikes. A pending notice still refers to the old card by id. */
export function newId(db: Db) {
  const abc = "abcdefghjkmnpqrstuvwxyz23456789";
  const taken = db.prepare("SELECT 1 FROM artifacts WHERE id = ? UNION ALL SELECT 1 FROM pending_deletions WHERE id = ?");
  let id: string;
  do {
    id = [...randomBytes(5)].map((b, i) => abc[b % (i ? abc.length : 23)]).join("");
  } while (taken.get(id, id));
  return id;
}

/** A card in a deleted folder is gone with it, but keeps no mark of its own: the folder brings it back. */
export const LIVE = "a.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM artifacts f WHERE f.id = a.parent AND f.deleted_at IS NOT NULL)";

/** Expected refusal with a message for the agent or for the user. */
export class CanvasError extends Error {}
export class MissingArtifact extends CanvasError {}

export function rowsOf(db: Db, home: (threadId: string) => string) {
  const row = (threadId: string, id: string) => {
    const r = db.prepare("SELECT * FROM artifacts WHERE id = ? AND thread_id = ?").get(id, home(threadId)) as Row | undefined;
    if (!r) throw new MissingArtifact(`Artifact ${id} is not on this thread's canvas.`);
    return r;
  };
  const gone = (threadId: string, r: Row) => r.deleted_at !== null || (r.parent !== null && row(threadId, r.parent).deleted_at !== null);
  const liveRow = (threadId: string, id: string, rev?: number) => {
    const r = row(threadId, id);
    if (gone(threadId, r)) throw new CanvasError(`Artifact ${id} is deleted.`);
    if (rev !== undefined && r.rev !== rev) throw new CanvasError(`Artifact ${id} changed meanwhile (rev ${r.rev}, you have ${rev}). Version ${r.n} is now on the canvas. Read it with canvas_mode_read before changing it.`);
    return r;
  };
  return { row, gone, liveRow };
}

export const toArtifact = (r: Row): Artifact => ({
  id: r.id, kind: r.kind, parent: r.parent, title: r.title, content: r.content, rev: r.rev, n: r.n, kept: r.kept,
  x: r.x, y: r.y, w: r.w, h: r.h, placedBy: r.placed_by, createdBy: r.created_by,
  writtenBy: r.back_by ?? (r.user_text !== r.content ? "agent" : r.user_mixed ? "both" : "user"),
});
