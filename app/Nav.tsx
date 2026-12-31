// The strip itself: a line for every card, its picture on the way over it, an arrow on each side and what is new.
import { type CSSProperties, type KeyboardEvent, memo, type PointerEvent, type RefObject, useEffect, useRef, useState } from "react";
import { type Artifact, type News, nameOf } from "../shared/model";
import { Thumb } from "./Content";
import { cardCount } from "./Folder";
import { useHost } from "./host";
import { type Mark, WORD } from "./NewDot";
import { nearestTick, PITCH, type Tick } from "./navTicks";
import { when } from "./when";
import "./nav.css";

/** The pointer on its way to the message box opens nothing. */
const SHOW_MS = 120;
/** A page is drawn only when the pointer rests. */
const REST_MS = 90;
const PICTURE = { w: 236, h: 140 };
const PREVIEW_W = PICTURE.w + 14;

const Ticks = memo(function Ticks({ ticks, marks, drawn }: { ticks: readonly Tick[]; marks: ReadonlyMap<string, Mark>; drawn(): void }) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: new lines do not know what is in view
  useEffect(drawn, [ticks, drawn]);
  return ticks.map(({ card, at }) => <i key={card.id} className="p-nav-tick" data-kind={card.kind} data-new={marks.has(card.id) || undefined} style={{ left: `${at * 100}%` }} />);
});

function Preview({ card, at, mark, time }: { card: Artifact; at: number; mark: Mark | undefined; time: number | undefined }) {
  const [rested, setRested] = useState(card.kind === "page" ? "" : card.id);
  useEffect(() => {
    const t = window.setTimeout(() => setRested(card.id), REST_MS);
    return () => window.clearTimeout(t);
  }, [card.id]);
  return (
    <div className="p-nav-preview" data-kind={card.kind} style={{ width: PREVIEW_W, left: `clamp(calc(50% - 50cqw + 8px), calc(var(--p-nav-from) + (100% - var(--p-nav-from) - var(--p-nav-to)) * ${at} - ${PREVIEW_W / 2}px), calc(50% + 50cqw - ${PREVIEW_W + 8}px))` }} aria-hidden="true">
      {card.kind !== "page" || rested === card.id ? <Thumb artifact={card} {...PICTURE} /> : <div className="p-thumb" style={{ width: PICTURE.w, height: PICTURE.h }} />}
      <strong>{nameOf(card)}</strong>
      <small><span>{card.kind}{time ? `, ${when(time)}` : ""}</span>{mark ? <b>{WORD[mark]}</b> : null}</small>
    </div>
  );
}

