// Right-click menu of the canvas. What it offers is up to the caller; here is only the place, the keyboard and the closing.
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef } from "react";

export type MenuItem = {
  /** When 2 items may have the same label. */
  id?: string;
  label: string;
  keys?: string;
  danger?: boolean;
  /** Also in the bar at the top. */
  bar?: boolean;
  /** `from` = the button of the bar. */
  run(from?: HTMLElement): void;
};
type Props = { at: { x: number; y: number }; label: string; items: MenuItem[]; onClose(): void };

export function ContextMenu({ at, label, items, onClose }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    const el = box.current;
    const area = el?.parentElement?.getBoundingClientRect();
    if (!el || !area) return;
    el.style.left = `${Math.max(8, Math.min(at.x - area.left, area.width - el.offsetWidth - 8))}px`;
    el.style.top = `${Math.max(8, Math.min(at.y - area.top, area.height - el.offsetHeight - 8))}px`;
  }, [at]);
  useEffect(() => {
    const canvas = box.current?.parentElement;
    const before = document.activeElement;
    box.current?.querySelector("button")?.focus({ preventScroll: true });
    const away = (e: Event) => { if (!(e.target instanceof Node && box.current?.contains(e.target))) close.current(); };
    const leave = () => close.current();
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("wheel", away, true);
    window.addEventListener("blur", leave);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("wheel", away, true);
      window.removeEventListener("blur", leave);
      // Whoever took the focus meanwhile keeps it.
      if (document.activeElement !== document.body) return;
      const back = before instanceof HTMLElement && before !== document.body && before.isConnected ? before : canvas;
      back?.focus({ preventScroll: true });
    };
  }, []);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape" || e.key === "Tab") onClose();
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const all = Array.from(box.current?.querySelectorAll("button") ?? []);
      const next = all.indexOf(document.activeElement as HTMLButtonElement) + (e.key === "ArrowDown" ? 1 : -1);
      all.at(next % all.length)?.focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <div ref={box} className="p-menu" role="menu" tabIndex={-1} aria-label={label} onKeyDown={onKeyDown} onContextMenu={(e) => e.preventDefault()}>
      {items.map((item) => (
        <button key={item.id ?? item.label} type="button" role="menuitem" data-danger={item.danger || undefined} onClick={() => { onClose(); item.run(); }}>
          <span>{item.label}</span>{item.keys ? <kbd className="ds-kbd">{item.keys}</kbd> : null}
        </button>
      ))}
    </div>
  );
}
