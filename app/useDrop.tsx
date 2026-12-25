// Where dragged cards can go: the corners (new folder or out, trash), a folder, the path at the top. The pointer decides,
// not the outline of the card: cards are large and notes often lie on them. Staying over a folder or the path opens it.
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import type { Artifact } from "../shared/model";
import { Thumb } from "./Content";
import { useHost } from "./host";

export type Target = { kind: "trash" | "new" | "out" | "canvas" } | { kind: "folder"; id: string };
type Point = { x: number; y: number };
type Drag = { cards: readonly Artifact[]; from: string | null };
/** Corner targets reach from the edge of the canvas past their outline. */
const CORNER = { w: 240, h: 152 };
const HOVER_MS = 350;
const OPEN_MS = 650;

const holds = (r: DOMRect | undefined, { x, y }: Point) => !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;

function targetAt(root: HTMLElement, at: Point, { cards }: Drag, folder: string | null): Target | null {
  const area = root.getBoundingClientRect();
  if (!holds(area, at)) return null;
  const withFolder = cards.some((c) => c.kind === "folder");
  if (at.y > area.bottom - CORNER.h) {
    if (at.x > area.right - CORNER.w) return { kind: "trash" };
    if (at.x < area.left + CORNER.w && (folder !== null || !withFolder)) return { kind: folder === null ? "new" : "out" };
  }
  if (folder !== null && holds(root.querySelector("[data-drop=canvas]")?.getBoundingClientRect(), at)) return { kind: "canvas" };
  if (withFolder || holds(root.querySelector(".p-dock")?.getBoundingClientRect(), at)) return null;
  const mine = Array.from(root.querySelectorAll<HTMLElement>(".react-flow__node-folder")).filter((el) => !cards.some((c) => c.id === el.dataset.id) && holds(el.getBoundingClientRect(), at)).at(-1);
  return mine?.dataset.id ? { kind: "folder", id: mine.dataset.id } : null;
}
const same = (a: Target | null, b: Target | null) => a?.kind === b?.kind && (a as { id?: string } | null)?.id === (b as { id?: string } | null)?.id;

export function useDrop({ root, folder, open }: {
  root: RefObject<HTMLElement | null>;
  folder: RefObject<string | null>;
  /** Shows another surface during the drag; the cards stay in the hand. */
  open(surface: string | null, carry: readonly string[]): void;
}) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const [target, setTarget] = useState<Target | null>(null);
  const [opening, setOpening] = useState(false);
  const [at, setAt] = useState<Point>({ x: 0, y: 0 });
  const dragging = useRef<{ drag: Drag; target: Target | null; at: Point; cancelled: boolean } | null>(null);

  const look = useCallback(() => {
    const d = dragging.current;
    if (!d || !root.current) return;
    const next = targetAt(root.current, d.at, d.drag, folder.current);
    if (next) setAt(d.at);
    if (same(next, d.target)) return;
    d.target = next;
    setTarget(next);
    setOpening(false);
  }, [root, folder]);
  const start = useCallback((cards: readonly Artifact[], from: Point) => {
    const d = { cards, from: folder.current };
    dragging.current = { drag: d, target: null, at: from, cancelled: false };
    setDrag(d);
    setTarget(null);
  }, [folder]);
  const end = useCallback(() => {
    const d = dragging.current;
    dragging.current = null;
    setDrag(null);
    setTarget(null);
    setOpening(false);
    return d ? { target: d.target, cancelled: d.cancelled, from: d.drag.from } : null;
  }, []);

  // Escape ends the drag, but the physical release can still click the card or the pane.
  const cancelledPress = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    const capture = { capture: true, signal: controller.signal };
    window.addEventListener("pointerdown", () => { cancelledPress.current = false; }, capture);
    window.addEventListener("click", (e) => {
      if (!cancelledPress.current || e.detail === 0) return;
      cancelledPress.current = false;
      e.preventDefault();
      e.stopPropagation();
    }, capture);
    return () => controller.abort();
  }, []);

  const active = drag !== null;
  useEffect(() => {
    if (!active) return;
    const move = (e: PointerEvent) => {
      if (!dragging.current) return;
      dragging.current.at = { x: e.clientX, y: e.clientY };
      look();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !dragging.current) return;
      e.preventDefault();
      e.stopPropagation();
      dragging.current.cancelled = true;
      cancelledPress.current = true;
      // React Flow has no way to give up a drag: it ends like any other and the canvas puts the cards back.
      window.dispatchEvent(new MouseEvent("mouseup", { view: window, clientX: dragging.current.at.x, clientY: dragging.current.at.y }));
    };
    // The grabbed card may go away without a stop event (the agent deleted it).
    const up = () => window.setTimeout(end);
    // React Flow only recomputes a grabbed card on mousemove. A wheel changes the
    // transform without moving the mouse. Hit-test after the new transform is on screen.
    const viewport = root.current?.querySelector(".react-flow__viewport");
    const observer = new MutationObserver(() => {
      const d = dragging.current;
      if (!d) return;
      window.dispatchEvent(new MouseEvent("mousemove", { view: window, clientX: d.at.x, clientY: d.at.y }));
      look();
    });
    if (viewport) observer.observe(viewport, { attributes: true, attributeFilter: ["style"] });
    window.addEventListener("pointermove", move, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      observer.disconnect();
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, [active, look, end, root]);
  useEffect(() => {
    if (!target || (target.kind !== "folder" && target.kind !== "canvas")) return;
    const surface = target.kind === "folder" ? target.id : null;
    let timer = window.setTimeout(() => {
      setOpening(true);
      timer = window.setTimeout(() => {
        const d = dragging.current;
        if (!d) return;
        open(surface, d.drag.cards.map((c) => c.id));
        d.target = null;
        setTarget(null);
        setOpening(false);
        // The surface under the pointer is another one: React Flow learns it only from a move of the mouse.
        requestAnimationFrame(() => requestAnimationFrame(() => window.dispatchEvent(new MouseEvent("mousemove", { view: window, clientX: d.at.x, clientY: d.at.y }))));
      }, OPEN_MS);
    }, HOVER_MS);
    return () => window.clearTimeout(timer);
  }, [target, open]);
  return { drag, target, opening, at, start, end };
}

