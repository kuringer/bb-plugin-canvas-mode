import { expect, it } from "vitest";
import { cutAt, findCanvases, fromFound } from "../app/listSearch";
import type { Listed } from "../shared/model";

const canvas = (title: string | null, ...names: string[]): Listed => ({ canvas: "c", threadId: `thr_${title}`, title, archived: false, at: 0, cards: names.map((name, i) => ({ id: `c${i}`, name })), covers: [] });
const all = [canvas("Žilina: plán výletu", "Mapa", "Rozpočet na víkend"), canvas("Newsletter", "Úvodná strana", "Mapa odkazov"), canvas(null, "Stratená karta")];
const found = (query: string) => findCanvases(all, query).map((m) => [m.canvas.title, ...m.cards.map((c) => c.name)]);

it("finds threads and cards without accents and capitals", () => {
  expect(found("zilina")).toEqual([["Žilina: plán výletu"]]);
  expect(found("UVODNA")).toEqual([["Newsletter", "Úvodná strana"]]);
  expect(found("rozpočet")).toEqual([["Žilina: plán výletu", "Rozpočet na víkend"]]);
});

it("keeps the order of the list and shows everything for an empty query", () => {
  expect(found("mapa")).toEqual([["Žilina: plán výletu", "Mapa"], ["Newsletter", "Mapa odkazov"]]);
  expect(found("  ")).toHaveLength(3);
});

it("takes words from the thread and from its cards together, but wants all of them", () => {
  expect(found("vylet mapa")).toEqual([["Žilina: plán výletu", "Mapa"]]);
  expect(found("mapa newsletter")).toEqual([["Newsletter", "Mapa odkazov"]]);
  expect(found("vylet odkazov")).toEqual([]);
});

it("a thread bb lost is found by its cards", () => {
  expect(found("stratena")).toEqual([[null, "Stratená karta"]]);
});

it("marks the found words in the original text", () => {
  expect(cutAt("Žilina: plán výletu", "plan zil")).toEqual(["", "Žil", "ina: ", "plán", " výletu"]);
  expect(cutAt("Newsletter", "")).toEqual(["Newsletter"]);
  for (const query of ["mapa map", "map mapa"]) expect(cutAt("Mapa", query)).toEqual(["", "Mapa", ""]);
  expect(cutAt("Rozpočet", "poc rozp")).toEqual(["", "Rozpoč", "et"]);
});

it("a long name starts close to the found word", () => {
  expect(fromFound("Mission dnes: karta Hotové, test", "test")).toBe("…Hotové, test");
  expect(fromFound("Mission dnes test", "mission")).toBe("Mission dnes test");
  expect(fromFound("Veľmipredlhéslovotest a viac", "test")).toBe("…test a viac");
  expect(fromFound("A name without it and quite long", "zebra")).toBe("A name without it and quite long");
});
