/** How long a movement of the view takes: no time for a user who asked the system for less motion. */
export const motion = (ms: number) => (window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : ms);
export const afterPaint = (run: () => void) => requestAnimationFrame(() => requestAnimationFrame(run));
