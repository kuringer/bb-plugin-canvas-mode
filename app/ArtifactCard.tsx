// One card on the canvas: head (title, kind or "agent is working") and the content by kind. A note is only its text.
import { type NodeProps, NodeResizer } from "@xyflow/react";
import { createContext, memo, useEffect, useRef, useState } from "react";
import { type Artifact, type Box, HEAD_H, MIN_H, MIN_W, NOTE_MAX } from "../shared/model";
import { CommentMarks, useParts } from "./CommentMarks";
import { Body } from "./Content";
import { useNeeded } from "./host";
import { Mark } from "./Mark";
import type { ArtifactNode } from "./nodes";
import { VersionChip } from "./Versions";

export type CardActions = {
  working: ReadonlySet<string>;
  /** The user marks more cards: no corners to resize 1 of them. */
  many: boolean;
  /** The note the user writes, or the folder they rename. */
  editing: string | null;
  setEditing(id: string | null): void;
  /** The card in the full view. */
  full: string | null;
  /** `versions` = with the panel of its versions. */
  setFull(id: string | null, versions?: boolean): void;
  /** Opens a folder. */
  enter(id: string): void;
  rename(id: string, title: string): void;
  saveNote(id: string, baseRev: number, text: string): Promise<Artifact>;
  /** The note as the server has it now. */
  readNote(id: string): Promise<Artifact | undefined>;
  /** Every note offers to save what is typed in it (false = it failed): a message waits for that. Returns the withdrawal. */
  offerSave(id: string, save: () => Promise<boolean>): () => void;
  onResizeStart(id: string, from: Box): void;
  onResizeEnd(id: string, to: Box): void;
};
export const CardContext = createContext<CardActions | null>(null);

const SAVE_MS = 600;

/** Saves while typing (600 ms pause), on blur and when the card goes away, one save after another. */
export function Note({ artifact, editing, onClose }: { artifact: Artifact; editing: boolean; onClose(): void }) {
  const { saveNote, readNote, offerSave } = useCard();
  const [text, setText] = useState(artifact.content);
  const [failed, setFailed] = useState(false);
  const base = useRef({ rev: artifact.rev, text: artifact.content, id: artifact.id });
  const latest = useRef(text);
  /** A text sent without an answer: the server may have it or not. */
  const lost = useRef<string | null>(null);
  const queue = useRef<Promise<boolean>>(Promise.resolve(true));
  const field = useRef<HTMLTextAreaElement>(null);
  latest.current = text;
  /** The typed text is ahead of the snapshot: not saved yet, or saved and the snapshot has not come. */
  const mine = text !== base.current.text || (base.current.id === artifact.id && base.current.rev > artifact.rev);

  const save = useRef(() => queue.current);
  save.current = () => {
    // A blur may already be saving these very words. Share its result, including a failure.
    if (lost.current === latest.current && !failed) return queue.current;
    queue.current = queue.current.then(async () => {
      try {
        if (lost.current !== null) {
          const there = await readNote(base.current.id);
          if (there?.content === lost.current && there.rev > base.current.rev) base.current = { rev: there.rev, text: there.content, id: there.id };
          lost.current = null;
        }
        const now = latest.current;
        if (now !== base.current.text) {
          lost.current = now;
          const saved = await saveNote(base.current.id, base.current.rev, now);
          lost.current = null;
          // Another id = the agent rewrote the note meanwhile and this text went on as a new note.
          base.current = { rev: saved.rev, text: now, id: saved.id };
        }
        setFailed(false);
        return true;
      } catch {
        setFailed(true);
        return false;
      }
    });
    return queue.current;
  };
  useEffect(() => {
    const withdraw = offerSave(artifact.id, () => save.current());
    // The note may go away in the middle of a save, a message still waits for it.
    return () => void save.current().then(withdraw);
  }, [offerSave, artifact.id]);
  // Only the moment the editing starts matters: the agent's change during typing must not replace the text.
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  useEffect(() => {
    if (!editing) return;
    // An unsaved text or one newer than the last snapshot stays, or closing again would save the old text over it.
    if (!mine) {
      base.current = { rev: artifact.rev, text: artifact.content, id: artifact.id };
      latest.current = artifact.content;
      setText(artifact.content);
    }
    field.current?.focus();
    field.current?.select();
    return () => void save.current();
  }, [editing]);
  useEffect(() => {
    if (!editing || text === base.current.text) return;
    const t = window.setTimeout(() => void save.current(), SAVE_MS);
    return () => window.clearTimeout(t);
  }, [text, editing]);

  const shown = mine ? text : artifact.content;
  if (!editing) return <div className="p-note-text">{shown || <span className="p-note-empty">Empty note</span>}{failed ? <p className="p-note-error">The last change was not saved. Open the note and try again.</p> : null}</div>;
  return (
    <textarea
      ref={field}
      className="p-note-edit nodrag nopan"
      aria-label="Note text"
      maxLength={NOTE_MAX}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={onClose}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
    />
  );
}

export const useCard = () => useNeeded(CardContext, "CardContext is missing");

export const ArtifactCard = memo(function ArtifactCard({ id, data, selected, width = 0, height = 0 }: NodeProps<ArtifactNode>) {
  const { artifact } = data;
  const card = useCard();
  const parts = useParts(artifact);
  const working = card.working.has(id);
  const editing = card.editing === id;
  const note = artifact.kind === "note";
  return (
    <>
      <NodeResizer
        isVisible={selected && !card.many && !editing && !parts.mode}
        minWidth={MIN_W}
        minHeight={MIN_H}
        lineClassName="p-resize-line"
        handleClassName="p-resize-handle"
        onResizeStart={(_, b) => card.onResizeStart(id, { x: b.x, y: b.y, w: b.width, h: b.height })}
        onResizeEnd={(_, b) => card.onResizeEnd(id, { x: b.x, y: b.y, w: b.width, h: b.height })}
      />
      <article
        ref={parts.card}
        {...parts.handlers}
        className={`${note ? "p-note" : "p-card"}${parts.mode ? " nopan nodrag" : ""}`}
        data-testid={`artifact-${id}`}
        data-selected={selected || undefined}
        data-working={working || undefined}
        data-editing={editing || undefined}
        onDoubleClick={() => { if (!parts.mode && !editing) (note ? card.setEditing : card.setFull)(id); }}
      >
        {note ? (
          <Note artifact={artifact} editing={editing} onClose={() => card.setEditing(null)} />
        ) : (
          <>
            <header className="p-head">
              <h3 title={artifact.title}>{artifact.title}</h3>
              <span>{working ? "agent is working" : artifact.kind}</span>
              {artifact.kept > 0 ? <VersionChip artifact={artifact} open={() => card.setFull(id, true)} /> : null}
            </header>
            {/* Only players ask: other contents would be drawn again with every change of a mode. */}
            <div className="p-body"><Body artifact={artifact} width={width} height={height - HEAD_H - 1} {...((artifact.kind === "video" || artifact.kind === "audio") && { place: card.full === null ? "card" : "covered", commenting: parts.mode })} /></div>
          </>
        )}
        {note && working ? <span className="p-note-working">agent is working</span> : null}
      </article>
      {selected && !editing ? <Mark many={card.many} /> : null}
      {!editing && card.full !== id && <CommentMarks artifact={artifact} card={parts.card} hover={parts.hover} />}
    </>
  );
});
