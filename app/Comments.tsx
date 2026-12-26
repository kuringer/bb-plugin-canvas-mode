// Comments: their mode, the editor, the chips and saving. The marks on the cards are in CommentMarks.tsx.
import { createContext, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type Annotation, COMMENT_MAX, type Draft } from "../shared/comments";
import type { Snapshot } from "../shared/model";
import { geometry, type Hit, type Location, labelOf } from "./anchors";
import { type SendRequest, useHost, useNeeded } from "./host";
import { type Tool, takesLetter } from "./useCanvasKeys";
import "./comments.css";

type Editor = Pick<Draft, "artifactId" | "anchor"> & { at: DOMRect; comment?: Annotation; preview?: Hit };
type Options = {
  root: RefObject<HTMLElement | null>; threadId: string; snapshot: Snapshot | null;
  apply(s: Snapshot): void; setEditing(id: string | null): void; fail(what: string): (e: unknown) => false;
};

const NO_COMMENTS: Snapshot["comments"] = [];
const isUnsaved = (editor: Editor | null, typed: string) => !!editor && !!typed.trim() && typed.trim() !== editor.comment?.text;

export function useAnnotations({ root, threadId, snapshot, apply, setEditing, fail }: Options, mode: boolean, setTool: (tool: Tool) => void) {
  const { client } = useHost();
  const [editor, setEditor] = useState<Editor | null>(null);
  const [saving, setSaving] = useState(false);
  const comments = snapshot?.comments.length ? snapshot.comments : NO_COMMENTS;
  const field = useRef<HTMLTextAreaElement>(null);
  const locations = useRef(new Map<number, Pick<Annotation, "id" | "seq" | "anchor">>());
  const pending = useRef<Promise<boolean> | null>(null);
  /** What the user typed. Not in the popup: the popup may go away with its card. */
  const typed = useRef("");
  const card = snapshot?.artifacts.find((a) => a.id === editor?.artifactId);
  /** Someone deleted the card under unsaved words: they stay on the screen until the card is back or the user discards them. */
  const orphan = !card && isUnsaved(editor, typed.current);
  const shown = card || orphan ? editor : null;
  const title = card?.title;
  // The same object until something in it changes: every card reads it, a new one draws them all again.
  const api = useMemo(() => {
    const show = (next: Editor) => {
      typed.current = next.comment?.text ?? "";
      setEditor(next);
    };
    const close = () => {
      setEditor(null);
      window.getSelection()?.removeAllRanges();
    };
    const toggle = () => {
      void flush();
      setEditing(null);
      setTool(mode ? "select" : "comment");
    };
    function edit(comment: Annotation, trigger: Element) {
      if (pending.current || orphan) return;
      const pin = root.current?.querySelector(`[data-pin="${comment.id}"]`);
      const marks = root.current?.querySelectorAll(`[data-mark="${comment.id}"]`);
      const first = marks?.[0]?.getBoundingClientRect(), last = marks?.[marks.length - 1]?.getBoundingClientRect();
      const at = first && last ? new DOMRect(last.left, first.top, last.width, last.bottom - first.top) : (pin ?? trigger).getBoundingClientRect();
      show({ comment, artifactId: comment.artifactId, anchor: locations.current.get(comment.id)?.anchor ?? comment.anchor, at });
    }
    function add({ card, artifact }: Location, hit: Hit) {
      if (pending.current || orphan) return;
      const { anchor, boxes } = hit;
      const a = boxes[0], b = boxes.at(-1);
      if (!a || !b) return;
      const comment = comments.find((c) => {
        const current = locations.current.get(c.id)?.anchor ?? c.anchor;
        return c.state === "draft" && c.artifactId === artifact.id && current.kind === anchor.kind &&
          current.key === anchor.key && current.start === anchor.start && current.quote === anchor.quote &&
          (anchor.kind !== "point" || (current.x === anchor.x && current.y === anchor.y && current.rev === artifact.rev));
      });
      const { zoom } = geometry(card);
      const r = card.getBoundingClientRect();
      const at = new DOMRect(r.left + b.x * zoom, r.top + a.y * zoom, b.w * zoom, (b.y + b.h - a.y) * zoom);
      window.getSelection()?.removeAllRanges();
      show({ artifactId: artifact.id, anchor, comment, preview: hit, at });
    }
    // A submit during removal must wait for both the edit and the removal.
    function flush(remove?: Annotation) {
      if (pending.current) return pending.current;
      if (orphan && !remove) return true;
      const save = editor && !orphan && isUnsaved(editor, typed.current) && (!remove || editor.comment?.id !== remove.id) ? editor : null;
      if (!save && !remove) {
        if (editor) close();
        return true;
      }
      async function write() {
        if (save) {
          const { artifactId, anchor, comment } = save;
          const text = typed.current.trim();
          apply(await client.call("putComment", {
            threadId, draft: { artifactId, anchor, text }, ...(comment ? { edit: { id: comment.id, seq: comment.seq } } : {}),
          }));
          close();
        }
        if (remove) {
          apply(await client.call("dropComment", { threadId, id: remove.id, seq: remove.seq }));
          if (!save && !orphan) close();
        }
        return true;
      }
      setSaving(true);
      pending.current = write().catch(fail("The comment was not saved")).finally(() => {
        pending.current = null;
        setSaving(false);
      });
      return pending.current;
    }
    return { mode, toggle, locations, editor: shown, orphan, typed, title, close, comments, add, edit, drop: flush, flush, saving, field };
  }, [client, threadId, root, apply, setEditing, fail, mode, setTool, editor, shown, title, orphan, comments, saving]);
  const { toggle, close, flush } = api;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || !takesLetter(e.target, root.current)) return;
      if (e.key.toLowerCase() === "c") toggle();
      else if (e.key === "Escape" && editor) close();
      else return;
      e.stopPropagation();
      e.preventDefault();
    };
    const away = (e: PointerEvent) => {
      if (editor && e.target instanceof Element && !e.target.closest(".p-comment-pop,.p-send-comments,.p-chip-remove")) void flush();
    };
    window.addEventListener("keydown", key, true);
    window.addEventListener("pointerdown", away, true);
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("pointerdown", away, true);
    };
  });
  return api;
}

