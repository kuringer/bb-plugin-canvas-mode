// The mark of a card or a folder the user has marked: a check when they mark more of them, a thin line around a single one.
// It is as big on the screen at any zoom, so it is seen from far away too.
import { useViewportStore } from "@xyflow/react";
import type { CSSProperties } from "react";
import { useHost } from "./host";

export function Mark({ many }: { many: boolean }) {
  const { Icon } = useHost();
  const zoom = useViewportStore((s) => s.transform[2]);
  const px = { "--p-px": `${1 / zoom}px` } as CSSProperties;
  return many ? <div className="p-check" style={px}><Icon name="Check" /></div> : <div className="p-ring" style={px} />;
}
