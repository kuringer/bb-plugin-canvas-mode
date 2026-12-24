import { expect, it } from "vitest";
import { READ_MAX } from "../server/words";
import { type CanvasHost, host } from "./fixture";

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
    expect(text.length).toBeLessThan(READ_MAX + 1000);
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
  expect(text.length).toBeLessThan(READ_MAX + 1000);
  expect(text).toContain(`Read on with ids ["${ids[1]}"] and offset 10000.`);
  expect((await h.tool("canvas_mode_read", { ids, offset: 5 })).error).toBe(true);
});
