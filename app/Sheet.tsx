// The content of 1 version of a card in the full view: over the whole place, or in the size of the card next to another one.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { type Artifact, HEAD_H } from "../shared/model";
import { Note } from "./ArtifactCard";
import { CommentMarks, useParts } from "./CommentMarks";
import { Body } from "./Content";
import { afterPaint } from "./motion";

/** Side by side a small card grows at most this much. */
const GROW_MAX = 1.2;

/** What to draw: a page or a video that still loads waits unseen behind the previous one, so a change does not blink. */
function useLayers(artifact: Artifact, hold: boolean) {
  const [front, setFront] = useState(artifact);
  const latest = useRef(artifact);
  latest.current = artifact;
  useEffect(() => { if (!hold) setFront(artifact); }, [hold, artifact]);
  return {
    // The key is the number and the order never changes: a frame moved in the document would load again.
    layers: hold && front.n !== artifact.n ? [front, artifact] : [artifact],
    loaded: ({ n }: Artifact) => afterPaint(() => { if (latest.current.n === n) setFront(latest.current); }),
  };
}

type SheetProps = {
  artifact: Artifact;
  /** Only to look at: an older version, or a card next to one. */
  still: boolean;
  /** The user goes through the versions: the previous page stays until the next one has loaded. */
  browsing: boolean;
  label?: string;
  pair: boolean;
  working: boolean;
};

export function Sheet({ artifact, still, browsing, label, pair, working }: SheetProps) {
  const parts = useParts(artifact);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [writing, setWriting] = useState(false);
  /** The user writes the message: the page is covered until the pointer moves over it, so it cannot take the keyboard. */
  const [typing, setTyping] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const { kind } = artifact;
  const note = kind === "note";
  // At most 2 pages are alive at a time. Comments measure the only content there is.
  const { layers, loaded } = useLayers(artifact, browsing && (kind === "page" || kind === "video") && !pair && !parts.mode);
  useLayoutEffect(() => {
    const el = body.current;
    if (!el) return;
    const measure = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.target instanceof Element && e.target.closest("textarea,input,[contenteditable=true]")) setTyping(true); };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []);
  const uncover = () => setTyping(false);
  const asCard = pair && !note;
  const box = asCard ? { width: artifact.w, height: artifact.h - HEAD_H - 1 } : size;
  const scale = Math.min(GROW_MAX, size.width / box.width, size.height / box.height);
  const place = asCard ? { ...box, left: (size.width - box.width * scale) / 2, top: (size.height - box.height * scale) / 2, transform: `scale(${scale})` } : undefined;
  return (
    <>
      <article
        ref={parts.card}
        {...parts.handlers}
        className={`p-full-card ${note ? "p-note" : "p-card"}`}
        data-testid={still ? undefined : `full-${artifact.id}`}
        data-live={!parts.mode || undefined}
        data-working={working || undefined}
        data-version={label && (label === "Now" ? "now" : "old")}
        data-pair={pair || undefined}
        aria-label={label}
        onDoubleClick={() => { if (note && !still && !parts.mode) setWriting(true); }}
      >
        <div className="p-body" ref={body}>
          {note ? still ? <div className="p-note-text">{artifact.content}</div> : <Note artifact={artifact} editing={writing} onClose={() => setWriting(false)} />
            : size.width > 0 ? layers.map((a) => (
              <div key={kind === "image" ? kind : a.n} className="p-layer" style={place} data-next={(layers.length > 1 && a === artifact) || undefined} onLoadCapture={() => loaded(a)} onLoadedMetadataCapture={() => loaded(a)} onErrorCapture={() => loaded(a)}>
                <Body artifact={a} {...box} place="full" active={!parts.mode} commenting={parts.mode} />
              </div>
            )) : null}
          {/* The browser also reports a move when only the layout under the pointer changed. */}
          {typing && kind === "page" && !parts.mode ? <div className="p-shield" onPointerMove={(e) => { if (e.movementX || e.movementY) uncover(); }} onPointerDown={uncover} onWheel={uncover} /> : null}
        </div>
        {label ? <span className="p-version-tag" aria-hidden="true">{label}</span> : null}
      </article>
      {/* On a page the user scrolls and clicks through, the marks would only be in the way. */}
      {still || writing || layers.length > 1 || (kind === "page" && !parts.mode) ? null : <CommentMarks artifact={artifact} card={parts.card} hover={parts.hover} />}
    </>
  );
}
