// The mark of a card or a folder the user has marked. It is as thick on the screen at any zoom, so it is seen from far away too.
import { useViewportStore } from "@xyflow/react";
import type { CSSProperties } from "react";

export function MarkRing({ many }: { many: boolean }) {
  const zoom = useViewportStore((s) => s.transform[2]);
  return <div className="p-ring" data-many={many || undefined} style={{ "--p-px": `${1 / zoom}px` } as CSSProperties} />;
}
