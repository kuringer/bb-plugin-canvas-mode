// A video on a card: its first frame with a Play button, after the start the browser's own controls (sound, jumping,
// the whole screen). One player sounds at a time and the full view goes on from the place where the card was.
import { type KeyboardEvent, useRef, useState } from "react";
import { useLook } from "./host";
import { type PlayerProps, usePlayer } from "./usePlayer";

/** Safari draws the first frame only when it is asked for a time. */
const srcOf = (url: string) => `${url}#t=0.001`;
const Play = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.2v13.6L19 12z" /></svg>;

export function VideoStill({ file }: { file: string }) {
  const { mediaUrl } = useLook();
  return <>
    <video className="p-video" src={srcOf(mediaUrl(file))} preload="metadata" muted playsInline />
    <span className="p-play"><Play /></span>
  </>;
}

export function Video({ file, title, place, commenting }: PlayerProps) {
  const { mediaUrl } = useLook();
  const [started, setStarted] = useState(false);
  const [failed, setFailed] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const play = () => {
    // The button goes away, so the keys go to the video: Space, arrows.
    video.current?.focus({ preventScroll: true });
    // Refused by the browser: the Play button stays. A broken file reports itself by onError.
    void video.current?.play().catch(() => {});
  };
  usePlayer(video, place, commenting, play);
  const live = started && !commenting;
  // Only a player with controls owns the keys, even if it stays focused after playback.
  const keep = (e: KeyboardEvent) => { if (live && (e.key.startsWith("Arrow") || e.key === " " || e.key === "Enter")) e.stopPropagation(); };
  return <>
    {/* biome-ignore lint/a11y/useMediaCaption: the user's own file, it comes without captions */}
    <video ref={video} className={`p-video${live ? " nodrag nopan" : ""}`} src={srcOf(mediaUrl(file))} aria-label={title}
      preload="metadata" playsInline controls={live} tabIndex={live ? 0 : -1} onKeyDown={keep}
      onPlay={() => setStarted(true)}
      onEnded={() => setStarted(false)} onError={() => setFailed(true)} />
    {failed ? <p className="p-video-error">This browser cannot play the video. An mp4 with H.264 plays everywhere.</p>
      : started ? null : <button type="button" className="p-play" aria-label={`Play ${title}`} onClick={play}><Play /></button>}
    {commenting ? <div className="p-shield" /> : null}
  </>;
}
