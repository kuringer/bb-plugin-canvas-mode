// New cards of the agent: the view goes to them, or a line tells about those out of sight.
import { type RefObject, useCallback, useRef } from "react";
import type { Artifact, Snapshot } from "../shared/model";
import { afterPaint } from "./motion";
import { addedText, type useNotice } from "./useNotice";

/** The user touched the view this recently: a new artifact must not move it away from them. */
const HANDS_ON_MS = 4000;

type Options = {
  folder: RefObject<string | null>;
  view: RefObject<{ editing: string | null; full: object | null }>;
  handsOn: RefObject<number>;
  /** The cards the user came for from the chat. */
  show: RefObject<readonly string[] | undefined>;
  goRef: RefObject<(to: string | null, focus?: string[]) => void>;
  showCards(ids: readonly string[]): void;
  frame(ids?: string[], duration?: number): void;
  visible(card: Artifact): boolean;
  say: ReturnType<typeof useNotice>["say"];
};

export function useArrivals({ folder, view, handsOn, show, goRef, showCards, frame, visible, say }: Options) {
  // A card that returns from the trash is not news.
  const seen = useRef(new Set<string>());
  /** `surface` = the one that was open, `known` = the cards of the last visit when the canvas opens where the user left it. */
  return useCallback((before: Snapshot | null, next: Snapshot, surface: string | null, known: ReadonlySet<string> | null) => {
    const added = next.artifacts.filter((a) => a.createdBy === "agent" && !seen.current.has(a.id));
    for (const a of added) seen.current.add(a.id);
    // Cards out of sight.
    const tell = (news: readonly Artifact[]) => {
      const [first] = news;
      if (first) say(addedText(first, folder.current, next.artifacts), "Show", () => goRef.current(first.parent, news.filter((a) => a.parent === first.parent).map((a) => a.id)));
    };
    if (known) return afterPaint(() => tell(added.filter((a) => !known.has(a.id) && (view.current.full || a.parent !== folder.current || !visible(a)))));
    if (!before) {
      if (next.artifacts.length > 0) afterPaint(() => {
        if (handsOn.current) return;
        const to = show.current;
        frame(undefined, to ? 0 : undefined);
        // From the whole canvas to the cards: the user sees where they lie.
        if (to) showCards(to);
      });
      return;
    }
    const wasEmpty = !before.artifacts.some((a) => a.parent === surface);
    const here = added.filter((a) => a.parent === folder.current);
    const inFull = view.current.full !== null;
    const unseen = here.filter((a) => inFull || !visible(a));
    // The first card of an empty canvas would otherwise stay in the corner.
    if (unseen.length ? !inFull : here.length && wasEmpty) {
      // The new card must be measured before fitView can see it.
      if (view.current.editing === null && Date.now() - handsOn.current > HANDS_ON_MS) {
        return afterPaint(() => { if (Date.now() - handsOn.current > HANDS_ON_MS) frame(); });
      }
    }
    tell(unseen.length ? unseen : added.filter((a) => !here.includes(a)));
  }, [folder, view, handsOn, show, goRef, showCards, frame, visible, say]);
}
