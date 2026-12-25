// Runs in the page of the full view, before the page. A design of a fixed size with `overflow: hidden` on its body is
// made for a card of that size: in a smaller full view the rest would be cut off and nothing could scroll there.
// Only such a page gets its scrolling back. What stays as it is: a page that scrolls, a page as big as the window with
// its own scrollers, slides waiting outside the window, decorations over the edge, a surface the page itself moves.
// ponytail: a `position: fixed` stage bigger than the window stays cut, a scroll does not move it; scaling would.
export const PAGE_REACH = `<script>(()=>{
  const sheet = new CSSStyleSheet(), axes = ["x","y"];
  let size = "", open = false, checked = 0;
  const shut = v => v === "hidden" || v === "clip";
  const side = (axis, x, y) => axis === "x" ? x : y;

  // How far the content reaches in the axes that are shut: [the size the body needs, 0 = it is big enough], none = nothing is cut.
  function cut(view, closed) {
    const need = {}, body = document.body;
    let left = 3000, placed = false;
    const bodyAt = body.getBoundingClientRect();
    (function walk(el) {
      if (left-- < 0) return;
      const c = getComputedStyle(el), r = el.getBoundingClientRect();
      if (c.display === "none" || c.visibility === "hidden" || c.position === "fixed") return;
      const moved = c.transform !== "none" || c.translate !== "none";
      const content = el.matches("img,svg,canvas,video") ? c.position !== "absolute" : el.textContent.trim();
      if (content) for (const axis of closed) {
        const start = side(axis, r.left + scrollX, r.top + scrollY), length = side(axis, r.width, r.height), end = start + length;
        const windows = Math.round(length / view[axis]);
        // As big as the window, or a row of slides of that size.
        if (windows && Math.abs(length - windows * view[axis]) <= 2) continue;
        const middle = start < -1 && Math.abs(start + end - view[axis]) <= 2;
        if (start < -1 ? !middle : moved || start >= view[axis] - 1 || end <= view[axis] + 1) continue;
        if (middle && moved) placed = true;
        const from = Math.max(0, side(axis, bodyAt.left + scrollX, bodyAt.top + scrollY));
        need[axis] = Math.max(need[axis] || 0, el === body ? 0 : middle ? length : end - from);
      }
      // What a scroller or a frame hides is its own thing.
      if (moved || (el !== body && (c.overflowX !== "visible" || c.overflowY !== "visible"))) return;
      for (const child of el.children) walk(child);
    })(body);
    return { need, placed };
  }

  function measure() {
    const root = document.documentElement, body = document.body;
    if (!body) return;
    size = innerWidth + "x" + innerHeight;
    checked = performance.now();
    const at = [scrollX, scrollY];
    if (open) sheet.replaceSync("");
    open = false;
    const r = getComputedStyle(root), b = getComputedStyle(body);
    // The window takes the overflow of the body when the root has none.
    const taken = r.overflowX === "visible" && r.overflowY === "visible";
    const now = taken ? { x: b.overflowX, y: b.overflowY } : { x: r.overflowX, y: r.overflowY };
    const view = { x: innerWidth, y: innerHeight };
    const closed = axes.filter(a => shut(now[a]) && Math.max(side(a, root.scrollWidth, root.scrollHeight), side(a, body.scrollWidth, body.scrollHeight)) > view[a] + 1);
    if (!closed.length) return;
    const { need, placed } = cut(view, closed);
    const freed = axes.filter(a => a in need);
    if (!freed.length) return;
    const px = name => parseFloat(b[name]) || 0;
    let css = freed.map(a => "overflow-" + a + ":auto!important;").join("");
    css = ":root:root{" + css + "}:root:root>body{";
    // Its own overflow would now make the body a scroller and break what sticks to the window.
    if (taken) css += axes.map(a => "overflow-" + a + ":" + (shut(now[a]) ? "clip" : "visible") + "!important;").join("");
    // A design in the middle must not reach over the start, where no scroll leads.
    for (const a of freed) if (need[a]) {
      const [s, e] = side(a, ["Left","Right"], ["Top","Bottom"]);
      const edge = px("padding" + s) + px("border" + s + "Width") + px("padding" + e) + px("border" + e + "Width");
      css += side(a, "min-width:", "min-height:") + Math.ceil(need[a] + (b.boxSizing === "border-box" ? px("padding" + e) : px("padding" + e) - edge)) + "px!important;";
    }
    if (placed && b.position === "static") css += "position:relative!important;";
    sheet.replaceSync(css + "}");
    open = true;
    scrollTo(at[0], at[1]);
  }
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  addEventListener("load", () => { measure(); document.fonts.ready.then(measure); });
  addEventListener("resize", measure);
  // Asked for a part before the event of the new size came.
  addEventListener("message", () => { if (size && size !== innerWidth + "x" + innerHeight) measure(); });
  // What the page showed later, or moved in.
  const later = () => { if (size && !open && performance.now() - checked > 250) measure(); };
  for (const name of ["wheel","touchstart","keydown","animationend","transitionend"]) addEventListener(name, later, { capture: true, passive: true });
})();</script>`;
