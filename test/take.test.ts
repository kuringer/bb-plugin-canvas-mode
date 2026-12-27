import { expect, it } from "vitest";
import { csv, fileName, forFile, htmlTable, tsv } from "../app/take";
import type { Artifact } from "../shared/model";

const card = (over: Partial<Artifact>) => ({ id: "a", kind: "text", title: "Plan", content: "", ...over }) as Artifact;
const table = { columns: ["Name", "Price, €"], rows: [["Káva \"silná\"", 1234.5], ["two\nlines"], ["<b>", "a\tb"]] };
const from = { mediaUrl: (f: string) => `/media/${f}`, chart: () => null };

it("writes a table every sheet reads back, short rows included", () => {
  expect(csv(table)).toBe('Name,"Price, €"\r\n"Káva ""silná""",1234.5\r\n"two\nlines",\r\n<b>,a\tb');
  expect(tsv(table)).toBe('Name\tPrice, €\n"Káva ""silná"""\t1234.5\n"two\nlines"\t\n<b>\t"a\tb"');
  expect(htmlTable(table)).toContain("<tr><td>&lt;b&gt;</td>");
});
const cell = (c: string | number) => tsv({ columns: ["x"], rows: [[c]] }).slice(2);
it.each([
  "=1+2", "=HYPERLINK(\"https://x.sk\",\"y\")", " =1+2", "＝1+2", "@SUM(1)", "+SUM(A1:A3)", "-A1", "-5+3", "-5*A1", "-5-3", "+421-905-123", "-1+cmd|' /C calc'!A0", "-5 [x.xls]A!A1", "-5%+HYPERLINK(1)", "-2 SUM(1)", "-1\n=1+2",
])("writes %j as plain text", (c) => {
  expect(cell(c).replace(/^"|"$/g, "").replaceAll('""', '"')).toBe(`'${c}`);
});
it.each([
  -5, 1234.5, "-5", "+3", "-1 234,50", "-1\u00a0234,50 €", "-€5", "-5 %", "+3.2%", "-5 kg", "-12 EUR/ks", "+3 dni", "-10 až -5 °C", "-1.5e-3", "+421 905 123 456", "+421 (0)905 123 456", "+421905123456",
  "-", "--", "+/-", "−5", "5-3", "a=b", "2026-12-27", "ja@unit618.com", "'=1", "",
])("leaves %j alone", (c) => expect(cell(c)).toBe(String(c)));
it("a formula is plain text in the file, in the header and in a table for a document too", () => {
  const t = { columns: ["=A1", "-5 %"], rows: [["=1+2", -5], ["=SUM(1,2)", "-5"]] };
  expect(csv(t)).toBe("'=A1,-5 %\r\n'=1+2,-5\r\n\"'=SUM(1,2)\",-5");
  expect(htmlTable(t)).toContain("<th>'=A1</th><th>-5 %</th>");
  expect(htmlTable(t)).toContain("<td>'=1+2</td><td>-5</td>");
});
it("names a file after the card", () => {
  expect(fileName(card({ title: "Plán: Q1/Q2 ?" }))).toBe("Plán Q1 Q2.md");
  expect(fileName(card({ title: "../..", kind: "page" }))).toBe("Card.html");
  expect(fileName(card({ kind: "note", content: "Kúpiť mlieko\na chlieb" }))).toBe("Kúpiť mlieko.txt");
  const image = JSON.stringify({ file: "0a.png", mime: "image/png", source: "/x.png" });
  expect(fileName(card({ title: "shot.PNG", kind: "image", content: image }))).toBe("shot.png");
  expect(fileName(card({ title: ".png", kind: "image", content: image }))).toBe("png.png");
});
it("keeps accents and the standard mode in a page opened from the disk", async () => {
  const bytes = async (content: string) => Buffer.from(await (await forFile(card({ kind: "page", content }), from) as Blob).arrayBuffer()).toString();
  expect(await bytes("<h1>Žltý</h1>")).toBe("\uFEFF<!doctype html>\n<h1>Žltý</h1>");
  expect(await bytes("<!-- a --><!DOCTYPE html><p>")).toBe("\uFEFF<!-- a --><!DOCTYPE html><p>");
});
it("gives the original file of a picture, a sound or a video", async () => {
  expect(await forFile(card({ kind: "video", content: JSON.stringify({ file: "0a.mp4" }) }), from)).toBe("/media/0a.mp4");
});
