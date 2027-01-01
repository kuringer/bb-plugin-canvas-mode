// Whether the page asks for a canvas to share, and when the thread got another one.
import { createContext } from "react";
import type { Shareable } from "../shared/model";
import { useNeeded } from "./host";

/** What the picker tells before the user decides. */
export type Own = { cards: number; /** Others have the cards too: they stay with them. */ shared: boolean };
export type Sharing = {
  threadId: string;
  /** Opens the picker. */
  choose(own: Own): void;
  /** `moves` = the user knows that the cards of this canvas go along. */
  share(to: Shareable, moves: boolean): Promise<void>;
  leave(): Promise<void>;
  /** The snapshot is of another canvas: nothing of this page is true any more. */
  moved(canvas: string): void;
  /** The id of the canvas the page shows: the server refuses to share or leave another one. */
  shown: { current: string | undefined };
};
export const SharingContext = createContext<Sharing | null>(null);
export const useSharing = () => useNeeded(SharingContext, "SharingContext is missing");