/** The dragged cards at the target: small, on its place, so the target stays visible. */
function Ghost({ cards, shown, at }: { cards: readonly Artifact[]; shown: boolean; at: Point }) {
  const top = cards.slice(0, 3).reverse();
  return (
    <div className="p-ghost" data-shown={shown || undefined} style={{ left: at.x, top: at.y }}>
      {top.map((a) => {
        const w = Math.min(92, (66 * a.w) / a.h);
        return <Thumb key={a.id} artifact={a} w={w} h={Math.min(66, (w * a.h) / a.w)} />;
      })}
      {cards.length > 1 ? <b>{cards.length}</b> : null}
    </div>
  );
}

export function DropLayer({ root, folder, drop: { drag, target, at } }: { root: RefObject<HTMLElement | null>; folder: string | null; drop: ReturnType<typeof useDrop> }) {
  const { Icon } = useHost();
  if (!drag) return null;
  const area = root.current?.getBoundingClientRect();
  const left = folder === null ? "new" : "out";
  const noLeft = folder === null && drag.cards.some((c) => c.kind === "folder");
  const place = (): Point => {
    if (!area || !target) return { x: 0, y: 0 };
    if (target.kind === "trash") return { x: area.width - 124, y: area.height - 62 };
    if (target.kind === "folder") {
      const r = root.current?.querySelector(`.react-flow__node-folder[data-id="${target.id}"]`)?.getBoundingClientRect();
      if (r) return { x: r.left + r.width / 2 - area.left, y: r.top + r.height * 0.16 - area.top };
    }
    if (target.kind === "new" || target.kind === "out") return { x: 124, y: area.height - 62 };
    return { x: at.x - area.left + 30, y: at.y - area.top + 50 };
  };
  return (
    <div className="p-drop" aria-hidden>
      {noLeft ? null : <div className="p-zone p-zone-left" data-over={target?.kind === left || undefined}><Icon name={left === "new" ? "canvas-mode/folder" : "canvas-mode/out"} className="ds-ic" />{left === "new" ? "New folder" : "Out to canvas"}</div>}
      <div className="p-zone p-zone-right" data-over={target?.kind === "trash" || undefined}><Icon name="canvas-mode/trash" className="ds-ic" />Trash</div>
      <Ghost cards={drag.cards} shown={target !== null} at={place()} />
    </div>
  );
}
