// A video on a card: its first frame with a Play button, after the start the browser's own controls (sound, jumping,
// the whole screen). One player sounds at a time and the full view goes on from the place where the card was.
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLook } from "./host";

/** Safari draws the first frame only when it is asked for a time. */
const srcOf = (url: string) => `${url}#t=0.001`;
/** Players on the canvas and in the full view, not the small pictures. */
const players = new Set<HTMLVideoElement>();
/** What the card played when the full view covered it. */
let interrupted: string | null = null;

const Play = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.2v13.6L19 12z" /></svg>;

export function VideoStill({ file }: { file: string }) {
  const { mediaUrl } = useLook();
  return <>
    <video className="p-video" src={srcOf(mediaUrl(file))} preload="metadata" muted playsInline />
    <span className="p-play"><Play /></span>
  </>;
}

export type VideoPlace = "card" | /** The full view lies over the card. */ "covered" | "full";
type Props = { file: string; title: string; place: VideoPlace; /** The pointer picks a place for a comment. */ commenting: boolean };
export function Video({ file, title, place, commenting }: Props) {
  const { mediaUrl } = useLook();
  const full = place === "full", covered = place === "covered";
  const [started, setStarted] = useState(false);
  const [failed, setFailed] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const play = () => {
    // The button goes away, so the keys go to the video: Space, arrows.
    video.current?.focus({ preventScroll: true });
    // Refused by the browser: the Play button stays. A broken file reports itself by onError.
    void video.current?.play().catch(() => {});
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: takes over once, when it appears
  useLayoutEffect(() => {
    const me = video.current;
    if (!me) return;
    if (full) {
      const twin = [...players].find((v) => v.src === me.src);
      if (twin?.currentTime) me.currentTime = twin.currentTime;
      if (interrupted === me.src) play();
      interrupted = null;
    }
    players.add(me);
    return () => {
      players.delete(me);
      const twin = full && [...players].find((v) => v.src === me.src);
      if (twin) twin.currentTime = me.currentTime;
    };
  }, []);
  // Before the full view draws its content: it asks who was interrupted.
  useLayoutEffect(() => {
    const me = video.current;
    // The full view is gone: what it took over from has nobody to go on in.
    if (!covered) interrupted = null;
    if (!covered || !me || me.paused) return;
    interrupted = me.src;
    me.pause();
  }, [covered]);
  // A comment is about the picture on screen.
  useEffect(() => { if (commenting) video.current?.pause(); }, [commenting]);
  // Its keys are not for the canvas, which moves cards by the arrows and pans with Space.
  const keep = (e: KeyboardEvent) => { if (!commenting && (e.key.startsWith("Arrow") || e.key === " " || e.key === "Enter")) e.stopPropagation(); };
  const live = started && !commenting;
  return <>
    {/* biome-ignore lint/a11y/useMediaCaption: the user's own file, it comes without captions */}
    <video ref={video} className={`p-video${live ? " nodrag nopan" : ""}`} src={srcOf(mediaUrl(file))} aria-label={title}
      preload="metadata" playsInline controls={live} tabIndex={live ? 0 : -1} onKeyDown={keep}
      onPlay={(e) => {
        setStarted(true);
        for (const other of players) if (other !== e.currentTarget) other.pause();
      }}
      onEnded={() => setStarted(false)} onError={() => setFailed(true)} />
    {failed ? <p className="p-video-error">This browser cannot play the video. An mp4 with H.264 plays everywhere.</p>
      : started ? null : <button type="button" className="p-play" aria-label={`Play ${title}`} onClick={play}><Play /></button>}
    {commenting ? <div className="p-shield" /> : null}
  </>;
}
