import { expect, it } from "vitest";
import { textOf } from "../app/findDocs";
import { type Doc, fold, samePlace, search, snippet } from "../app/findText";
import { CELL, LINE } from "../shared/pageText";

const doc = (id: string, title: string, text = "", surface: string | null = null): Doc => ({
  key: id, id, surface, kind: "text", title,
  parts: [{ in: "title", text: title, fold: fold(title) }, { in: "text", text, fold: fold(text) }],
});
const found = (text: string, query: string) => search([doc("a", "", text)], query, null).hits.map((h) => h.part.text.slice(h.start, h.end));

it("folds accents and capitals and keeps every place", () => {
  expect(fold("Žltý KÔŇ\u00a0„Ďaleko“ – ß")).toBe('zlty kon "daleko" - ß');
  for (const s of ["İstanbul", "한국어 텍스트", "😀 ahoj", "e\u0301"]) expect(fold(s)).toHaveLength(s.length);
  expect(fold("한국어")).toBe("한국어");
});

it("finds words with and without accents, in any case and inside of a word", () => {
  expect(found("Čerstvé MLIEKO a mliečna pena", "mliek")).toEqual(["MLIEK"]);
  expect(found("Čerstvé MLIEKO", "čerstve")).toEqual(["Čerstvé"]);
  expect(found("predobjednávka", "objednavk")).toEqual(["objednávk"]);
  expect(found("Cafe\u0301 pri rieke", "café")).toEqual(["Cafe\u0301"]);
  expect(found("Cafe\u0301 pri rieke", "cafe\u0301")).toEqual(["Cafe\u0301"]);
});

it("finds other endings of the word, not other words", () => {
  expect(found("záloha, zálohy, záloh, zálohou, zálohovanie", "zaloha")).toEqual(["záloha", "zálohy", "záloh", "zálohou"]);
  expect(found("kontakt, kontrola, konto, kontá", "konto")).toEqual(["konto", "kontá"]);
  expect(found("káva s kávou", "kava")).toEqual(["káva", "kávou"]);
});

it("finds numbers written with and without separators", () => {
  expect(found("1 250 €, 1,250 and 1250, 11 250", "1250")).toEqual(["1 250", "1,250", "1250", "1 250"]);
  expect(found("cena 1250", "1 250")).toEqual(["1250"]);
});

it("finds a phrase over the end of a line, else all the words in 1 paragraph", () => {
  expect(found("druhého\n poschodia", "druheho poschodia")).toEqual(["druhého\n poschodia"]);
  expect(found(`Zrno pražíme v utorok${LINE}utorok${LINE}zrno`, "utorok zrno")).toEqual(["Zrno pražíme v utorok"]);
  expect(found(`zrno${LINE}utorok`, "utorok zrno")).toEqual([]);
});

it("takes signs as they are and nothing for an empty query", () => {
  expect(found("a.b (c) a+b", "a.b")).toEqual(["a.b"]);
  expect(found("a.b (c) a+b", "(c)")).toEqual(["(c)"]);
  expect(found("text", "  ")).toEqual([]);
  expect(found(`a${LINE}b`, "a b")).toEqual([]);
});

it("puts the open surface first, then the exact name", () => {
  const docs = [doc("x", "Mlieko a káva", "", "f"), doc("a", "Cenník mlieko"), doc("b", "Mlieko"), doc("y", "Mlieko", "", "f")];
  expect(search(docs, "mlieko", null).groups.map((g) => g.doc.id)).toEqual(["b", "a", "y", "x"]);
  expect(search(docs, "mlieko", "f").groups.map((g) => g.doc.id)).toEqual(["y", "x", "b", "a"]);
});

it("says when there is more than it lists", () => {
  const r = search(Array.from({ length: 20 }, (_, i) => doc(`${i}`, "", "a ".repeat(300))), "a", null);
  expect([r.hits.length, r.more]).toEqual([2000, true]);
  expect(search([doc("a", "", "a")], "a", null).more).toBe(false);
});

it("keeps the place when the text changes", () => {
  const old = search([doc("a", "", "mlieko a mlieko")], "mlieko", null).hits[1];
  if (!old) throw new Error("no hit");
  const now = search([doc("a", "", "Oh: mlieko a mlieko")], "mlieko", null).hits;
  expect(samePlace(now, old)).toBe(now[1]);
  // A paragraph added above moves the place further than to its neighbour.
  const was = search([doc("a", "", `mlieko prvé${LINE}mlieko druhé`)], "mlieko", null).hits[1];
  const later = search([doc("a", "", `Nový začiatok${LINE}mlieko prvé${LINE}mlieko druhé`)], "mlieko", null).hits;
  expect(samePlace(later, was as NonNullable<typeof was>)).toBe(later[1]);
  expect(samePlace(search([doc("b", "", "mlieko")], "mlieko", null).hits, old)).toBeUndefined();
});

it("shows the words with what stands around them in the same paragraph", () => {
  const text = `Nadpis${LINE}Koláče pečie Hana z druhého poschodia a mlieko vozíme z farmy vzdialenej 12 kilometrov. ${"Potom ".repeat(20)}${LINE}Koniec`;
  const [hit] = search([doc("a", "", text)], "mlieko", null).hits;
  const [before, match, after] = snippet(hit as NonNullable<typeof hit>);
  expect(before).toBe("…pečie Hana z druhého poschodia a ");
  expect(match).toBe("mlieko");
  expect(after).toMatch(/^ vozíme z farmy.*Potom…$/);
  const [cell] = search([doc("a", "", `Latte${CELL}3,20 €${CELL}mlieko`)], "3,20", null).hits;
  expect(snippet(cell as NonNullable<typeof cell>)).toEqual(["Latte · ", "3,20", " € · mlieko"]);
});

it("finds scripts whose letters are made of parts", () => {
  expect(found("한국어 텍스트", "한국어")).toEqual(["한국어"]);
  expect(found("日本語のガイド", "ガイド")).toEqual(["ガイド"]);
  for (const text of ["한국어", "ガイド"].flatMap((s) => [s.normalize("NFC"), s.normalize("NFD")]))
    for (const form of ["NFC", "NFD"]) expect(found(`a ${text} b`, text.normalize(form))).toEqual([text]);
});

it("reads Markdown without its signs", () => {
  const md = "# Price *list*\n\n- a **bold** word\n- [![logo](a.png) Shop](https://a.sk)\n\n***\n| Tea | 2 |\n| --- | --: |\nsnake_case_name and _soft_";
  expect(textOf({ kind: "text", content: md }).replaceAll(LINE, " ").replaceAll(CELL, " ").split(/\s+/).filter(Boolean)).toEqual(["Price", "list", "a", "bold", "word", "logo", "Shop", "Tea", "2", "snake_case_name", "and", "soft"]);
});

it.each([["blank lines", "a\n", "\n"], ["brackets", "", "["], ["links", "", "[]("], ["cells", "", "|  "], ["stars", "", " *a"], ["dashes", "", "- "], ["lines", "", " _a b"]])("reads a long text of %s at once", (_, start, part) => {
  const began = performance.now();
  textOf({ kind: "text", content: `${start}${part.repeat(600_000 / part.length)}x` });
  expect(performance.now() - began).toBeLessThan(1000);
});
