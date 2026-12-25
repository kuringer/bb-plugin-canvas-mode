import { type RefObject, useEffect, useLayoutEffect } from "react";

export type PlayerPlace = "card" | /** The full view lies over the card. */ "covered" | "full";
export type PlayerProps = { file: string; title: string; place: PlayerPlace; commenting: boolean };

/** Only live players, never the pictures in the chat, folders or trash. */
const players = new Set<HTMLMediaElement>();
let interrupted: HTMLMediaElement | null = null;

export function usePlayer(ref: RefObject<HTMLMediaElement | null>, place: PlayerPlace, commenting: boolean, play: () => void) {
  const full = place === "full", covered = place === "covered";
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed by file, takes over once when it appears
  useLayoutEffect(() => {
    const me = ref.current;
    if (!me) return;
    const solo = () => {
      // A late play event must not stop the next player.
      if (!me.paused) for (const other of players) if (other !== me) other.pause();
    };
    players.add(me);
    me.addEventListener("play", solo);
    const twin = full && [...players].find((v) => v !== me && v.src === me.src);
    if (twin) {
      if (twin.currentTime) me.currentTime = twin.currentTime;
      if (interrupted === twin && !commenting) play();
    }
    if (full) interrupted = null;
    return () => {
      me.removeEventListener("play", solo);
      players.delete(me);
      me.pause();
      if (interrupted === me) interrupted = null;
      if (twin && players.has(twin)) twin.currentTime = me.currentTime;
    };
  }, [ref, full]);
  // Before the full view draws its content: it asks who was interrupted.
  useLayoutEffect(() => {
    const me = ref.current;
    if (!covered && interrupted === me) interrupted = null;
    if (!covered || !me || me.paused) return;
    interrupted = me;
    me.pause();
  }, [ref, covered]);
  useEffect(() => { if (commenting) ref.current?.pause(); }, [ref, commenting]);
}
