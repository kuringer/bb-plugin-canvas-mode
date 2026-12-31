// Runs in a preview of a page before the page: it lets the page draw itself, then stops it. A preview is a picture,
// a list of them must not cost anything while the user looks at it.
/** Time to draw, from the first frame: a browser gives no frames to a page out of view. */
const DRAW_MS = 1500;

/** A picture has no scrollbars. */
export const NO_BARS = "<style>html{overflow:hidden!important}*,::before,::after{scrollbar-width:none!important}</style>";

export const PAGE_STILL = `<script>(()=>{
  const frame = requestAnimationFrame.bind(window), timeout = setTimeout.bind(window), interval = setInterval.bind(window);
  let until = Infinity, parked = [];
  const stopped = () => performance.now() > until;
  const rest = () => {
    if (!stopped()) return;
    // The end of an entrance, any moment of an endless one.
    for (const a of document.getAnimations()) try { a.finish(); } catch { a.pause(); }
  };
  const draw = () => {
    until = performance.now() + ${DRAW_MS};
    timeout(rest, ${DRAW_MS} + 50);
    for (const run of parked.splice(0)) frame(run);
  };
  const later = own => (run, ...more) => own(typeof run !== "function" ? run : (...args) => { if (stopped()) parked.push(() => run(...args)); else run(...args); }, ...more);
  window.requestAnimationFrame = later(frame);
  window.setTimeout = later(timeout);
  window.setInterval = (run, ...more) => interval(typeof run !== "function" ? run : (...args) => { if (!stopped()) run(...args); }, ...more);
  frame(draw);
  // A canvas of another size is empty until the page draws it again.
  addEventListener("resize", () => { if (until !== Infinity) draw(); });
})();</script>`;