export const CommentContext = createContext<ReturnType<typeof useAnnotations> | null>(null);
export const useComments = () => useNeeded(CommentContext, "Missing CommentContext");

export function CommentMode() {
  const { mode, toggle } = useComments();
  const { Icon } = useHost();
  return <button type="button" className="ds-icon-btn p-comment-mode" aria-label="Comment" aria-pressed={mode} aria-keyshortcuts="C" onClick={toggle}>
    <Icon name="MessageSquare" className="ds-ic" />
    <span className="p-tool-tip" aria-hidden="true">Comment<kbd className="ds-kbd">C</kbd></span>
  </button>;
}

function Popup({ editor }: { editor: Editor }) {
  const { flush, close, drop, saving, title, field, typed, orphan } = useComments();
  const { at, comment, anchor } = editor;
  const [text, setText] = useState(typed.current);
  const pop = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = pop.current;
    const canvas = el?.parentElement;
    if (!el || !canvas) return;
    const r = canvas.getBoundingClientRect();
    const bottom = (canvas.querySelector(".p-dock")?.getBoundingClientRect().top ?? r.bottom) - 12;
    el.style.left = `${Math.max(12, Math.min(at.left - r.left, r.width - el.offsetWidth - 12))}px`;
    const y = at.bottom + 10 + el.offsetHeight > bottom ? at.top - el.offsetHeight - 14 : at.bottom + 10;
    el.style.top = `${Math.max(12, Math.min(y, bottom - el.offsetHeight) - r.top)}px`;
    field.current?.focus({ preventScroll: true });
  }, [at, field]);
  const submit = () => { if (!saving && !orphan && text.trim()) void flush(); };
  return (
    <div ref={pop} className="p-comment-pop" role="dialog" aria-label="Comment">
      {orphan ? <p role="status">The card was deleted. Your words stay here until it is back.</p> : <p><b>{title}</b> · {labelOf(anchor)}</p>}
      <textarea ref={field} readOnly={saving} aria-label="Comment" placeholder="What should change here?" value={text} maxLength={COMMENT_MAX}
        onChange={(e) => { typed.current = e.target.value; setText(e.target.value); }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
          if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); }
        }} />
      <div>
        {comment && !orphan && <button type="button" className="ds-btn" disabled={saving} onClick={() => void drop(comment)}>Delete</button>}
        <button type="button" className="ds-btn" style={{ marginLeft: "auto" }} onClick={close}>Cancel</button>
        <button type="button" className="ds-btn ds-btn-primary" disabled={saving || orphan || !text.trim()} onClick={submit}>{comment ? "Save" : "Add"}</button>
      </div>
    </div>
  );
}

export function CommentOverlay() {
  const { editor } = useComments();
  return editor ? <Popup key={editor.comment?.id ?? "new"} editor={editor} /> : null;
}

export function CommentChips({ send, sending }: { send?(request: SendRequest): Promise<void>; sending: boolean }) {
  const { comments, edit, drop, saving, locations } = useComments();
  const drafts = comments.filter((c) => c.state === "draft");
  const n = drafts.length;
  const count = `${n} ${n === 1 ? "comment" : "comments"}`;
  const sendOnly = async () => {
    try {
      const input = [{ type: "text", text: "Work in my comments on the canvas.", mentions: [] }];
      await send?.({ input, mode: "queue-if-active" });
    } catch {
      // Dock reports delivery failures; leave the editable chips in place.
    }
  };
  return <>
    {drafts.map((c) => {
      const text = `${c.n}  ${labelOf(locations.current.get(c.id)?.anchor ?? c.anchor)}: ${c.text}`;
      return <li key={c.id} className="ds-tag ds-tag-violet p-chip">
        <button type="button" className="p-chip-go" title={text} onClick={(e) => edit(c, e.currentTarget)}>{text}</button>
        <button type="button" className="p-chip-remove" disabled={saving || sending} aria-label={`Remove: ${text}`} onClick={() => void drop(c)}>×</button>
      </li>;
    })}
    {n > 0 && send && <li className="p-send-comments"><button type="button" className="ds-btn ds-btn-primary" disabled={sending} onClick={() => void sendOnly()}>Send {count}</button></li>}
  </>;
}
