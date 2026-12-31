// Arrows between the cards of a surface. The lines lie under the cards, the words and the dots to pull an arrow from above
// them. Not edges of React Flow: those need handles inside every card and know nothing about cards in folders.
import { useReactFlow, useViewportStore, ViewportPortal, type XYPosition } from "@xyflow/react";
import { type CSSProperties, type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { type Box, clamp, LABEL_MAX } from "../shared/model";
import { nameOf } from "./Content";
import { useHost } from "./host";
import { keyOf, type Path, pathOf, type Shown } from "./linkPath";
import type { ArtifactNode } from "./nodes";
import type { LinkActions } from "./useLinks";
import { edgePan } from "./useSelect";

const SIDES = ["top", "right", "bottom", "left"] as const;
/** So far from a card (px on the screen) its dots stay: the pointer is on the way to them. */
const NEAR = 34;
/** The tip of an arrow and a dot need so much between them. */
const TIP_ROOM = 30;
const boxOf = (n: ArtifactNode): Box => ({ ...n.position, w: n.width ?? 0, h: n.height ?? 0 });
/** Less than this (px on the screen) is a click. */
const MOVED = 5;
const nodeAt = (t: Element | null) => t?.closest<HTMLElement>(".react-flow__node")?.dataset.id ?? null;

/** Keeps `--p-px` = 1 px of the screen. Only this redraws with every step of a zoom. */
function Scale({ children }: { children: ReactNode }) {
  const zoom = useViewportStore((s) => s.transform[2]);
  return <div className="p-links" style={{ "--p-px": 1 / zoom } as CSSProperties}>{children}</div>;
}

function Line({ path, dashed }: { path: Path; dashed?: boolean }) {
  return (
    <>
      <path className="p-link-line" data-dashed={dashed || undefined} d={path.d} />
      <path className="p-link-tip" d="M-9 -5.5 L0 0 L-9 5.5" style={{ transform: `translate(${path.tip.x}px,${path.tip.y}px) rotate(${path.tip.angle}deg) scale(min(var(--p-k), ${path.tip.fit}))` }} />
    </>
  );
}

/** The card under the pointer, or the one it has just left. A finger has no hover: the marked card has the dots. */
function useNear(root: RefObject<HTMLElement | null>, off: boolean) {
  const [near, setNear] = useState<string | null>(null);
  useEffect(() => {
    const el = root.current;
    if (!el || off) return setNear(null);
    let last: string | null = null;
    const move = (e: PointerEvent) => {
      if (e.pointerType === "touch" || e.buttons || !(e.target instanceof Element)) return;
      let next = nodeAt(e.target);
      if (next === null && last !== null && e.target.closest(".react-flow")) {
        const r = el.querySelector(`.react-flow__node[data-id="${last}"]`)?.getBoundingClientRect();
        if (r && e.clientX > r.left - NEAR && e.clientX < r.right + NEAR && e.clientY > r.top - NEAR && e.clientY < r.bottom + NEAR) next = last;
      }
      if (next !== last) setNear(next);
      last = next;
    };
    const leave = () => { last = null; setNear(null); };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerleave", leave);
    return () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerleave", leave);
    };
  }, [root, off]);
  return near;
}

