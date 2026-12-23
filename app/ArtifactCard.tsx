// One card on the canvas: head (title, kind or "agent is working") and the content by kind. A note is only its text.
import { type NodeProps, NodeResizer } from "@xyflow/react";
import { createContext, memo, useContext, useEffect, useMemo, useRef, useState } from "react";
import { type Artifact, type Box, type ChartContent, type ImageContent, KIND_LABEL, MIN_H, MIN_W, NOTE_MAX, type TableContent } from "../shared/model";
import { sandboxDoc } from "../shared/sandbox";
import { Chart } from "./Chart";
import { CommentMarks, useParts } from "./CommentMarks";
import { useHost } from "./host";
import type { ArtifactNode } from "./nodes";
import { innerWindow } from "./pageBridge";

type CardActions = {
  working: ReadonlySet<string>;
  /** Card whose content takes the pointer (page: click inside, note: type). Double click opens it. */
  open: string | null;
  setOpen(id: string | null): void;
  saveNote(id: string, baseRev: number, text: string): Promise<Artifact>;
  /** Every note offers to save what is typed in it (false = it failed): a message waits for that. Returns the withdrawal. */
  offerSave(save: () => Promise<boolean>): () => void;
  onResizeStart(id: string, from: Box): void;
  onResizeEnd(id: string, to: Box): void;
};
export const CardContext = createContext<CardActions | null>(null);

const HEAD = 37;
const SAVE_MS = 600;

/** Column names may repeat. */
const keyOf = (name: string, i: number) => `${i}-${name}`;

function Table({ table }: { table: TableContent }) {
  const numeric = table.columns.map((_, i) => table.rows.length > 0 && table.rows.every((r) => typeof r[i] === "number"));
  return (
    <table className="p-table">
      <thead>
        <tr>{table.columns.map((c, i) => <th key={keyOf(c, i)} className={numeric[i] ? "p-num" : undefined}>{c}</th>)}</tr>
      </thead>
      <tbody>
        {table.rows.map((r, ri) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity, the whole table is replaced on change
          <tr key={ri}>{table.columns.map((c, i) => <td key={keyOf(c, i)} className={numeric[i] ? "p-num" : undefined}>{typeof r[i] === "number" ? (r[i] as number).toLocaleString("sk-SK") : r[i]}</td>)}</tr>
        ))}
      </tbody>
    </table>
  );
}

function Page({ html, title, active }: { html: string; title: string; active: boolean }) {
  const doc = useMemo(() => sandboxDoc(html), [html]);
  const frame = useRef<HTMLIFrameElement>(null);
  const { setOpen } = useCard();
  useEffect(() => {
    if (!active) return;
    const onEscape = (e: MessageEvent) => {
      if (e.data !== "canvas-mode:escape" || !frame.current || document.activeElement !== frame.current || e.source !== innerWindow(frame.current)) return;
      frame.current.blur();
      setOpen(null);
    };
    window.addEventListener("message", onEscape);
    return () => window.removeEventListener("message", onEscape);
  }, [active, setOpen]);
  // The shield keeps drag and zoom working over the frame until the card is opened.
  return (
    <>
      <iframe ref={frame} className="p-frame" title={title} sandbox="allow-scripts" srcDoc={doc} />
      {active ? null : <div className="p-shield" />}
    </>
  );
}

/** Saves while typing (600 ms pause), on blur and when the card goes away, one save after another. */
function Note({ artifact, editing, onClose }: { artifact: Artifact; editing: boolean; onClose(): void }) {
  const { saveNote, offerSave } = useCard();
  const [text, setText] = useState(artifact.content);
  const [failed, setFailed] = useState(false);
  const base = useRef({ rev: artifact.rev, text: artifact.content, id: artifact.id });
  const latest = useRef(text);
  const queue = useRef<Promise<boolean>>(Promise.resolve(true));
  const field = useRef<HTMLTextAreaElement>(null);
  latest.current = text;
  /** The typed text is ahead of the snapshot: not saved yet, or saved and the snapshot has not come. */
  const mine = text !== base.current.text || (base.current.id === artifact.id && base.current.rev > artifact.rev);

  const save = useRef(() => queue.current);
  save.current = () => {
    queue.current = queue.current.then(async () => {
      const now = latest.current;
      if (now === base.current.text) return true;
      try {
        const saved = await saveNote(base.current.id, base.current.rev, now);
        // Another id = the agent rewrote the note meanwhile and this text went on as a new note.
        base.current = { rev: saved.rev, text: now, id: saved.id };
        setFailed(false);
        return true;
      } catch {
        setFailed(true);
        return false;
      }
    });
    return queue.current;
  };
  useEffect(() => offerSave(() => save.current()), [offerSave]);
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
      className="p-note-edit nodrag nowheel nopan"
      aria-label="Note text"
      maxLength={NOTE_MAX}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={onClose}
      onKeyDown={(e) => {
        if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
    />
  );
}

function useCard(): CardActions {
  const actions = useContext(CardContext);
  if (!actions) throw new Error("CardContext is missing");
  return actions;
}

function Body({ artifact, width, height, active }: { artifact: Artifact; width: number; height: number; active: boolean }) {
  const { Markdown, imageUrl } = useHost();
  const json = useMemo(() => (["table", "chart", "image"].includes(artifact.kind) ? JSON.parse(artifact.content) : null), [artifact]);
  // A probe for a new revision must never use the previous srcdoc while the next document loads.
  if (artifact.kind === "page") return <Page key={artifact.rev} html={artifact.content} title={artifact.title} active={active} />;
  if (artifact.kind === "chart") return <Chart chart={json as ChartContent} width={width} height={height - HEAD} />;
  if (artifact.kind === "image") return <img className="p-image" src={imageUrl((json as ImageContent).file)} alt={artifact.title} draggable={false} />;
  return <div className="p-scroll nowheel">{artifact.kind === "table" ? <Table table={json as TableContent} /> : <div className="p-text"><Markdown content={artifact.content} /></div>}</div>;
}

export const ArtifactCard = memo(function ArtifactCard({ id, data, selected, width = 0, height = 0 }: NodeProps<ArtifactNode>) {
  const { artifact } = data;
  const card = useCard();
  const parts = useParts(artifact);
  const working = card.working.has(id);
  const open = card.open === id;
  const note = artifact.kind === "note";
  return (
    <>
      <NodeResizer
        isVisible={selected && !open && !parts.mode}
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
        data-kind={artifact.kind}
        data-selected={selected || undefined}
        data-working={working || undefined}
        data-open={open || undefined}
        onDoubleClick={() => !parts.mode && (note || artifact.kind === "page") && card.setOpen(id)}
      >
        {note ? (
          <Note artifact={artifact} editing={open} onClose={() => card.setOpen(null)} />
        ) : (
          <>
            <header className="p-head">
              <h3 title={artifact.title}>{artifact.title}</h3>
              <span>{working ? "agent is working" : KIND_LABEL[artifact.kind]}</span>
            </header>
            <div className={open ? "p-body nodrag nowheel nopan" : "p-body"}>
              <Body artifact={artifact} width={width} height={height} active={open} />
            </div>
          </>
        )}
        {note && working ? <span className="p-note-working">agent is working</span> : null}
      </article>
      {!open && <CommentMarks artifact={artifact} card={parts.card} hover={parts.hover} />}
    </>
  );
});
