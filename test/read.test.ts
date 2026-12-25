import { expect, it } from "vitest";
import { READ_MAX } from "../server/words";
import { type CanvasHost, card, host } from "./fixture";

const read = async (h: CanvasHost, input: Record<string, unknown>) => (await h.tool("canvas_mode_read", input)).text;

it("leaves long data: URIs out of the read, but keeps them on the card", async () => {
  const h = await host();
  const data = `data:video/mp4;base64,${"AAAAIGZ0+/".repeat(50_000)}==`;
  const html = `<h1>Film</h1><video src="${data}"></video><img src="data:image/gif;base64,R0lGOD"><p>End</p>`;
  await h.tool("canvas_mode_create", { name: "Film", html });
  const { id } = await h.only();
  const text = await read(h, { ids: [id] });
  expect(text.length).toBeLessThan(1000);
  expect(text).toContain('<video src="data:video/mp4;base64,[500002 characters of saved data, not shown]"></video><img src="data:image/gif;base64,R0lGOD"><p>End</p>');
  // Edits around it work on the whole content.
  expect(await h.tool("canvas_mode_update", { id, rev: 1, edits: [{ oldText: "<h1>Film</h1>", newText: "<h1>Movie</h1>" }] })).toMatchObject({ error: false });
  expect((await h.only()).content).toBe(html.replace("Film", "Movie"));
  // Sending back what was read would lose the video.
  const back = await h.tool("canvas_mode_update", { id, rev: 2, html: '<video src="data:video/mp4;base64,[500002 characters of saved data, not shown]"></video>' });
  expect(back).toMatchObject({ error: true });
  expect(back.text).toContain("would lose the data");
  expect((await h.only()).content).toContain(data);
});

it("gives a long content in parts that add up to the whole", async () => {
  const h = await host();
  const long = Array.from({ length: 30_000 }, (_, i) => `line ${i}`).join("\n");
  await h.tool("canvas_mode_create", { name: "Long", text: long });
  const { id } = await h.only();
  let whole = "";
  for (let offset: number | undefined = 0; offset !== undefined; ) {
    const text = await read(h, { ids: [id], offset });
    expect(text.length).toBeLessThanOrEqual(READ_MAX);
    whole += /<(content-\w+)>\n([\s\S]*)\n<\/\1>/.exec(text.slice(text.indexOf("\n\n")))?.[2] ?? "";
    const next: string | undefined = /offset (\d+)\.$/.exec(text)?.[1];
    offset = next ? Number(next) : undefined;
  }
  expect(whole).toBe(long);
});

it("shares the limit between the cards of one call", async () => {
  const h = await host();
  for (const name of ["A", "B"]) await h.tool("canvas_mode_create", { name, text: "word ".repeat(14_000) });
  const ids = (await h.canvas()).artifacts.map((a) => a.id);
  const text = await read(h, { ids });
  expect(text.length).toBeLessThanOrEqual(READ_MAX);
  expect(text).toMatch(new RegExp(`Read on with ids \\["${ids[1]}"\\] and offset \\d+\\.`));
  expect((await h.tool("canvas_mode_read", { ids, offset: 5 })).error).toBe(true);
});

it("the list keeps the limit too and goes on where it ended", async () => {
  const h = await host();
  for (let i = 0; i < 20; i++) await h.tool("canvas_mode_create", { name: `n${i}`, note: `start ${i} ${"word ".repeat(1990)}` });
  const ids = (await h.canvas()).artifacts.map((a) => a.id);
  await h.tool("canvas_mode_link", { items: [{ from: ids[0], to: ids[1], label: "last" }] });
  const parts: string[] = [];
  for (let offset: number | undefined = 0; offset !== undefined; ) {
    const text = await read(h, { offset });
    expect(text.length).toBeLessThanOrEqual(READ_MAX);
    parts.push(text);
    const next: string | undefined = /with offset (\d+)\.$/.exec(text)?.[1];
    offset = next ? Number(next) : undefined;
  }
  expect(parts).toHaveLength(3);
  for (const [i, id] of ids.entries()) for (const once of [`${id} | note`, `> start ${i} `]) expect(parts.filter((p) => p.includes(once))).toHaveLength(1);
  expect(parts[2]).toContain('| "last"');
  const offset = Number(/with offset (\d+)/.exec(parts[0] ?? "")?.[1]);
  await h.rpc("remove", { ids: ids.slice(1) });
  expect(await read(h, { offset })).toContain("offset 0");
});

