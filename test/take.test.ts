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
