// The trash in the corner of the canvas: put back by button or by dragging out, empty for good after a question.
import { type PointerEvent, useEffect, useRef, useState } from "react";
import type { Trashed } from "../shared/model";
import { nameOf, Thumb } from "./Content";
import { cardCount } from "./Folder";
import { useHost } from "./host";

type Props = {
  count: number;
  /** Grows with every change of the canvas. */
  version: number;
  load(): Promise<Trashed[]>;
  /** `at` = where the user dropped it on the screen. */
  onRestore(item: Trashed, at?: { x: number; y: number }): Promise<boolean>;
  onEmpty(ids: string[]): Promise<void>;
};
type Pull = { item: Trashed; x: number; y: number; moved: boolean };
const PULL_PX = 5;

export function TrashPanel({ count, version, load, onRestore, onEmpty }: Props) {
  const { Icon } = useHost();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Trashed[] | null>(null);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState(false);
  const [asking, setAsking] = useState(false);
  const [pull, setPull] = useState<Pull | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const read = useRef(load);
  read.current = load;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a changed version or a failed restore calls for a fresh list
  useEffect(() => {
    if (!open) return;
    let old = false;
    read.current().then((next) => { if (!old) { setItems(next); setError(false); } }, () => { if (!old) setError(true); });
    return () => { old = true; };
  }, [open, version, retry]);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (e.target instanceof Node && !box.current?.contains(e.target)) setOpen(false); };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || (e.target instanceof Element && e.target.closest("textarea,input,[contenteditable=true]"))) return;
      e.stopPropagation();
      e.preventDefault();
      setPull(null);
      setOpen(false);
      box.current?.querySelector<HTMLElement>(".p-pill")?.focus();
    };
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("keydown", key, true);
      setAsking(false);
    };
  }, [open]);
  const restore = (item: Trashed, at?: { x: number; y: number }) => {
    setItems((now) => now?.filter((i) => i !== item) ?? null);
    // A lost response can mean the restore succeeded. Check the server instead of reinserting the row.
    void onRestore(item, at).then((ok) => { if (!ok) setRetry((n) => n + 1); });
  };
  const drag = (item: Trashed) => ({
    onPointerDown(e: PointerEvent<HTMLElement>) {
      if (e.button !== 0 || (e.target as Element).closest("button")) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      setPull({ item, x: e.clientX, y: e.clientY, moved: false });
    },
    onPointerMove(e: PointerEvent<HTMLElement>) {
      const { clientX: x, clientY: y } = e;
      setPull((p) => (p && (p.moved || Math.hypot(x - p.x, y - p.y) > PULL_PX) ? { ...p, x, y, moved: true } : p));
    },
    onPointerUp(e: PointerEvent<HTMLElement>) {
      const panel = box.current?.querySelector(".p-trash")?.getBoundingClientRect();
      const out = panel && (e.clientX < panel.left || e.clientX > panel.right || e.clientY < panel.top || e.clientY > panel.bottom);
      if (pull?.moved && out) restore(item, { x: e.clientX, y: e.clientY });
      setPull(null);
    },
    onPointerCancel: () => setPull(null),
  });
  return (
    <div className="p-trash-corner" ref={box}>
      {open ? (
        <section className="p-trash" aria-label="Trash">
          <header>Trash{items && items.length > 0 ? <small>Drag a card out or put it back.</small> : null}</header>
          {error ? <p role="alert">The trash did not load. Close it and open it again.</p> : null}
          {items?.length === 0 ? <p>The trash is empty.</p> : null}
          <ul>
            {items?.map((item) => {
              const { artifact, count: inside, from } = item;
              return (
                <li key={artifact.id} {...drag(item)}>
                  <Thumb artifact={artifact} w={52} h={38} />
                  <span><b>{nameOf(artifact)}</b><small>{artifact.kind === "folder" ? `folder, ${cardCount(inside)}` : artifact.kind}{from ? ` from ${from}` : ""}</small></span>
                  <button type="button" className="ds-btn" aria-label={`Put back: ${nameOf(artifact)}`} onClick={() => restore(item)}>Put back</button>
                </li>
              );
            })}
          </ul>
          {items && items.length > 0 ? (
            <footer>
              {asking ? <>
                <span>Delete for good?</span>
                <button type="button" className="ds-btn" onClick={() => setAsking(false)}>Cancel</button>
                <button type="button" className="ds-btn p-danger" onClick={() => void onEmpty(items.map((i) => i.artifact.id)).then(() => setAsking(false))}>Delete {items.length}</button>
              </> : <button type="button" className="ds-btn" onClick={() => setAsking(true)}>Empty trash</button>}
            </footer>
          ) : null}
        </section>
      ) : null}
      <button type="button" className="p-pill" aria-expanded={open} aria-label={count ? `Trash, ${count}` : "Trash, empty"} onClick={() => setOpen(!open)}>
        <Icon name="canvas-mode/trash" className="ds-ic" /><span>Trash</span>{count ? <em>{count}</em> : null}
      </button>
      {pull?.moved ? <div className="p-pull" style={{ left: pull.x, top: pull.y }}><Thumb artifact={pull.item.artifact} w={92} h={66} /></div> : null}
    </div>
  );
}
