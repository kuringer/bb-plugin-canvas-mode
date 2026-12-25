// Runs in the page of the full view, before the page. A design of a fixed size with `overflow: hidden` on its body is
// made for a card of that size: in a smaller full view the rest would be cut off and nothing could scroll there.
// Only such a page gets its scrolling back. What stays as it is: a page that scrolls, a page as big as the window with
// its own scrollers, slides waiting outside the window, decorations over the edge, a surface the page itself moves.
// ponytail: a `position: fixed` stage bigger than the window stays cut, a scroll does not move it; scaling would.
// ponytail: a design whose parts are by chance exactly as big as the window, side by side, is taken for slides.
export const PAGE_REACH = `<script>(()=>{
  const sheet = new CSSStyleSheet(), axes = ["x","y"], WAIT = 250;
  let size = "", open = [], extent = "", checked = 0, timer = 0;
  const shut = v => v === "hidden" || v === "clip";
  const side = (axis, x, y) => axis === "x" ? x : y;
  const extentNow = () => [document.documentElement, document.body].map(e => e.scrollWidth + "x" + e.scrollHeight).join();

  // How far the content reaches in the axes that are shut: [the size the body needs, 0 = it is big enough], none = nothing is cut.
  function cut(view, closed, rtl) {
    const need = {}, body = document.body;
    let left = 3000, placed = false;
    // From where the scrolling starts: in a right-to-left page from the right edge.
    const span = (el, axis) => {
      const r = el.getBoundingClientRect(), from = side(axis, r.left + scrollX, r.top + scrollY), length = side(axis, r.width, r.height);
      return { start: axis === "x" && rtl ? view.x - from - length : from, length };
    };
    // Parts as big as the window, one after another: slides.
    const slides = (el, axis) => {
      let first = Infinity, last = -Infinity;
      for (const child of el.children) {
        const { start, length } = span(child, axis);
        if (Math.abs(length - view[axis]) <= 2) { first = Math.min(first, start); last = Math.max(last, start); }
        else if (length > view[axis] && slides(child, axis)) return true;
      }
      return last - first >= view[axis] - 2;
    };
    (function walk(el) {
      if (left-- < 0) return;
      const c = getComputedStyle(el), media = "img,svg,canvas,video", flows = el === body || c.position !== "absolute";
      if (c.display === "none" || c.visibility === "hidden" || c.position === "fixed") return;
      const moved = c.transform !== "none" || c.translate !== "none";
      if (el.matches(media) ? flows : el.textContent.trim() || (flows && el.querySelector(media))) for (const axis of closed) {
        const { start, length } = span(el, axis), end = start + length;
        if (Math.abs(length - view[axis]) <= 2) continue;
        const middle = start < -1 && Math.abs(start + end - view[axis]) <= 2;
        if (start < -1 ? !middle : moved || start >= view[axis] - 1 || end <= view[axis] + 1) continue;
        if (slides(el, axis)) continue;
        if (middle && moved) placed = true;
        need[axis] = Math.max(need[axis] || 0, el === body ? 0 : middle ? length : end - Math.max(0, span(body, axis).start));
      }
      // What a scroller or a frame hides is its own thing.
      if (moved || (el !== body && (c.overflowX !== "visible" || c.overflowY !== "visible"))) return;
      for (const child of el.children) walk(child);
    })(body);
    return { need, placed };
  }

  function free() {
    const root = document.documentElement, body = document.body;
    const r = getComputedStyle(root), b = getComputedStyle(body), rtl = b.direction === "rtl";
    // The window takes the overflow of the body when the root has none.
    const taken = r.overflowX === "visible" && r.overflowY === "visible";
    const now = taken ? { x: b.overflowX, y: b.overflowY } : { x: r.overflowX, y: r.overflowY };
    const view = { x: innerWidth, y: innerHeight };
    const closed = axes.filter(a => shut(now[a]) && Math.max(side(a, root.scrollWidth, root.scrollHeight), side(a, body.scrollWidth, body.scrollHeight)) > view[a] + 1);
    if (!closed.length) return;
    const { need, placed } = cut(view, closed, rtl);
    open = axes.filter(a => a in need);
    if (!open.length) return;
    const px = name => parseFloat(b[name]) || 0;
    let css = open.map(a => "overflow-" + a + ":auto!important;").join("");
    css = ":root:root{" + css + "}:root:root>body{";
    // Its own overflow would now make the body a scroller and break what sticks to the window.
    if (taken) css += axes.map(a => "overflow-" + a + ":" + (shut(now[a]) ? "clip" : "visible") + "!important;").join("");
    // A design in the middle must not reach over the start, where no scroll leads.
    for (const a of open) if (need[a]) {
      const [s, e] = side(a, rtl ? ["Right","Left"] : ["Left","Right"], ["Top","Bottom"]);
      const edge = px("padding" + s) + px("border" + s + "Width") + px("padding" + e) + px("border" + e + "Width");
      const whole = need[a] + px("padding" + e), box = body.getBoundingClientRect();
      if (whole > side(a, box.width, box.height)) css += side(a, "min-width:", "min-height:") + Math.ceil(b.boxSizing === "border-box" ? whole : whole - edge) + "px!important;";
    }
    if (placed && b.position === "static") css += "position:relative!important;";
    sheet.replaceSync(css + "}");
  }
  function measure() {
    if (!document.body) return;
    size = innerWidth + "x" + innerHeight;
    checked = performance.now();
    const at = [scrollX, scrollY];
    // The page may have set its own list of sheets.
    if (!document.adoptedStyleSheets.includes(sheet)) document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    if (open.length) sheet.replaceSync("");
    open = [];
    free();
    if (open.length) scrollTo({ left: at[0], top: at[1], behavior: "instant" });
    extent = extentNow();
  }
  addEventListener("load", () => {
    measure();
    document.fonts.ready.then(measure);
    new MutationObserver(() => later()).observe(document, { childList: true, characterData: true, subtree: true });
  });
  addEventListener("resize", measure);
  // Asked for a part before the event of the new size came.
  addEventListener("message", () => { if (size && size !== innerWidth + "x" + innerHeight) measure(); });
  // What the page showed later, or moved in. The same extent can hide another state only while nothing is open.
  let force = false;
  function later(e) {
    force ||= !!e;
    if (size && !timer) timer = setTimeout(() => {
      timer = 0;
      const lost = open.length && !document.adoptedStyleSheets.includes(sheet);
      if (lost || (force && !open.length) || extent !== extentNow()) measure();
      force = false;
    }, Math.max(0, WAIT - (performance.now() - checked)));
  }
  for (const name of ["wheel","touchstart","keydown","animationend","transitionend"]) addEventListener(name, later, { capture: true, passive: true });
})();</script>`;