export const Nav = memo(function Nav({ ticks, width, times, marks, unseen, current, canvas, go, step, nextNew, drawn }: {
  ticks: readonly Tick[];
  /** px the lines would like. */
  width: number;
  times: Readonly<Record<string, News>>;
  marks: ReadonlyMap<string, Mark>;
  /** How many cards the user has not seen, also in folders. */
  unseen: number;
  current: string | null;
  canvas: RefObject<HTMLElement | null>;
  go(id: string): void;
  step(by: 1 | -1): void;
  nextNew(): void;
  /** There is something new on the page to show the view on. */
  drawn(): void;
}) {
  const { Icon } = useHost();
  const track = useRef<HTMLDivElement>(null);
  /** The line under the pointer or the keys. */
  const [hint, setHint] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const pressed = useRef(false);
  /** The line of the last click: its picture would only cover the card. */
  const clicked = useRef(-1);
  const here = ticks.findIndex((t) => t.card.id === current);
  const hinted = hint === null ? undefined : ticks[Math.min(hint, ticks.length - 1)];
  const card = hinted?.card;

  const over = hint !== null;
  useEffect(() => {
    if (!over) return setOpen(false);
    const t = window.setTimeout(() => setOpen(true), SHOW_MS);
    return () => window.clearTimeout(t);
  }, [over]);
  // The lines and the card on the canvas get their marks straight, so no line is drawn again on the way of the pointer.
  useEffect(() => {
    const lines = track.current?.querySelectorAll<HTMLElement>(".p-nav-tick") ?? [];
    const index = card ? ticks.findIndex((t) => t.card.id === card.id) : -1;
    lines.forEach((line, i) => {
      const far = index < 0 ? 9 : Math.abs(i - index);
      if (far < 3) line.dataset.near = String(far);
      else delete line.dataset.near;
      line.toggleAttribute("data-current", i === here);
    });
    const node = card && canvas.current?.querySelector(`.react-flow__node[data-id="${card.id}"]`);
    node?.setAttribute("data-hinted", "");
    drawn();
    return () => node?.removeAttribute("data-hinted");
  }, [ticks, card, here, canvas, drawn]);

  const under = (e: PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    return nearestTick(ticks, (e.clientX - r.left) / r.width);
  };
  const leave = () => {
    if (pressed.current) return;
    clicked.current = -1;
    setHint(null);
  };
  const jump = (i: number | null) => {
    const to = i === null ? undefined : ticks[i]?.card;
    if (to) go(to.id);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const from = hint ?? here;
    const last = ticks.length - 1;
    const to = { ArrowRight: Math.min(from + 1, last), ArrowUp: Math.min(from + 1, last), ArrowLeft: Math.max(from - 1, 0), ArrowDown: Math.max(from - 1, 0), Home: 0, End: last }[e.key];
    if (to !== undefined) setHint(to);
    else if (e.key === "Enter" || e.key === " ") jump(hint ?? Math.max(here, 0));
    else if (e.key === "Escape" && hint !== null) setHint(null);
    else return;
    // The canvas has other plans with these keys.
    e.preventDefault();
    e.stopPropagation();
  };
  const count = here < 0 ? cardCount(ticks.length) : `${here + 1} / ${ticks.length}`;
  const spoken = (t: Tick | undefined) => (t ? `Card ${ticks.indexOf(t) + 1} of ${ticks.length}: ${nameOf(t.card)}, ${t.card.kind}${marks.has(t.card.id) ? `, ${WORD[marks.get(t.card.id) as Mark].toLowerCase()}` : ""}` : cardCount(ticks.length));
  return (
    <nav className="p-nav" aria-label="Cards" onClickCapture={(e) => {
      // After a mouse click the keys belong to the canvas again.
      if (e.detail) canvas.current?.focus({ preventScroll: true });
    }}>
      {open && hinted ? <Preview card={hinted.card} at={hinted.at} mark={marks.get(hinted.card.id)} time={times[hinted.card.id]?.at} /> : null}
      <button type="button" className="ds-icon-btn" aria-label="Previous card" title="Previous card" disabled={ticks.length < 2} onClick={() => step(-1)}><Icon name="ChevronLeft" className="ds-ic" /></button>
      <div
        ref={track}
        className="p-nav-track"
        style={{ width, "--p-nav-steps": width / PITCH } as CSSProperties}
        role="slider"
        tabIndex={0}
        aria-label="Go to a card"
        aria-valuemin={1}
        aria-valuemax={ticks.length}
        aria-valuenow={(hint ?? Math.max(here, 0)) + 1}
        aria-valuetext={spoken(hinted ?? ticks[here])}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          pressed.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          setHint(under(e));
          setOpen(true);
        }}
        onPointerMove={(e) => {
          const i = under(e);
          if (!pressed.current && (e.pointerType === "touch" || i === clicked.current)) return;
          clicked.current = -1;
          setHint(i);
        }}
        onPointerUp={(e) => {
          if (!pressed.current) return;
          pressed.current = false;
          clicked.current = under(e);
          setHint(null);
          jump(clicked.current);
        }}
        onPointerCancel={() => { pressed.current = false; setHint(null); }}
        onPointerLeave={leave}
        onBlur={leave}
        onKeyDown={onKeyDown}
      >
        <Ticks ticks={ticks} marks={marks} drawn={drawn} />
      </div>
      <button type="button" className="p-nav-count" data-new={unseen > 0 || undefined} aria-disabled={unseen === 0} title={unseen ? "Go to the next card you have not seen" : undefined} onClick={() => { if (unseen) nextNew(); }}>{unseen ? `${unseen} new` : count}</button>
      <button type="button" className="ds-icon-btn" aria-label="Next card" title="Next card" disabled={ticks.length < 2} onClick={() => step(1)}><Icon name="ChevronRight" className="ds-ic" /></button>
      <span className="p-nav-say" role="status">{here < 0 ? "" : spoken(ticks[here])}</span>
    </nav>
  );
});
