// Runs in a preview of a page before the page: it lets the page draw itself, then stops it. A preview is a picture,
// a list of them must not cost anything while the user looks at it.
/** Time to draw, from the first frame: a browser gives no frames to a page out of view. */
const DRAW_MS = 1500;

/** A picture has no scrollbars. */
export const NO_BARS = "<style>html{overflow:hidden!important}*,::before,::after{scrollbar-width:none!important}</style>";

/**
 * With many frames at once Chromium sometimes starts the inner one 0 x 0 and tells it the size a moment later. A page that
 * lays itself out once would stay broken, so it starts again. Not for a live card: a question asked at load would be lost.
 */
export const HAS_SIZE = "<script>if (!innerWidth || !innerHeight) addEventListener('resize', () => location.reload(), { once: true });</script>";

export const PAGE_STILL = `<script>(()=>{
  const frame = requestAnimationFrame.bind(window), timeout = setTimeout.bind(window), interval = setInterval.bind(window), clear = clearInterval.bind(window);
  const repeated = new Map();
  let until = Infinity, parked = [];
  const stopped = () => performance.now() > until;
  const rest = () => {
    if (!stopped()) return;
    for (const id of repeated.keys()) clear(id);
    for (const a of document.getAnimations()) {
      if (a.playState !== "running") continue;
      a.pause();
      // An entrance stands just before its end, an endless one where it is. At the end the page would hear of it and go on.
      const end = a.playbackRate < 0 ? 0 : a.effect?.getComputedTiming().endTime;
      if (end < Infinity) a.currentTime = Math.abs(end - 0.01);
    }
  };
  const draw = () => {
    until = performance.now() + ${DRAW_MS};
    timeout(rest, ${DRAW_MS} + 50);
    for (const run of parked.splice(0)) frame(run);
  };
  const later = own => (run, ...more) => own(typeof run !== "function" ? run : (...args) => { if (stopped()) parked.push(() => run(...args)); else run(...args); }, ...more);
  window.requestAnimationFrame = later(frame);
  window.setTimeout = later(timeout);
  window.setInterval = (run, ...more) => {
    const id = interval(typeof run !== "function" ? run : (...args) => { if (!stopped()) run(...args); }, ...more);
    repeated.set(id, typeof run === "function" && (() => run(...more.slice(1))));
    if (stopped()) clear(id);
    return id;
  };
  // Both clear both kinds.
  for (const name of ["clearInterval", "clearTimeout"]) window[name] = id => { repeated.delete(id); clear(id); };
  frame(draw);
  // A canvas of another size is empty until the page draws it again.
  addEventListener("resize", () => {
    if (until === Infinity) return;
    const asleep = stopped();
    draw();
    if (asleep) for (const run of repeated.values()) if (run) frame(run);
  });
})();</script>`;
