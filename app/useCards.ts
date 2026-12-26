// What a card on the canvas can ask for: to open, to change its name, its text or its size.
import { useMemo, useRef } from "react";
import type { Box } from "../shared/model";
import type { CardActions } from "./ArtifactCard";
import type { Client } from "./host";
import type { usePlaces } from "./usePlaces";

type Options = Pick<CardActions, "working" | "editing" | "setEditing" | "full" | "setFull" | "enter" | "rename" | "offerSave"> & Pick<ReturnType<typeof usePlaces>, "gesture" | "save"> & {
  client: Client;
  threadId: string;
};

/** A message waits for every editor. A version change waits only for editors of that note. */
export function useNoteSaves() {
  return useMemo(() => {
    const notes = new Map<() => Promise<boolean>, string>();
    const offerSave: CardActions["offerSave"] = (id, save) => {
      notes.set(save, id);
      return () => void notes.delete(save);
    };
    const saveNotes = async (id?: string) => {
      const saves = [...notes].filter(([, note]) => !id || note === id);
      return (await Promise.all(saves.map(([save]) => save()))).every(Boolean);
    };
    return { offerSave, saveNotes };
  }, []);
}

export function useCards({ client, threadId, offerSave, working, editing, setEditing, full, setFull, enter, rename, gesture, save }: Options): CardActions {
  const resizeFrom = useRef<Box | null>(null);
  return useMemo(() => ({
    working,
    many: false,
    editing,
    setEditing,
    full,
    setFull,
    enter,
    rename,
    offerSave,
    saveNote: (id, baseRev, text) => client.call("saveNote", { threadId, id, baseRev, text }),
    readNote: async (id) => (await client.call("canvas", { threadId })).artifacts?.find((a) => a.id === id),
    onResizeStart: (id, from) => {
      resizeFrom.current = from;
      gesture([id]);
    },
    onResizeEnd: (id, to) => {
      const from = resizeFrom.current;
      const changed = (["x", "y", "w", "h"] as const).filter((k) => to[k] !== from?.[k]);
      save([{ id, ...Object.fromEntries(changed.map((k) => [k, to[k]])) }]);
    },
  }), [client, threadId, working, editing, setEditing, full, setFull, enter, rename, offerSave, gesture, save]);
}
