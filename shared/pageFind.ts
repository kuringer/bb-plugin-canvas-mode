// Finding words inside an untrusted page: runs in its frame, before the page. It answers only the canvas, with the text of
// the page itself and with boxes. Back it gets only words the page has sent. The page can lie about both:
// then a hit is missing or the ring is elsewhere on its own card. A page that sends a dictionary learns what the user looks for.
import { pageText } from "./pageText";

/** Colors of the words found, the same as on the other cards (find.css). */
const STYLE = "::highlight(canvas-mode-hit){background-color:#ffe45c;color:#1c1c1a}::highlight(canvas-mode-now){background-color:#ffc21a;color:#1c1c1a}";
export const PAGE_TEXT_MAX = 1_000_000;

export const PAGE_FIND = `<style>${STYLE}</style><script>(()=>{
  const host = parent.parent, tools = (${pageText})(document), moved = new Map();
  let last = null, watch = null;
  // The number of the reading. A page drawn again must not repeat the numbers it had before.
  let n = Date.now();
  const read = () => {
    // Another tab of the page may have come into view without a change of the text: that is a change of an attribute.
    watch ||= new MutationObserver(() => { last = null; });
    watch.observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
    if (!last) { last = tools.read(document.body); n++; }
    return last;
  };
  const paint = (name, ranges) => ranges.length ? CSS.highlights.set("canvas-mode-" + name, new Highlight(...ranges)) : CSS.highlights.delete("canvas-mode-" + name);
  const back = () => { for (const put of moved.values()) put(); moved.clear(); };
  addEventListener("message", e => {
    const q = e.data;
    if (e.source !== host || !q || q.type !== "canvas-mode:find") return;
    const answer = a => host.postMessage("canvas-mode:find:" + JSON.stringify({ id: q.id, ...a }), "*");
    try {
      if (q.op === "read") { const { text } = read(); return answer(q.n === n ? { n } : { n, text: text.slice(0, ${PAGE_TEXT_MAX}) }); }
      if (q.op === "back") back();
      if (q.op === "forget") moved.clear();
      if (q.op !== "show") { paint("hit", []); paint("now", []); return answer({}); }
      const from = read();
      const place = ([start, words]) => { const at = tools.near(from.text, words, start); return at < 0 ? null : [at, at + words.length]; };
      const now = q.now && place(q.now), range = now && tools.rangeOf(from, now[0], now[1]);
      paint("hit", q.hits.map(place).filter(Boolean).map(p => tools.ends(from, p[0], p[1])).filter(Boolean).map(r => new StaticRange(r)));
      paint("now", range ? [range] : []);
      if (!q.now) return answer({});
      if (!range) return answer({ boxes: [], size: 0 });
      tools.reveal(range, document.documentElement, moved);
      answer({ boxes: tools.boxes(range, document.documentElement), size: tools.sizeOf(range), moved: moved.size > 0 });
    } catch { answer({ boxes: [], size: 0 }); }
  });
})();</script>`;
