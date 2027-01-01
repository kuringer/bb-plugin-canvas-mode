// Whether the page asks for a canvas to share, and when the thread got another one.
import { createContext } from "react";
import { useNeeded } from "./host";

/** What the picker tells before the user decides. */
export type Own = { cards: number; /** Others have the cards too: they stay with them. */ shared: boolean };
export type Sharing = {
  threadId: string;
  /** Opens the picker. */
  choose(own: Own): void;
  share(withId: string): Promise<void>;
  leave(): Promise<void>;
  /** The snapshot is of another canvas: nothing of this page is true any more. */
  moved(canvas: string): void;
};
export const SharingContext = createContext<Sharing | null>(null);
export const useSharing = () => useNeeded(SharingContext, "SharingContext is missing");
