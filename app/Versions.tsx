// The versions of 1 card: the chip that opens them and the panel in the full view.
import { useEffect, useId, useRef } from "react";
import type { Artifact, Version } from "../shared/model";
import { useHost } from "./host";
import type { useVersions } from "./useVersions";
import "./versions.css";

const AUTHOR = { agent: "agent", user: "you", both: "agent and you" } satisfies Record<Version["by"], string>;
const TIME = { hour: "2-digit", minute: "2-digit" } as const;
function when(at: number) {
  const date = new Date(at);
  return date.toDateString() === new Date().toDateString() ? date.toLocaleTimeString([], TIME) : date.toLocaleString([], { day: "numeric", month: "short", ...TIME });
}

export function VersionChip({ artifact, open }: { artifact: Artifact; open(): void }) {
  const { Icon } = useHost();
  return (
    <button type="button" className="p-version-chip nodrag nopan nokey" title="Versions" aria-label={`Versions of ${artifact.title}, now version ${artifact.n}`}
      onClick={(e) => { e.stopPropagation(); open(); }} onDoubleClick={(e) => e.stopPropagation()}>
      <Icon name="canvas-mode/versions" className="ds-ic" />v{artifact.n}
    </button>
  );
}

export function VersionPanel({ now, versions, look, putBack }: {
  /** The number on the canvas. */
  now: number;
  versions: ReturnType<typeof useVersions>;
  look(n: number, pair?: boolean): void;
  putBack(n: number): void;
}) {
  const { items, n, pair } = versions;
  const base = useId();
  const picked = n ?? now;
  const list = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another row is selected
  useEffect(() => { list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" }); }, [picked, items]);
  return (
    <aside className="p-versions" aria-label="Versions">
      <h2>Versions <span aria-hidden="true"><kbd className="ds-kbd">↑</kbd> <kbd className="ds-kbd">↓</kbd></span></h2>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: the arrows work in the whole full view (FullView.tsx) */}
      <div ref={list} className="p-version-list" role="listbox" tabIndex={0} aria-label="Versions" aria-activedescendant={items.some((v) => v.n === picked) ? `${base}${picked}` : undefined}
        onClick={(e) => {
          const row = (e.target as HTMLElement).closest<HTMLElement>("[data-n]");
          if (row) look(Number(row.dataset.n));
        }}>
        {items.map((v) => (
          // biome-ignore lint/a11y/useFocusableInteractive: the list has the focus, aria-activedescendant says which row
          <div key={v.n} id={`${base}${v.n}`} className="p-version" role="option" data-n={v.n} data-now={v.n === now || undefined} aria-selected={v.n === picked}>
            <b>v{v.n}</b>
            <span>{v.n === now ? "On the canvas now" : when(v.at)}</span>
            <small>{v.n === now ? `${when(v.at)} · ` : ""}{AUTHOR[v.by]}</small>
          </div>
        ))}
      </div>
      <footer>
        {n === null ? <p>Pick an older version to look at it. Nothing changes until you put it back.</p> : <>
          <button type="button" className="ds-btn" aria-label={`Side by side: version ${n} and now`} aria-pressed={pair} onClick={() => look(n, !pair)}>Side by side</button>
          <button type="button" className="ds-btn ds-btn-primary" onClick={() => putBack(n)}>Put version {n} back</button>
        </>}
      </footer>
    </aside>
  );
}
