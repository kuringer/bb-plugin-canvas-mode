// The short notice above the composer with at most 1 action: undo, try the undo again, or show a card.
import { useCallback, useRef, useState } from "react";
import type { Artifact } from "../shared/model";
import type { Notice } from "./Dock";

const NOTICE_MS = 8000;

export function useNotice() {
  const [notice, setNotice] = useState<Notice | null>(null);
  const lastId = useRef(0);
  const dismiss = useCallback(() => setNotice(null), []);
  const say = useCallback((text: string, action?: string, run?: () => void) => {
    const id = ++lastId.current;
    setNotice({ id, text, ...(action ? { action } : {}), run: () => { dismiss(); run?.(); } });
    window.setTimeout(() => setNotice((n) => (n?.id === id ? null : n)), NOTICE_MS);
  }, [dismiss]);
  return { notice, say, dismiss };
}

/** `surface` = what the user looks at: the place is named only when the card is elsewhere. */
export function addedText(card: Artifact, surface: string | null, artifacts: readonly Artifact[]) {
  if (card.parent === surface) return `Added: ${card.title}`;
  const place = card.parent === null ? "on the canvas" : `to ${artifacts.find((a) => a.id === card.parent)?.title}`;
  return `Added ${place}: ${card.title}`;
}
