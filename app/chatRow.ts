// Which cards of a turn the chat shows; its own file, so that the startup bundle does not load how they are drawn.
import type { Turn } from "../shared/model";

/** One row of the chat column. */
const ROW = 4;
/** The rest is behind the last tile. */
export const inRow = (turn: Turn) => turn.cards.slice(0, turn.cards.length > ROW ? ROW - 1 : ROW);
