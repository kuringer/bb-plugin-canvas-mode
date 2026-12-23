// One card on the whole canvas. The message below is about this card only; arrows go to its neighbours, Escape goes back.
import { ReactFlowProvider } from "@xyflow/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Artifact } from "../shared/model";
import { Note, useCard } from "./ArtifactCard";
import { CommentMarks, useParts } from "./CommentMarks";
import { CommentMode } from "./Comments";
import { Body } from "./Content";
import { useHost } from "./host";

const GROW_MS = 220;

function Sheet({ artifact, working, onClose }: { artifact: Artifact; working: boolean; onClose(): void }) {
  const parts = useParts(artifact);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [writing, setWriting] = useState(false);
  /** The user writes the message: the page is covered until the pointer moves over it, so it cannot take the keyboard. */
  const [typing, setTyping] = useState(false);
  const body = useRef<HTMLDivElement>(null);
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
  const note = artifact.kind === "note";
  const uncover = () => setTyping(false);
  return (
    <>
      <article
        ref={parts.card}
        {...parts.handlers}
        className={`p-full-card ${note ? "p-note" : "p-card"}`}
        data-testid={`full-${artifact.id}`}
        data-kind={artifact.kind}
        data-open={!parts.mode || undefined}
        data-working={working || undefined}
        onDoubleClick={() => { if (note && !parts.mode) setWriting(true); }}
      >
        <div className="p-body" ref={body}>
          {note ? <Note artifact={artifact} editing={writing} onClose={() => setWriting(false)} />
            : size.width > 0 ? <Body artifact={artifact} {...size} active={!parts.mode} onEscape={onClose} /> : null}
          {/* The browser also reports a move when only the layout under the pointer changed. */}
          {typing && artifact.kind === "page" && !parts.mode ? <div className="p-shield" onPointerMove={(e) => { if (e.movementX || e.movementY) uncover(); }} onPointerDown={uncover} onWheel={uncover} /> : null}
        </div>
      </article>
      {/* On a page the user scrolls and clicks through, the marks would only be in the way. */}
      {writing || (artifact.kind === "page" && !parts.mode) ? null : <CommentMarks artifact={artifact} card={parts.card} hover={parts.hover} />}
    </>
  );
}

export function FullView({ artifact, cards, from }: { artifact: Artifact; cards: readonly Artifact[]; /** Where the card is on the canvas, for the way in. */ from: DOMRect | null }) {
  const { Icon } = useHost();
  const { setFull, working } = useCard();
  const box = useRef<HTMLDivElement>(null);
  const close = () => setFull(null);
  const at = cards.findIndex((c) => c.id === artifact.id);
  const step = (by: number) => {
    const next = cards[(at + by + cards.length) % cards.length];
    if (next) setFull(next.id);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the way in is animated
  useEffect(() => {
    box.current?.focus({ preventScroll: true });
    const to = box.current?.getBoundingClientRect();
    if (!from || !to || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    box.current?.animate([
      { transformOrigin: "0 0", transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`, opacity: 0.4 },
      { transformOrigin: "0 0", transform: "none", opacity: 1 },
    ], { duration: GROW_MS, easing: "cubic-bezier(.2,.8,.2,1)" });
  }, []);
  const latest = useRef(step);
  latest.current = step;
  const leave = useRef(close);
  leave.current = close;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target;
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || !(t instanceof Element) || t.closest("textarea,input,select,[role=menu],[role=dialog]")) return;
      const canvas = box.current?.closest(".p-canvas");
      if (t !== document.body && !canvas?.contains(t)) return;
      if (t.closest("[contenteditable=true],[role=textbox]")) {
        // The first Escape leaves the message, the next one the card.
        if (e.key === "Escape") box.current?.focus({ preventScroll: true });
        return;
      }
      if (e.key === "ArrowRight") latest.current(1);
      else if (e.key === "ArrowLeft") latest.current(-1);
      else if (e.key === "Enter" && !t.closest("button,a")) canvas?.querySelector<HTMLElement>(".p-dock :is([contenteditable=true],input,textarea)")?.focus();
      else if (e.key === "Escape" && t === document.body) leave.current();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  return (
    <div className="p-full">
      <section className="p-full-area" ref={box} tabIndex={-1} aria-label={`Full view: ${artifact.title}`}>
        <ReactFlowProvider><Sheet key={artifact.id} artifact={artifact} working={working.has(artifact.id)} onClose={close} /></ReactFlowProvider>
      </section>
      <div className="p-controls" role="toolbar" aria-label="Full view">
        <CommentMode />
        <span className="p-sep" />
        <button type="button" className="ds-icon-btn" aria-label="Previous card" title="Previous card (←)" disabled={cards.length < 2} onClick={() => step(-1)}><Icon name="ArrowLeft" className="ds-ic" /></button>
        <span className="p-zoom p-count">{at + 1} / {cards.length}</span>
        <button type="button" className="ds-icon-btn" aria-label="Next card" title="Next card (→)" disabled={cards.length < 2} onClick={() => step(1)}><Icon name="ArrowRight" className="ds-ic" /></button>
        <button type="button" className="ds-icon-btn" aria-label="Close full view" title="Back to the canvas (Esc)" onClick={close}><Icon name="X" className="ds-ic" /></button>
      </div>
    </div>
  );
}