type Pulled = { from: string; pointer: number; at: XYPosition };
/** The arrow in the hand. It ends on the card under the pointer, elsewhere it is gone. */
function Pull({ pulled, box, root, handsOn, onEnd }: { pulled: Pulled; box(id: string): Box | null; root: RefObject<HTMLElement | null>; handsOn: RefObject<number>; /** `under` = the card under a pointer that has not moved. */ onEnd(to: string | null, under?: string | null): void }) {
  const flow = useReactFlow<ArtifactNode>();
  const [now, setNow] = useState<{ x: number; y: number; to: string | null } | null>(null);
  const end = useRef(onEnd);
  end.current = onEnd;
  useEffect(() => {
    const controller = new AbortController();
    const capture = { capture: true, signal: controller.signal };
    let at = pulled.at, to: string | null = null, frame = 0, moved = false;
    const look = () => {
      moved ||= Math.hypot(at.x - pulled.at.x, at.y - pulled.at.y) >= MOVED;
      if (!moved) return;
      const under = nodeAt(document.elementFromPoint(at.x, at.y));
      to = under === pulled.from ? null : under;
      const { x, y } = flow.screenToFlowPosition(at);
      setNow((old) => (old?.x === x && old.y === y && old.to === to ? old : { x, y, to }));
    };
    // Every frame: at the edge the canvas moves under a pointer that stands still, a wheel does the same.
    const step = () => {
      const area = root.current?.getBoundingClientRect();
      if (area && moved) {
        const x = edgePan(at.x, area.left, area.right), y = edgePan(at.y, area.top, area.bottom);
        const view = flow.getViewport();
        if (x || y) void flow.setViewport({ ...view, x: view.x + x, y: view.y + y });
      }
      handsOn.current = Date.now();
      look();
      frame = requestAnimationFrame(step);
    };
    const mine = (e: PointerEvent) => e.pointerId === pulled.pointer;
    window.addEventListener("pointermove", (e) => {
      if (!mine(e)) return;
      // The button came up outside the window.
      if (!e.buttons) return end.current(null);
      at = { x: e.clientX, y: e.clientY };
    }, capture);
    window.addEventListener("pointerup", (e) => {
      if (!mine(e)) return;
      at = { x: e.clientX, y: e.clientY };
      look();
      end.current(to, moved ? null : nodeAt(document.elementFromPoint(at.x, at.y)));
    }, capture);
    window.addEventListener("pointercancel", (e) => { if (mine(e)) end.current(null); }, capture);
    window.addEventListener("blur", (e) => { if (e.target === window) end.current(null); }, capture);
    window.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      end.current(null);
    }, capture);
    step();
    return () => { controller.abort(); cancelAnimationFrame(frame); };
  }, [flow, pulled, root, handsOn]);
  const from = box(pulled.from);
  if (!now || !from) return null;
  const to = now.to === null ? null : box(now.to);
  return (
    <>
      <svg className="p-link-pulled" aria-hidden><Line path={pathOf(from, to ?? { x: now.x, y: now.y, w: 0, h: 0 })} /></svg>
      {to ? <div className="p-link-target" style={{ left: to.x, top: to.y, width: to.w, height: to.h }} /> : null}
    </>
  );
}

/** The words on an arrow. Selected: what can be done with it. */
function Words({ shown, path, actions }: { shown: Shown; path: Path; actions: LinkActions }) {
  const { Icon } = useHost();
  const flow = useReactFlow();
  const reveal = useCallback((field: HTMLInputElement | null) => {
    const area = field?.closest(".p-canvas")?.getBoundingClientRect();
    if (!field || !area) return;
    const r = field.getBoundingClientRect(), view = flow.getViewport();
    const dx = clamp(0, area.left + 8 - r.left, area.right - 8 - r.right);
    const dy = clamp(0, area.top + 8 - r.top, area.bottom - 8 - r.bottom);
    if (dx || dy) void flow.setViewport({ ...view, x: view.x + dx, y: view.y + dy });
    field.focus({ preventScroll: true });
  }, [flow]);
  const on = actions.selected?.key === shown.key;
  const [first] = shown.links;
  const many = shown.links.length > 1;
  const label = many ? shown.links.map((l) => l.label).filter(Boolean).join(", ") : first?.label ?? "";
  const editing = on && actions.editing;
  /** Escape closes the field too, and with it comes a blur. */
  const given = useRef(false);
  if (!label && !on) return null;
  const finish = (text: string | null) => {
    if (given.current) return;
    given.current = true;
    if (text !== null) actions.write(shown, text);
  };
  return (
    <div className="p-link-words nopan nodrag" data-link={shown.key} data-selected={on || undefined} data-place={path.words} style={{ left: path.mid.x, top: path.mid.y }}>
      {editing ? (
        <input
          ref={reveal}
          aria-label="Words on the arrow"
          placeholder="A few words"
          maxLength={LABEL_MAX}
          defaultValue={label}
          onFocus={(e) => { given.current = false; e.target.select(); }}
          onBlur={(e) => { finish(e.target.value); actions.close(false); }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
            e.preventDefault();
            e.stopPropagation();
            finish(e.key === "Enter" ? e.currentTarget.value : null);
            actions.close(true);
          }}
        />
      ) : (
        <>
          <button type="button" className="p-link-text" disabled={on && many} title={on && !many ? "Write on the arrow (Enter)" : undefined} onClick={() => actions.select(shown.key, on)}>
            {label || (many ? `${shown.links.length} arrows` : "Add words")}
          </button>
          {on ? <button type="button" className="p-link-drop" aria-label={many ? `Delete ${shown.links.length} arrows` : "Delete arrow"} title="Delete (⌫)" onClick={() => actions.remove(shown)}><Icon name="canvas-mode/trash" className="ds-ic" /></button> : null}
        </>
      )}
    </div>
  );
}

