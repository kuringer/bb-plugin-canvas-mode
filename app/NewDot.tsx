// The dot at a card the agent made or changed since the user last saw it.
import { createContext, useContext } from "react";

export type Mark = "new" | "changed";
export const WORD = { new: "New", changed: "Changed" } satisfies Record<Mark, string>;
/** The cards with a dot, null without the strip of cards. */
export const MarkContext = createContext<ReadonlyMap<string, Mark> | null>(null);

export function NewDot({ id }: { id: string }) {
  const mark = useContext(MarkContext)?.get(id);
  return mark ? <i className="p-new-dot" role="img" aria-label={WORD[mark]} title={WORD[mark]} /> : null;
}
