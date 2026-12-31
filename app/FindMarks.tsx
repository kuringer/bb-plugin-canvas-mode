// What the search draws on the canvas: the numbers of the list at the cards, the ring around the words, a veil on the rest.
import { useViewportStore, ViewportPortal } from "@xyflow/react";
import { type CSSProperties, memo, useMemo } from "react";
import type { Place } from "./findCamera";
import type { Group, Hit } from "./findText";
import type { ArtifactNode } from "./nodes";

/** The cards of the open surface that have the words: `own` = in themselves, otherwise in the cards of the folder. */
function byNode(groups: readonly Group[], folder: string | null, now: Hit | null) {
  const out = new Map<string, { n: number; group: Group; more: number }>();
  groups.forEach((group, i) => {
    const { surface, id } = group.doc;
    // An arrow has its number at its words.
    if (group.doc.kind === "arrow" && surface === folder) return;
    const node = surface === folder ? id : folder === null ? surface : null;
    if (node === null) return;
    const same = out.get(node);
    if (!same) out.set(node, { n: i + 1, group, more: 0 });
    else {
      same.more++;
      // On a folder the number of the current card.
      if (group.doc.key === now?.doc.key) Object.assign(same, { n: i + 1, group });
    }
  });
  return out;
}

/** Cards without the words step back. A rule instead of attributes: React Flow owns the elements. */
export function Veil({ groups, on }: { groups: readonly Group[]; on: boolean }) {
  const ids = useMemo(() => [...new Set(groups.flatMap(({ doc }) => [...(doc.kind === "arrow" ? doc.key.split(">") : [doc.id]), ...(doc.surface ? [doc.surface] : [])]))], [groups]);
  if (!on) return null;
  return <style>{`.p-canvas[data-finding] .react-flow__node:not(${ids.map((id) => `[data-id="${CSS.escape(id)}"]`).join()})::after{content:"";position:absolute;inset:-2px;z-index:3;border-radius:12px;background:color-mix(in srgb,var(--p-bg) 68%,transparent);pointer-events:none}`}</style>;
}

/** The number of an arrow is written into its words, wherever they lie. */
export function ArrowPins({ groups, folder, now }: { groups: readonly Group[]; folder: string | null; now: Hit | null }) {
  const rules = groups.flatMap(({ doc }, i) => {
    if (doc.kind !== "arrow" || doc.surface !== folder) return [];
    const at = `.p-canvas[data-finding] .p-link-words[data-link="${CSS.escape(doc.key)}"]`;
    return [`${at}{--p-find-n:"${i + 1}"${doc.key === now?.doc.key ? ";--p-find-no:var(--ds-fg)" : ""}}`];
  });
  return rules.length ? <style>{rules.join("")}</style> : null;
}

export function Pins({ groups, folder, nodes, ring, now, choose }: { groups: readonly Group[]; folder: string | null; nodes: readonly ArtifactNode[]; ring: { hit: Hit; place: Place } | null; now: Hit | null; choose(hit: Hit): void }) {
  const zoom = useViewportStore((s) => s.transform[2]);
  const found = useMemo(() => byNode(groups, folder, now), [groups, folder, now]);
  const at = ring && nodes.find((n) => n.id === ring.hit.doc.id)?.position;
  return (
    <ViewportPortal>
      <div className="p-find-marks" style={{ "--p-px": `${1 / zoom}px` } as CSSProperties}>
        {nodes.map(({ id, position }) => {
          const its = found.get(id);
          const [hit] = its?.group.hits ?? [];
          if (!its || !hit) return null;
          return (
            <Pin key={id} n={its.n} more={its.more} hit={hit} now={now?.doc.key === its.group.doc.key} x={position.x} y={position.y} choose={choose} />
          );
        })}
        {ring && at && ring.hit.doc.surface === folder ? ring.place.boxes.map((b) => (
          <div key={`${b.x},${b.y}`} className="p-find-ring" style={{ left: at.x + b.x, top: at.y + b.y, width: b.w, height: b.h }} />
        )) : null}
      </div>
    </ViewportPortal>
  );
}

/** Memo: a step of the arrows changes 2 of hundreds. */
const Pin = memo(function Pin({ n, more, hit, now, x, y, choose }: { n: number; more: number; hit: Hit; now: boolean; x: number; y: number; choose(hit: Hit): void }) {
  const { kind, title } = hit.doc;
  return (
    <button type="button" tabIndex={-1} className="p-find-pin nopan nodrag" data-kind={kind} data-now={now || undefined} title={title} aria-label={`Result ${n}: ${title}`}
      style={{ left: x, top: y }} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(hit)}>
      {n}{more ? <small>+{more}</small> : null}
    </button>
  );
});
