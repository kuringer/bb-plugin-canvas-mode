import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { clamp } from "../shared/model";
import { useLook } from "./host";
import { motion } from "./motion";
import { type PlayerProps, usePlayer } from "./usePlayer";
import { bars, waveform } from "./waveform";
import "./audio.css";

export function AudioStill() {
  return <svg className="p-sound-still" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 9h4l5-4v14l-5-4H3zM16 9a5 5 0 0 1 0 6M19 6a9 9 0 0 1 0 12" />
  </svg>;
}

export function audioTime(seconds: number) {
  const tenths = Math.round(seconds * 10);
  return `${Math.floor(tenths / 600)}:${String(Math.floor(tenths / 10) % 60).padStart(2, "0")}.${tenths % 10}`;
}

export function AudioPlayer({ file, title, place, commenting, width }: PlayerProps & { width: number }) {
  const { mediaUrl } = useLook();
  const url = mediaUrl(file);
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const [duration, setDuration] = useState(0);
  const [time, setTime] = useState(0);
  const [peaks, setPeaks] = useState<Float32Array | null>(null);
  const count = clamp(Math.round((width - 100) / 4), 20, 220);
  const path = useMemo(() => peaks && bars(peaks, count), [peaks, count]);
  const play = () => {
    const me = audio.current;
    if (!me) return;
    if (me.ended || me.currentTime >= me.duration) me.currentTime = 0;
    void me.play().catch(() => { if (me.error) setFailed(true); });
  };
  usePlayer(audio, place, commenting, play);
  useEffect(() => {
    let here = true;
    void waveform(url, duration).then((data) => { if (here) setPeaks(data); });
    return () => { here = false; };
  }, [url, duration]);
  useEffect(() => {
    const me = audio.current;
    if (!me || !playing || !motion(1)) return;
    // timeupdate alone can miss most of a short sound.
    let frame = 0;
    const tick = () => { setTime(me.currentTime); frame = requestAnimationFrame(tick); };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [playing]);
  const seek = (value: number) => {
    if (!audio.current) return;
    audio.current.currentTime = value;
    setTime(value);
  };
  const keep = (e: KeyboardEvent) => {
    if (e.key.startsWith("Arrow") || e.key === " " || e.key === "Enter") e.stopPropagation();
  };
  const progress = duration ? clamp(time / duration, 0, 1) : 0;
  const now = audioTime(time), total = duration ? audioTime(duration) : "-:--";
  return <>
    {/* biome-ignore lint/a11y/useMediaCaption: the user's own file, it comes without captions */}
    <audio ref={audio} src={url} preload="metadata"
      onDurationChange={(e) => setDuration(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)}
      onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
      onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onError={() => setFailed(true)} />
    <div className="p-sound" inert={commenting || place === "covered"}>
      {failed ? <span className="ds-meta" role="alert">This browser cannot play this sound.</span> : <>
        <button type="button" className="ds-btn ds-btn-primary p-sound-play nodrag nopan" aria-label={`${playing ? "Pause" : "Play"} ${title}`}
          onDoubleClick={(e) => e.stopPropagation()} onKeyDown={keep}
          onClick={(e) => { e.stopPropagation(); if (audio.current?.paused) play(); else audio.current?.pause(); }}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d={playing ? "M6 5h4v14H6zM14 5h4v14h-4z" : "M7 4v16l13-8z"} /></svg>
        </button>
        <div className="p-sound-track">
          <div className="p-wave">
            <svg aria-hidden="true" viewBox={`0 0 ${count} 100`} preserveAspectRatio="none">
              <path d={path ?? `M0 50H${count}`} strokeWidth={path ? 0.62 : 5} />
              <path d={path ?? `M0 50H${count}`} strokeWidth={path ? 0.62 : 5} style={{ clipPath: `inset(0 ${100 - progress * 100}% 0 0)` }} />
            </svg>
            <input type="range" className="nodrag nopan" aria-label={`Seek ${title}`} min={0} max={duration} value={time} step="any"
              aria-valuetext={`${now} of ${total}`} disabled={!duration}
              onChange={(e) => seek(e.currentTarget.valueAsNumber)} onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()} onKeyDown={keep} />
          </div>
          <span className="ds-meta p-sound-time"><b>{now}</b> / {total}</span>
        </div>
      </>}
    </div>
    {commenting ? <div className="p-shield" /> : null}
  </>;
}
