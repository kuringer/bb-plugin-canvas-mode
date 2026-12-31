// Runs in the opaque inner frame, BEFORE the page. No authority: the page can replace any result or stay silent.
// The host sends only coordinates or an address previously supplied by this page, never a comment or other card data.
import { QUOTE_MAX } from "./comments";

export const PAGE_PROBE = `<style>html{overscroll-behavior-x:none;touch-action:pan-x pan-y}</style><script>(()=>{
  const host = parent.parent;
  // A live page scrolls locally. Do not forward wheel or gesture data across the sandbox.
  for (const name of ["wheel", "gesturestart", "gesturechange", "gestureend"]) {
    addEventListener(name, e => {
      if (name !== "wheel" || e.ctrlKey || e.metaKey) e.preventDefault();
    }, { capture: true, passive: false });
  }
  // Only Escape, C and the shortcut to find leave the page, and never what the user writes in it.
  addEventListener("keydown", e => {
    if (!e.isTrusted || e.repeat || e.isComposing || e.altKey || e.shiftKey) return;
    const send = key => host.postMessage("canvas-mode:key:" + key, "*");
    const mac = navigator.platform.startsWith("Mac");
    if (e.key.toLowerCase() === "f" && (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)) {
      // The browser would search the whole window with a bar of its own.
      e.preventDefault();
      return send("find");
    }
    if (e.ctrlKey || e.metaKey) return;
    // Always the way out, also from a field: a page cannot keep the user in.
    if (e.key === "Escape") return send("Escape");
    const t = e.composedPath()[0];
    if (e.key.toLowerCase() !== "c") return;
    if (document.designMode === "on" || t.isContentEditable || t.closest?.("input:not([type=range]),textarea,select,[role=textbox],[role=menu],[role=listbox]")) return;
    // After all listeners of the page: a key it used is its own.
    setTimeout(() => { if (!e.defaultPrevented) send("c"); });
  }, true);
  function path(target) {
    const parts = [];
    let el = target;
    while (el && el !== document.documentElement && parts.length < 24) {
      if (el.id) {
        const id = "#" + CSS.escape(el.id);
        if (document.querySelectorAll(id).length === 1) { parts.unshift(id); break; }
      }
      const tag = el.localName;
      let i = 1;
      for (let p = el.previousElementSibling; p; p = p.previousElementSibling) if (tag === p.localName) i++;
      parts.unshift(CSS.escape(tag) + ":nth-of-type(" + i + ")");
      el = el.parentElement;
    }
    const key = parts.join(">");
    return key && key.length <= 256 && document.querySelectorAll(key).length === 1 && document.querySelector(key) === target ? key : "";
  }
  function words(from, to) {
    const caret = p => document.caretRangeFromPoint(p.x, p.y);
    let a = caret(from), b = caret(to);
    if (!a || !b) return;
    if (a.compareBoundaryPoints(Range.START_TO_START,b) > 0) [a,b] = [b,a];
    a.setEnd(b.startContainer,b.startOffset);
    if (!a.collapsed && said(a).trim()) return a;
  }
  function* texts(el) {
    const w = document.createTreeWalker(el,NodeFilter.SHOW_TEXT);
    while (w.nextNode()) if (!w.currentNode.parentElement.closest("script,style")) yield w.currentNode;
  }
  // Like Range.toString, without source code: offsets, search and quote must count the same words.
  function said(r) {
    const top = r.commonAncestorContainer;
    let s = "";
    for (const t of texts(top.nodeType === 1 ? top : top.parentElement)) {
      if (r.intersectsNode(t)) s += t.data.slice(t === r.startContainer ? r.startOffset : 0, t === r.endContainer ? r.endOffset : t.length);
    }
    return s;
  }
  function locate(nodes, start, length) {
    const r = document.createRange();
    let at = 0;
    for (const t of nodes) {
      const end = at + t.length;
      if (at <= start && end > start) r.setStart(t,start-at);
      if (end >= start + length) { r.setEnd(t,start+length-at); return r; }
      at = end;
    }
  }
  addEventListener("message", e => {
    const q = e.data;
    if (e.source !== host || !q || q.type !== "canvas-mode:probe") return;
    try {
      const missing = () => host.postMessage("canvas-mode:part:" + JSON.stringify({id:q.id,missing:true}),"*");
      const found = q.key && document.querySelectorAll(q.key);
      let el = !q.key ? document.elementFromPoint(q.x,q.y) : found.length === 1 ? found[0] : null;
      const matches = el && (!q.tag || q.tag === el.localName);
      let r = q.from ? words(q.from,q) : null;
      // After a revision, even a quote still at its old address may belong to a different part.
      if (q.changed && !q.quote.trim()) return missing();
      if (q.start !== undefined) {
        if (!q.changed && matches) r = locate(texts(el),q.start,q.quote.length);
        if (!r || said(r) !== q.quote) {
          const nodes = [...texts(document.body)];
          const text = nodes.map(t => t.data).join(""), i = text.indexOf(q.quote);
          if (i < 0 || text.lastIndexOf(q.quote) !== i) return missing();
          r = locate(nodes,i,q.quote.length);
          if (!r || said(r) !== q.quote) return missing();
          el = r.commonAncestorContainer;
          if (el.nodeType !== 1) el = el.parentElement;
        }
      } else if (q.key && (q.changed || !matches || el.textContent.slice(0,${QUOTE_MAX}) !== q.quote)) {
        el = null;
        if (!q.tag || !q.quote) return missing();
        for (const candidate of document.getElementsByTagName(q.tag)) {
          if (candidate.textContent.slice(0,${QUOTE_MAX}) !== q.quote) continue;
          if (el) return missing();
          el = candidate;
        }
      }
      if (!el || el === document.documentElement) return missing();
      let start;
      if (r) {
        const node = r.commonAncestorContainer;
        if (!q.key) el = node.nodeType === 1 ? node : node.parentElement;
        const before = document.createRange();
        before.selectNodeContents(el);
        before.setEnd(r.startContainer,r.startOffset);
        start = said(before).length;
      } else if (!q.key) {
        el = el.closest("button,a,h1,h2,h3,h4,h5,h6,footer,[role=button]") || el;
      }
      const key = path(el);
      if (!key) return missing();
      const label = ({h1:"Title",h2:"Heading",h3:"Heading",h4:"Heading",h5:"Heading",h6:"Heading",button:"Button",p:"Paragraph",footer:"Footer",a:"Link",img:"Image",li:"Item"})[el.localName]
        || (el.matches(".cta,[role=button]") ? "Button" : el.matches(".foot") ? "Footer" : el.localName);
      const quote = (r ? said(r) : el.textContent || "").slice(0,${QUOTE_MAX});
      const rects = Array.from(r ? r.getClientRects() : [el.getBoundingClientRect()]).filter(b=>b.width && b.height).slice(0,32)
        .map(b=>({x:b.left,y:b.top,w:b.width,h:b.height}));
      host.postMessage("canvas-mode:part:" + JSON.stringify({id:q.id,key,tag:el.localName,label,quote,start,rects}),"*");
    } catch {}
  });
})();</script>`;