it("many arrows of a card do not take the place of its content", async () => {
  const h = await host();
  await h.tool("canvas_mode_create", { name: "Hub", text: "word ".repeat(30_000) });
  const hub = (await h.only()).id;
  const links = [];
  for (let i = 0; i < 120; i++) links.push({ from: hub, to: await card(h, `n${i}`, { note: "x" }), label: "l".repeat(120) });
  await h.rpc("link", { links });
  const text = await read(h, { ids: [hub] });
  expect(text.length).toBeLessThanOrEqual(READ_MAX);
  expect(text.length).toBeGreaterThan(READ_MAX - 2000);
  expect(text).toContain("and 20 more");
});

it("never cuts an emoji or the mark of left out data in half", async () => {
  const h = await host();
  await h.tool("canvas_mode_create", { name: "Emoji", text: "x" });
  const { id } = await h.only();
  const first = async (content: string, rev: number) => {
    expect(await h.tool("canvas_mode_update", { id, rev, text: content })).toMatchObject({ error: false });
    return /<(content-\w+)>\n([\s\S]*)\n<\/\1>/.exec((await read(h, { ids: [id] })).split("\n\n").slice(1).join("\n\n"))?.[2] ?? "";
  };
  const size = (await first("x".repeat(100_000), 1)).length;
  const emoji = await first(`${"x".repeat(size - 1)}😀 end`.padEnd(100_000, "."), 2);
  expect(emoji).toHaveLength(size - 1);
  expect(emoji).toMatch(/x$/);
  const start = "data:image/png;base64,";
  for (const [i, inside] of [1, 6, 30, 41].entries()) {
    const part = await first(`${"x".repeat(size - inside - start.length)}${start}${"A".repeat(4000)}"> ${"y".repeat(30_000)}`, 3 + i);
    expect(part.endsWith("[4000 characters of saved data, not shown]")).toBe(true);
    // Sent back as the whole content it would lose the data.
    expect(await h.tool("canvas_mode_update", { id, rev: 4 + i, text: part })).toMatchObject({ error: true });
  }
});

it("names and words full of characters that JSON writes long do not fill the limit", async () => {
  const h = await host();
  for (const odd of ["\u0001", '"']) {
    const ids: string[] = [];
    for (let i = 0; i < 20; i++) ids.push(await card(h, odd.repeat(120), { text: "real text" }));
    await h.rpc("link", { links: ids.flatMap((from, i) => [1, 2, 3, 4, 5].map((n) => ({ from, to: ids[(i + n) % 20], label: odd.repeat(120) }))) });
    const { text } = await h.tool("canvas_mode_read", { ids });
    expect(text.length).toBeLessThanOrEqual(80_000);
    expect(text.match(/real text/g)).toHaveLength(20);
  }
});

it("the chat gets only requested cards, including trashed but not purged cards", async () => {
  const h = await host();
  const id = await card(h, "One", { text: "one" });
  await card(h, "Two");
  expect(await h.rpc("cards", { cards: [{ id, rev: 1 }, { id: "gone", rev: 1 }] })).toMatchObject([{ id, content: "one" }]);
  await h.rpc("remove", { ids: [id] });
  expect(await h.rpc("cards", { cards: [{ id, rev: 1 }] })).toMatchObject([{ id, content: "one" }]);
  await h.rpc("purge", { ids: [id] });
  expect(await h.rpc("cards", { cards: [{ id, rev: 1 }] })).toEqual([]);
});
