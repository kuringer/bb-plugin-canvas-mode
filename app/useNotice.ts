// The short notice above the composer with at most 1 action (undo, try again, show a card) and the error banner.
import { useCallback, useRef, useState } from "react";
import type { Artifact } from "../shared/model";
import type { Notice } from "./Dock";

/** Long enough to read it. */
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

export function useFailure() {
  const [error, setError] = useState<string | null>(null);
  const until = useRef(0);
  /** Answers false, so that a save can end with it: `.then(() => true, fail("..."))`. */
  const fail = useCallback((what: string) => (e: unknown) => {
    setError(`${what}: ${e instanceof Error ? e.message : String(e)}`);
    until.current = Date.now() + NOTICE_MS;
    return false;
  }, []);
  /** The next snapshot may clear it at once. */
  const wasRead = useCallback(() => { until.current = 0; }, []);
  /** For every snapshot. One about something else often comes right after the error, then it waits. */
  const clearRead = useCallback(() => {
    const end = until.current, left = end - Date.now();
    if (left <= 0) setError(null);
    else window.setTimeout(() => { if (until.current === end) setError(null); }, left);
  }, []);
  return { error, fail, wasRead, clearRead };
}

/** `surface` = what the user looks at: the place is named only when the card is elsewhere. */
export function addedText(card: Artifact, surface: string | null, artifacts: readonly Artifact[]) {
  if (card.parent === surface) return `Added: ${card.title}`;
  const place = card.parent === null ? "on the canvas" : `to ${artifacts.find((a) => a.id === card.parent)?.title}`;
  return `Added ${place}: ${card.title}`;
}
