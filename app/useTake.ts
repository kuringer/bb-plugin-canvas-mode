// Copy and Download of a card: from the menu, from the full view and with Cmd+C.
import { type RefObject, useMemo } from "react";
import type { Artifact, Snapshot } from "../shared/model";
import { type Client, useHost } from "./host";
import { clipboardTypes, copyLabel, fileName, forClipboard, forFile, type Sources } from "./take";
import type { useFailure, useNotice } from "./useNotice";

type Options = {
  client: Client;
  threadId: string;
  root: RefObject<HTMLElement | null>;
  snapshot: RefObject<Snapshot | null>;
  saveNotes(id: string): Promise<boolean>;
  say: ReturnType<typeof useNotice>["say"];
  fail: ReturnType<typeof useFailure>["fail"];
};
/** Between 2 downloads: Safari drops those that come at once. */
const GAP_MS = 200;

export function useTake({ client, threadId, root, snapshot, saveNotes, say, fail }: Options) {
  const { mediaUrl } = useHost();
  return useMemo(() => {
    const sources = (id: string): Sources => ({
      mediaUrl,
      // In the full view the first one is the version the user looks at.
      chart: () => root.current?.querySelector<SVGSVGElement>(".p-full .p-layer:not([data-next]) .p-chart") ?? root.current?.querySelector<SVGSVGElement>(`.react-flow__node[data-id="${id}"] .p-chart`) ?? null,
    });
    /** With the words the user has just written into a note. */
    const fresh = async (a: Artifact) => {
      // An older version stays as it is.
      if (a.kind !== "note" || snapshot.current?.artifacts.find((b) => b.id === a.id)?.n !== a.n) return a;
      if (!await saveNotes(a.id)) throw new Error("the note was not saved");
      // The snapshot with the saved words comes later.
      return (await client.call("canvas", { threadId })).artifacts.find((b) => b.id === a.id) ?? a;
    };
    return {
      /** False = this card has nothing for the clipboard. */
      copy(a: Artifact | undefined): boolean {
        if (!a || !copyLabel(a)) return false;
        const content = fresh(a).then((card) => forClipboard(card, sources(a.id)));
        // Promises, not the content: Safari lets the page write only right after the click.
        const item = async () => {
          if (!navigator.clipboard?.write) throw new Error("the browser allows it only over https. Download works.");
          await navigator.clipboard.write([new ClipboardItem(Object.fromEntries(clipboardTypes(a).map((type) => [type, content.then((c) => c[type] as Blob)])))]);
        };
        // The clipboard hides why the content failed.
        Promise.all([content, item()]).then(() => say(`Copied: ${a.kind === "note" ? "the note" : a.title}`), fail("Not copied"));
        return true;
      },
      async download(cards: readonly Artifact[]) {
        // All of them now: the user may open another card before the last one is saved.
        const files = cards.map(async (a) => {
          const card = await fresh(a);
          return { name: fileName(card), from: await forFile(card, sources(a.id)) };
        });
        // Each one says below why it failed.
        void Promise.allSettled(files);
        for (const [i, a] of cards.entries()) {
          try {
            if (i) await new Promise((next) => setTimeout(next, GAP_MS));
            const { name, from } = await (files[i] as (typeof files)[number]);
            const link = document.createElement("a");
            link.href = typeof from === "string" ? from : URL.createObjectURL(from);
            link.download = name;
            link.click();
            // The browser reads it after the click.
            if (typeof from !== "string") setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
          } catch (e) {
            fail(`${a.title} was not downloaded`)(e);
          }
        }
      },
    };
  }, [client, threadId, mediaUrl, root, snapshot, saveNotes, say, fail]);
}
