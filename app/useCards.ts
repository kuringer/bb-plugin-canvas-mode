// What a card on the canvas can ask for: to open, to change its name, its text or its size.
import { type RefObject, useCallback, useMemo, useRef } from "react";
import type { Box } from "../shared/model";
import type { CardActions } from "./ArtifactCard";
import type { Client } from "./host";
import type { usePlaces } from "./usePlaces";

type Options = Pick<CardActions, "working" | "editing" | "setEditing" | "full" | "setFull" | "enter" | "rename"> & Pick<ReturnType<typeof usePlaces>, "gesture" | "save"> & {
  client: Client;
  threadId: string;
  /** Where the notes put their offers to save. */
  notes: RefObject<Set<() => Promise<boolean>>>;
};

export function useCards({ client, threadId, notes, working, editing, setEditing, full, setFull, enter, rename, gesture, save }: Options): CardActions {
  const resizeFrom = useRef<Box | null>(null);
  const offerSave = useCallback((note: () => Promise<boolean>) => {
    notes.current.add(note);
    return () => void notes.current.delete(note);
  }, [notes]);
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
