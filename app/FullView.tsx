// One card on the whole canvas. The message below is about this card only; arrows go to its neighbours, Escape goes back.
import { ReactFlowProvider } from "@xyflow/react";
import { type RefObject, useEffect, useRef } from "react";
import type { Artifact } from "../shared/model";
import { useCard } from "./ArtifactCard";
import { CommentMode } from "./Comments";
import { useHost } from "./host";
import { motion } from "./motion";
import { Sheet } from "./Sheet";
import { copyLabel, endingOf } from "./take";
import { type Picture, usePicture } from "./usePicture";
import type { useTake } from "./useTake";
import type { useVersions } from "./useVersions";
import { VersionPanel } from "./Versions";

const GROW_MS = 220;

export function FullView({ artifact, cards, from, versions, look, putBack, picture, take }: {
  artifact: Artifact;
  cards: readonly Artifact[];
  /** Where the card is on the canvas, for the way in. */
  from: DOMRect | null;
  versions: ReturnType<typeof useVersions>;
  look(n: number, pair?: boolean): void;
  putBack(n: number): void;
  /** For `useWheel`. */
  picture: RefObject<Picture | null>;
  take: ReturnType<typeof useTake>;
}) {
  const { Icon } = useHost();
  const { setFull, working } = useCard();
  const box = useRef<HTMLDivElement>(null);
  const { view, close: near, whole, drag } = usePicture(artifact.kind === "image" ? artifact.id : null, box, picture);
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
    if (!from || !to || motion(GROW_MS) === 0) return;
    box.current?.animate([
      { transformOrigin: "0 0", transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`, opacity: 0.4 },
      { transformOrigin: "0 0", transform: "none", opacity: 1 },
    ], { duration: GROW_MS, easing: "cubic-bezier(.2,.8,.2,1)" });
  }, []);
  const { panel, n, old } = versions;
  const pair = versions.pair && !!old;
  /** What the user looks at. */
  const looked = old ?? artifact;
  const copy = copyLabel(looked);
  const stepVersion = (by: number) => {
    const next = panel ? versions.beside(by) : undefined;
    if (next !== undefined) look(next);
    return panel;
  };
  // The button that had the focus may be gone.
  // biome-ignore lint/correctness/useExhaustiveDependencies: after each change of what the panel offers
  useEffect(() => { if (document.activeElement === document.body) box.current?.focus({ preventScroll: true }); }, [artifact.id, panel, n]);
  const latest = useRef({ step, stepVersion });
  latest.current = { step, stepVersion };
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
      if (e.key === "ArrowRight") latest.current.step(1);
      else if (e.key === "ArrowLeft") latest.current.step(-1);
      else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && latest.current.stepVersion(e.key === "ArrowDown" ? 1 : -1)) {}
      else if (e.key === "Enter" && !t.closest("button,a")) canvas?.querySelector<HTMLElement>(".p-dock :is([contenteditable=true],input,textarea)")?.focus();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  return (
    <div className="p-full" data-panel={panel || undefined}>
      <section className="p-full-area" data-near={near || undefined} {...drag} ref={box} tabIndex={-1} aria-label={`Full view: ${artifact.title}`}>
        {/* A provider of its own: the pins read the zoom, here it is always 1. */}
        <ReactFlowProvider key={artifact.id}>
          <Sheet artifact={old ?? artifact} still={!!old} view={view} onEdit={versions.leave} next={versions.next} label={old && `Version ${old.n}`} pair={pair} working={!old && working.has(artifact.id)} />
          {pair ? <Sheet artifact={artifact} still view={view} label="Now" pair working={working.has(artifact.id)} /> : null}
        </ReactFlowProvider>
      </section>
      {panel ? <VersionPanel now={artifact.n} versions={versions} look={look} putBack={putBack} /> : null}
      <div className="p-controls" role="toolbar" aria-label="Full view">
        <CommentMode />
        {artifact.kept > 0 ? (
          <button type="button" className="ds-icon-btn p-versions-toggle" aria-label={`Versions, now version ${artifact.n}`} aria-pressed={panel} onClick={versions.toggle}>
            <Icon name="canvas-mode/versions" className="ds-ic" />v{artifact.n}
            <span className="p-tool-tip" aria-hidden="true">Versions</span>
          </button>
        ) : null}
        {artifact.kind === "image" ? <button type="button" className="ds-icon-btn" aria-label="Show whole picture" title="Show whole picture" disabled={!near} onClick={whole}><Icon name="Maximize2" className="ds-ic" /></button> : null}
        {copy ? <button type="button" className="ds-icon-btn" aria-label={copy} title={copy} onClick={() => take.copy(looked)}><Icon name="Copy" className="ds-ic" /></button> : null}
        <button type="button" className="ds-icon-btn" aria-label={`Download ${endingOf(looked)}`} title={`Download ${endingOf(looked)}`} onClick={() => void take.download([looked])}><Icon name="Download" className="ds-ic" /></button>
        <span className="p-sep" />
        <button type="button" className="ds-icon-btn" aria-label="Previous card" title="Previous card (←)" disabled={cards.length < 2} onClick={() => step(-1)}><Icon name="ArrowLeft" className="ds-ic" /></button>
        <span className="p-zoom p-count">{at + 1} / {cards.length}</span>
        <button type="button" className="ds-icon-btn" aria-label="Next card" title="Next card (→)" disabled={cards.length < 2} onClick={() => step(1)}><Icon name="ArrowRight" className="ds-ic" /></button>
        <button type="button" className="ds-icon-btn" aria-label="Close full view" title="Back to the canvas (Esc)" onClick={close}><Icon name="X" className="ds-ic" /></button>
      </div>
    </div>
  );
}
