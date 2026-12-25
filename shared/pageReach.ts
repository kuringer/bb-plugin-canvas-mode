// Runs in the page of the full view, before the page. A design of a fixed size with `overflow: hidden` on its body is
// made for a card of that size: in a smaller full view the rest would be cut off and nothing could scroll there.
// Only such a page gets its scrolling back. What stays as it is: a page that scrolls, a page as big as the window with
// its own scrollers, slides waiting outside the window, decorations over the edge, a surface the page itself moves.
// ponytail: a `position: fixed` stage bigger than the window stays cut, a scroll does not move it; scaling would.
// ponytail: a design whose parts are by chance exactly as big as the window, side by side, is taken for slides.
export const PAGE_REACH = `<script>(()=>{
  const style = document.createElement("style"), axes = ["x","y"], WAIT = 250;
  // hidden = the axes the page shuts, open = those of them that scroll now.
  let size = "", hidden = [], open = [], extent = "", checked = 0, timer = 0, dirty = false, force = false;
  const shut = v => v === "hidden" || v === "clip";
  const side = (axis, x, y) => axis === "x" ? x : y;
  const reach = (el, axis) => side(axis, el.scrollWidth, el.scrollHeight);
  const frame = () => ({ x: innerWidth, y: innerHeight });
  const over = axis => Math.max(reach(document.documentElement, axis), reach(document.body, axis)) > frame()[axis] + 1;
  const still = () => hidden.filter(a => !open.includes(a) && over(a));
  // What could be cut now. In an axis that scrolls only what lies over the body; the page may grow there freely.
  const extentNow = () => hidden.map(a => {
    const body = document.body;
    return open.includes(a) ? reach(body, a) > side(a, body.clientWidth, body.clientHeight) + 1 && reach(body, a) : reach(document.documentElement, a) + "," + reach(body, a);
  }).join();

  // How far the content reaches in the axes that are shut: [the size the body needs, 0 = it is big enough], none = nothing is cut.
  function cut(closed) {
    const need = {}, body = document.body, view = frame(), rtl = getComputedStyle(body).direction === "rtl";
    let left = 3000, placed = false;
    // From where the scrolling starts: in a right-to-left page from the right edge.
    const span = (el, axis) => {
      const r = el.getBoundingClientRect(), from = side(axis, r.left + scrollX, r.top + scrollY), length = side(axis, r.width, r.height);
      return { start: axis === "x" && rtl ? view.x - from - length : from, length };
    };
    // Parts as big as the window with their margins, one after another: slides.
    const slides = (el, axis) => {
      let first = Infinity, last = -Infinity;
      for (const child of el.children) {
        const c = getComputedStyle(child), s = span(child, axis);
        const [before, after] = side(axis, rtl ? ["marginRight","marginLeft"] : ["marginLeft","marginRight"], ["marginTop","marginBottom"]).map(m => parseFloat(c[m]) || 0);
        const start = s.start - before, length = s.length + before + after;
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
    hidden = axes.filter(a => shut(now[a]));
    const closed = still();
    if (!closed.length) return;
    const { need, placed } = cut(closed);
    open = axes.filter(a => a in need);
    if (!open.length) return;
    const px = name => parseFloat(b[name]) || 0;
    let css = "";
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
    write([":root:root{" + open.map(a => "overflow-" + a + ":auto!important;").join("") + "}", ":root:root>body{" + css + "}"]);
  }
  // Its rules change without a change of the DOM, and the page may set its own adoptedStyleSheets.
  function write(rules) {
    if (!style.isConnected && rules.length) document.documentElement.append(style);
    const sheet = style.sheet;
    if (!sheet) return;
    while (sheet.cssRules.length) sheet.deleteRule(0);
    for (const rule of rules) sheet.insertRule(rule);
  }
  function measure() {
    if (!document.body) return;
    size = innerWidth + "x" + innerHeight;
    checked = performance.now();
    dirty = false;
    const at = [scrollX, scrollY];
    if (open.length) write([]);
    open = [];
    free();
    // A needless scrollTo would stop a smooth scroll of the page.
    if (scrollX !== at[0] || scrollY !== at[1]) scrollTo({ left: at[0], top: at[1], behavior: "instant" });
    extent = extentNow();
  }
  addEventListener("load", () => {
    measure();
    document.fonts.ready.then(measure);
    new MutationObserver(() => { dirty = true; later(); }).observe(document, { childList: true, characterData: true, subtree: true });
  });
  addEventListener("resize", measure);
  // Asked for a part before the event of the new size came.
  addEventListener("message", () => { if (size && size !== innerWidth + "x" + innerHeight) measure(); });
  // What the page showed later, or moved in. An unchanged extent can hide another state, so the user's hand asks more.
  function later(e) {
    force ||= !!e;
    if (size && !timer) timer = setTimeout(() => {
      timer = 0;
      checked = performance.now();
      const lost = open.length && !style.isConnected;
      const more = () => !open.length || (dirty && Object.keys(cut(still()).need).length);
      if (lost || extent !== extentNow() || (force && more())) measure();
      if (force) dirty = false;
      force = false;
    }, Math.max(0, WAIT - (performance.now() - checked)));
  }
  for (const name of ["wheel","touchstart","keydown","animationend","transitionend"]) addEventListener(name, later, { capture: true, passive: true });
})();</script>`;