type Props = {
  root: RefObject<HTMLElement | null>;
  nodes: readonly ArtifactNode[];
  actions: LinkActions;
  handsOn: RefObject<number>;
  /** Something else has the pointer: a drag, comments, marking, writing. No dots then. */
  busy: boolean;
  /** Arrows cannot be touched at all. */
  off: boolean;
};
export function Links({ root, nodes, actions, handsOn, busy, off }: Props) {
  const [pulled, setPulled] = useState<Pulled | null>(null);
  const near = useNear(root, busy || !!pulled);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const box = (id: string) => { const n = byId.get(id); return n ? boxOf(n) : null; };
  const name = (id: string) => { const n = byId.get(id); return n ? nameOf(n.data.artifact) : id; };
  const keys = new Set(actions.list.map((l) => l.key));
  const boxes = new Map(nodes.map((n) => [n.id, boxOf(n)]));
  const cards = [...boxes.values()];
  const lines = actions.list.flatMap((shown) => {
    const from = boxes.get(shown.from), to = boxes.get(shown.to);
    return from && to ? [{ shown, path: pathOf(from, to, keys.has(keyOf(shown.to, shown.from)), cards) }] : [];
  });
  const [one, second] = nodes.filter((n) => n.selected);
  const source = busy || pulled ? undefined : byId.get(near ?? "") ?? (second ? undefined : one);
  const at = source && boxOf(source);
  /** An arrow ends where the dot would be: the dot makes room for its tip. */
  const aside = (side: typeof SIDES[number]) => {
    if (!source || !at) return false;
    const x = side === "left" ? at.x : side === "right" ? at.x + at.w : at.x + at.w / 2;
    const y = side === "top" ? at.y : side === "bottom" ? at.y + at.h : at.y + at.h / 2;
    return lines.some((l) => l.shown.to === source.id && Math.hypot(l.path.tip.x - x, l.path.tip.y - y) < TIP_ROOM);
  };
  const end = (to: string | null, under?: string | null) => {
    setPulled(null);
    actions.setPulling(false);
    root.current?.focus({ preventScroll: true });
    if (pulled && to !== null) actions.draw(pulled.from, to);
    if (under) actions.pick(under);
  };
  return (
    <ViewportPortal>
      <Scale>
        <svg className="p-link-lines" data-off={off || undefined}>
          <title>Arrows</title>
          {lines.map(({ shown, path }) => (
            // biome-ignore lint/a11y/useSemanticElements: a line of an SVG
            <g
              key={shown.key}
              role="button"
              tabIndex={off ? -1 : 0}
              className="p-link-arrow"
              aria-label={`Arrow from ${name(shown.from)} to ${name(shown.to)}`}
              data-selected={actions.selected?.key === shown.key || undefined}
              onFocus={() => { if (!off && actions.selected?.key !== shown.key) actions.select(shown.key); }}
              onClick={() => actions.select(shown.key)}
              onDoubleClick={() => actions.select(shown.key, shown.links.length === 1)}
              onContextMenu={(e) => { e.preventDefault(); actions.select(shown.key); }}
            >
              <path className="p-link-hit" d={path.d} />
              <Line path={path} dashed={shown.inside} />
            </g>
          ))}
        </svg>
        <div className="p-link-over" data-off={off || undefined}>
          {lines.map(({ shown, path }) => <Words key={shown.key} shown={shown} path={path} actions={actions} />)}
          {source && at ? (
            <div className="p-link-dots" style={{ left: at.x, top: at.y, width: at.w, height: at.h }}>
              {SIDES.map((side) => (
                <div
                  key={side}
                  className="p-link-dot nopan nodrag"
                  data-side={side}
                  data-aside={aside(side) || undefined}
                  title="Pull an arrow to another card"
                  onPointerDown={(e) => {
                    if (e.button !== 0 || !e.isPrimary || e.shiftKey || root.current?.dataset.hand) return;
                    e.preventDefault();
                    // A finger is captured by the dot, which is about to go.
                    e.currentTarget.releasePointerCapture?.(e.pointerId);
                    actions.select(null);
                    actions.setPulling(true);
                    setPulled({ from: source.id, pointer: e.pointerId, at: { x: e.clientX, y: e.clientY } });
                  }}
                />
              ))}
            </div>
          ) : null}
          {pulled ? <Pull pulled={pulled} box={box} root={root} handsOn={handsOn} onEnd={end} /> : null}
        </div>
      </Scale>
    </ViewportPortal>
  );
}
