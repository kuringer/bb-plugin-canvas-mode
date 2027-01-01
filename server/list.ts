// Every canvas with a card on it, also of the threads in the archive. A canvas more threads share is there once. The contents stay home: they may have megabytes.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { type Kind, type Listed, nameOf } from "../shared/model";
import { LIVE } from "./db";
import type { Store } from "./store";

type Card = { thread_id: string; id: string; kind: Kind; rev: number; title: string; content: string; /** The last change of the canvas. */ at: number };
type Known = { title: string; archived: boolean };

/** How many ids bb takes at once. */
const IDS = 200;
const COVERS = 3;
/** What tells canvases apart at a glance comes first, words and sounds last. */
const LOOKS: readonly Kind[] = ["page", "image", "video", "chart", "table", "text", "note", "audio"];
/** A page and a picture are equally good, the newer one wins. */
const rank = ({ kind }: Card) => Math.max(2, LOOKS.indexOf(kind));

export function listOf(bb: BbPluginApi, { threadsOn }: Pick<Store, "threadsOn">) {
  // Only a note is called by its words, their start is enough.
  const all = bb.storage.database().prepare(
    `SELECT thread_id, id, kind, rev, title, iif(kind = 'note', substr(ltrim(content, ' ' || char(9, 10, 11, 12, 13, 160, 8239, 65279)), 1, 200), '') AS content, changed_at AS at
     FROM artifacts a JOIN canvases USING (thread_id) WHERE kind != 'folder' AND ${LIVE} ORDER BY changed_at DESC, thread_id, updated_at DESC, a.rowid DESC`,
  );

  async function threads(ids: string[]) {
    const known = new Map<string, Known>();
    for (let i = 0; i < ids.length; i += IDS) {
      const page = await bb.sdk.threads.list({ threadIds: ids.slice(i, i + IDS), includeHidden: true, limit: IDS });
      for (const t of page) known.set(t.id, { title: (t.title ?? t.titleFallback)?.trim() || "Untitled thread", archived: t.archivedAt !== null });
    }
    return known;
  }

  return async (): Promise<Listed[]> => {
    const canvases = new Map<string, Card[]>();
    for (const card of all.all() as Card[]) {
      const cards = canvases.get(card.thread_id);
      if (cards) cards.push(card);
      else canvases.set(card.thread_id, [card]);
    }
    const shared = new Map([...canvases.keys()].map((id) => [id, threadsOn(id)]));
    const known = await threads([...shared.values()].flat());
    return [...canvases].map(([id, cards]) => {
      // The thread the work goes on in: the last one that joined and is not in the archive.
      const newest = [...(shared.get(id) ?? [])].reverse();
      const threadId = newest.find((t) => known.get(t)?.archived === false) ?? newest.find((t) => known.has(t)) ?? id;
      const also = newest.flatMap((t) => (t === threadId ? [] : (known.get(t)?.title ?? [])));
      return {
      canvas: id,
      threadId,
      ...(also.length && { also }),
      title: known.get(threadId)?.title ?? null,
      archived: known.get(threadId)?.archived ?? false,
      at: cards[0]?.at ?? 0,
      cards: cards.map((c) => ({ id: c.id, name: nameOf(c) })),
      covers: [...cards].sort((a, b) => rank(a) - rank(b)).slice(0, COVERS).map(({ id, rev }) => ({ id, rev })),
      };
    });
  };
}
