// What the agent put on the canvas in each turn, so that the chat can show it at the reply of that turn.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { Turn } from "../shared/model";
import type { Store } from "./store";

type End = { seq: number; at: number };
const PAGE = 100;

export function turnsOf(bb: BbPluginApi, store: Store) {
  /** Ended turns never change, so only the newer ones are read again. */
  const known = new Map<string, End[]>();

  async function endsOf(threadId: string): Promise<End[]> {
    let ends = known.get(threadId) ?? [];
    for (;;) {
      const page = await bb.sdk.threads.events.list({ threadId, types: ["turn/completed"], afterSeq: ends.at(-1)?.seq ?? 0, order: "asc", limit: PAGE });
      ends = [...ends, ...page.map((e) => ({ seq: e.seq, at: e.createdAt }))];
      if (page.length < PAGE) break;
    }
    known.set(threadId, ends);
    return ends;
  }

  return {
    async list(threadId: string): Promise<Turn[]> {
      const written = store.written(threadId);
      if (!written.length) return [];
      const ends = await endsOf(threadId);
      const turns = new Map<number, Turn>();
      for (const { at, isNew, card } of written) {
        const found = ends.findIndex((e) => e.at >= at);
        const n = found < 0 ? ends.length : found;
        const turn = turns.get(n) ?? { after: ends[n - 1]?.seq ?? 0, until: ends[n]?.seq ?? null, cards: [] };
        turns.set(n, turn);
        // Sorted by time: a card made and changed in the same turn is new.
        if (!turn.cards.some((c) => c.id === card.id)) turn.cards.push({ ...card, isNew });
      }
      return [...turns.values()];
    },
    forget: (threadId: string) => void known.delete(threadId),
  };
}
