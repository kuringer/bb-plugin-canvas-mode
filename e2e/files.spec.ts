// Pictures, sounds and videos of the user: dropped, pasted, chosen from the menu.
import { expect, type Page, test } from "@playwright/test";
import type { Snapshot } from "../shared/model";
import { type Agent, box, card, placeOf, start, text } from "./actions";

type Made = { name: string; type?: string; w?: number; h?: number; bytes?: number };
/** Fires what the browser fires for files: `drop` on the element under the point, `paste` on the one with the focus. */
const bring = (page: Page, how: "dragover" | "drop" | "paste", files: Made[], at = { x: 0, y: 0 }) => page.evaluate(async ({ how, files, at }) => {
  const data = new DataTransfer();
  for (const { name, type = "image/png", w = 0, h = 0, bytes = 4 } of files) {
    let body: BlobPart = new Uint8Array(bytes);
    if (w) {
      const canvas = Object.assign(document.createElement("canvas"), { width: w, height: h });
      canvas.getContext("2d")?.fillRect(0, 0, w / 2, h);
      body = await new Promise<Blob>((done) => { canvas.toBlob((b) => done(b as Blob), type); });
    }
    data.items.add(new File([body], name, { type }));
  }
  const common = { bubbles: true, cancelable: true };
  const el = how === "paste" ? document.activeElement : document.elementFromPoint(at.x, at.y);
  const event = how === "paste" ? new ClipboardEvent("paste", { ...common, clipboardData: data }) : new DragEvent(how, { ...common, clientX: at.x, clientY: at.y, dataTransfer: data });
  el?.dispatchEvent(event);
  return event.defaultPrevented;
}, { how, files, at });
const picture = (name = "shot.png"): Made => ({ name, w: 300, h: 200 });
const cardsOf = async (agent: Agent) => (await agent.post<Snapshot>("rpc/canvas")).artifacts;
/** Uploads wait for the call of what it returns. */
async function hold(page: Page) {
  let release = () => {};
  const wait = new Promise<void>((done) => { release = done; });
  await page.route("**/api/upload?*", async (route) => { await wait; await route.continue().catch(() => {}); });
  return () => release();
}
const note = (page: Page) => page.locator(".p-notice");

test("a dropped picture becomes a marked card under the pointer, the agent hears about it once", async ({ page }) => {
  const agent = await start(page);
  const at = { x: 500, y: 260 };
  expect(await bring(page, "dragover", [picture()], at)).toBe(true);
  await expect(page.getByText("Drop it here")).toBeVisible();
  expect(await bring(page, "drop", [picture()], at)).toBe(true);
  await expect(page.getByText("Drop it here")).toHaveCount(0);
  const made = card(page, "shot.png");
  await expect(made.locator("img")).toBeVisible();
  const r = await box(made);
  expect(Math.abs(r.x + r.width / 2 - at.x)).toBeLessThan(3);
  expect(Math.abs(r.y + r.height / 2 - at.y)).toBeLessThan(3);
  await expect(page.locator(".react-flow__node.selected")).toHaveCount(1);
  await expect(note(page)).toContainText("shot.png is on the canvas.");
  expect(await cardsOf(agent)).toMatchObject([{ kind: "image", w: 300, h: 236, createdBy: "user" }]);
  expect((await agent.say("What do you see?")).context).toContain("Files the user put on the canvas");
  await agent.idle();
  expect((await agent.say("And now?")).context).not.toContain("Files the user put on the canvas");
});

test("more files stand side by side, what cannot be shown is named, one undo takes all of them", async ({ page }) => {
  const agent = await start(page);
  await bring(page, "drop", [picture("a.png"), { name: "plan.pdf", type: "application/pdf" }, picture("b.png"), { name: "broken.png" }], { x: 300, y: 200 });
  await expect(page.locator("article")).toHaveCount(2);
  await expect(note(page)).toContainText("2 files are on the canvas. plan.pdf cannot be shown");
  await expect(note(page)).toContainText("broken.png is damaged");
  await expect(page.locator(".react-flow__node.selected")).toHaveCount(2);
  const [a, b] = await cardsOf(agent);
  expect(b?.x).toBe((a?.x ?? 0) + (a?.w ?? 0) + 20);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator("article")).toHaveCount(0);
});

test("only a file that cannot be shown: a sentence and no button", async ({ page }) => {
  await start(page);
  await bring(page, "drop", [{ name: "plan.pdf", type: "application/pdf" }], { x: 300, y: 200 });
  await expect(note(page)).toContainText("plan.pdf cannot be shown");
  await expect(note(page).getByRole("button")).toHaveCount(0);
  await expect(page.locator("article")).toHaveCount(0);
});

test("a paste on the canvas makes a card, a second one does not cover it, a paste into the message stays there", async ({ page }) => {
  await start(page);
  await page.mouse.click(300, 200);
  expect(await bring(page, "paste", [picture("image.png")])).toBe(true);
  await expect(page.locator("article")).toHaveCount(1);
  await expect(page.locator("article .p-head")).toContainText("Pasted picture.png");
  await bring(page, "paste", [picture("image.png")]);
  await expect(page.locator("article")).toHaveCount(2);
  const [one, two] = await Promise.all([0, 1].map((i) => box(page.locator("article").nth(i))));
  expect(two?.x).not.toBe(one?.x);
  await page.getByLabel("Message", { exact: true }).click();
  expect(await bring(page, "paste", [picture()])).toBe(false);
  await expect(page.locator("article")).toHaveCount(2);
});

test("files over the message are for bb", async ({ page }) => {
  await start(page);
  const r = await box(page.getByLabel("Message", { exact: true }));
  const at = { x: r.x + 20, y: r.y + 5 };
  expect(await bring(page, "dragover", [picture()], at)).toBe(false);
  await expect(page.getByText("Drop it here")).toHaveCount(0);
  expect(await bring(page, "drop", [picture()], at)).toBe(false);
});

test("the menu adds a chosen file at the place of the click", async ({ page }) => {
  await start(page);
  await page.mouse.click(420, 220, { button: "right" });
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "Add a file…" }).click();
  await (await chooser).setFiles({ name: "tone.wav", mimeType: "audio/wav", buffer: Buffer.from("RIFF....WAVEfmt ") });
  const made = card(page, "tone.wav");
  await expect(made).toBeVisible();
  const r = await box(made);
  expect(Math.abs(r.x + r.width / 2 - 420)).toBeLessThan(3);
});

test("a big file goes in parts, repeats a lost one, and the message waits for it", async ({ page }) => {
  const agent = await start(page);
  const starts: string[] = [];
  let broken = false;
  await page.route("**/api/upload?*", async (route) => {
    const at = new URL(route.request().url()).searchParams.get("at") ?? "";
    starts.push(at);
    if (at === "4000000" && !broken) { broken = true; return route.abort(); }
    return route.continue();
  });
  // Its first bytes have to be those of a video, so it comes through the dialog.
  await page.mouse.click(420, 220, { button: "right" });
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "Add a file…" }).click();
  await (await chooser).setFiles({ name: "film.mp4", mimeType: "video/mp4", buffer: Buffer.concat([Buffer.from("\0\0\0\x18ftypmp42"), Buffer.alloc(9_000_000)]) });
  await expect(page.getByRole("progressbar", { name: "Copying film.mp4" })).toBeVisible();
  expect((await agent.say("Look at the film")).context).toContain("film.mp4");
  await expect(card(page, "film.mp4")).toBeVisible();
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  expect(starts).toEqual(["0", "4000000", "4000000", "8000000"]);
});

test("a lost connection leaves no card, says so and can be tried again", async ({ page }) => {
  await start(page);
  await page.route("**/api/upload?*", (route) => route.abort());
  await bring(page, "drop", [picture()], { x: 300, y: 200 });
  await expect(note(page)).toContainText("shot.png was not added");
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  await expect(page.locator("article")).toHaveCount(0);
  await page.unroute("**/api/upload?*");
  await note(page).getByRole("button", { name: "Try again" }).click();
  await expect(card(page, "shot.png")).toBeVisible();
});

test("a file dropped in an open folder stays in it, over the full view nothing happens", async ({ page }) => {
  const agent = await start(page);
  await agent.tool("canvas_mode_create", { name: "Photos", folder: true });
  await page.locator(".react-flow__node-folder").dblclick();
  await expect(page.getByText("The folder is empty")).toBeVisible();
  await bring(page, "drop", [picture()], { x: 500, y: 260 });
  await expect(card(page, "shot.png")).toBeVisible();
  const all = await cardsOf(agent);
  expect(all.find((a) => a.kind === "image")?.parent).toBe(all.find((a) => a.kind === "folder")?.id);
  await card(page, "shot.png").dblclick();
  await expect(page.locator(".p-full")).toBeVisible();
  expect(await bring(page, "drop", [picture("two.png")], { x: 500, y: 260 })).toBe(true);
  expect(await cardsOf(agent)).toHaveLength(2);
});

test("a file does not move the view or the other cards", async ({ page }) => {
  const agent = await start(page, [{ name: "Plan", text: "a", x: 0, y: 0 }]);
  const before = await box(card(page, "Plan"));
  await bring(page, "drop", [picture()], { x: before.x + 20, y: before.y + 20 });
  await expect(card(page, "shot.png")).toBeVisible();
  expect(await box(card(page, "Plan"))).toEqual(before);
  expect(await placeOf(page, "Plan")).toEqual([0, 0]);
  expect(await cardsOf(agent)).toHaveLength(2);
});

test("a sound that is not a sound does not take the good pictures with it", async ({ page }) => {
  await start(page);
  await bring(page, "drop", [picture("a.png"), { name: "memo.mp3", type: "audio/mpeg", bytes: 50 }, picture("b.png")], { x: 300, y: 200 });
  await expect(page.locator("article")).toHaveCount(2);
  await expect(note(page)).toContainText("2 files are on the canvas. memo.mp3 was not added: ");
});

test("a message does not go out without a file that failed", async ({ page }) => {
  const agent = await start(page);
  const release = await hold(page);
  await bring(page, "drop", [picture()], { x: 300, y: 200 });
  await expect(page.getByRole("progressbar")).toHaveCount(1);
  const message = page.getByLabel("Message", { exact: true });
  await message.fill("What is in it?");
  await message.press("Enter");
  await page.route("**/api/rpc/addFile", (route) => route.abort());
  release();
  await expect(note(page)).toContainText("shot.png was not added");
  await expect(message).toHaveValue("What is in it?");
  expect((await agent.state()).sent).toHaveLength(0);
});

test("what the user marks during the upload stays marked", async ({ page }) => {
  await start(page, [text("Plan", 0)]);
  const release = await hold(page);
  await bring(page, "drop", [picture()], { x: 1000, y: 200 });
  await expect(page.getByRole("progressbar")).toHaveCount(1);
  await card(page, "Plan").locator(".p-head").click();
  release();
  await expect(card(page, "shot.png")).toBeVisible();
  await expect(note(page)).toContainText("shot.png is on the canvas.");
  await expect(page.getByLabel("Message is about")).toContainText("Plan");
});

test("files still on their way are not covered by the next ones", async ({ page }) => {
  await start(page);
  const release = await hold(page);
  for (const name of ["a.png", "b.png"]) await bring(page, "drop", [picture(name)], { x: 500, y: 260 });
  await expect(page.getByRole("progressbar")).toHaveCount(2);
  release();
  await expect(page.locator("article")).toHaveCount(2);
  expect((await box(card(page, "b.png"))).x).toBeGreaterThan((await box(card(page, "a.png"))).x);
});

test("undo ends an upload at once and touches nothing older", async ({ page }) => {
  const agent = await start(page, [text("Plan", 0)]);
  await card(page, "Plan").locator(".p-head").click();
  await page.keyboard.press("ArrowRight");
  const moved = await placeOf(page, "Plan");
  expect(moved).not.toEqual([0, 0]);
  const release = await hold(page);
  await bring(page, "drop", [picture()], { x: 1000, y: 200 });
  await expect(page.getByRole("progressbar")).toHaveCount(1);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(await placeOf(page, "Plan")).toEqual(moved);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => placeOf(page, "Plan")).toEqual([0, 0]);
  release();
  expect((await cardsOf(agent)).map((a) => a.title)).toEqual(["Plan"]);
});

test("undo right after the drop takes back the file, not the note before it", async ({ page }) => {
  const agent = await start(page);
  await page.mouse.dblclick(180, 400);
  await expect(page.locator("article")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.evaluate(() => {
    const real = window.createImageBitmap;
    window.createImageBitmap = (async (file: File) => {
      await new Promise((done) => { window.addEventListener("go", done, { once: true }); });
      return real(file);
    }) as typeof createImageBitmap;
  });
  await bring(page, "drop", [picture()], { x: 550, y: 300 });
  await page.keyboard.press("ControlOrMeta+z");
  await page.evaluate(() => window.dispatchEvent(new Event("go")));
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  expect((await cardsOf(agent)).map((a) => a.kind)).toEqual(["note"]);
});

test("an error stays readable when the canvas changes right after it, then goes", async ({ page }) => {
  const agent = await start(page, [text("Plan", 0)]);
  await page.clock.install();
  await page.route("**/api/rpc/layout", (route) => route.abort());
  await card(page, "Plan").locator(".p-head").click();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("alert")).toContainText("The layout was not saved");
  await agent.tool("canvas_mode_create", { name: "News", text: "Hi" });
  await expect(card(page, "News")).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("The layout was not saved");
  await page.clock.fastForward(9000);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("cancelled multi-file drop is not a connection failure", async ({page}) => {
  await start(page);
  const release = await hold(page);
  await bring(page, "drop", [picture("a.png"), picture("b.png")], {x: 400, y: 200});
  await expect(page.getByRole("progressbar")).toHaveCount(2);
  await page.keyboard.press("ControlOrMeta+z");
  release();
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  await expect(note(page)).toHaveCount(0, {timeout: 700});
});

test("one per-file upload error does not skip the next file or hide retry", async ({page}) => {
  await start(page);
  const ids = new Set<string>();
  await page.route("**/api/upload?*", async route => {
    const id = new URL(route.request().url()).searchParams.get("id") ?? "";
    ids.add(id);
    if (ids.size === 2) await route.fulfill({status: 500, body: "one upload failed"});
    else await route.continue();
  });
  await bring(page, "drop", [picture("a.png"), picture("b.png"), picture("c.png")], {x: 400, y: 200});
  await expect(note(page)).toContainText(/(?:was|were) not added/);
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  expect({ filesAttempted: ids.size, cIsPresent: await card(page, "c.png").count(), notice: await note(page).innerText() }).toMatchObject({ filesAttempted: 3, cIsPresent: 1 });
});

for (const removed of [false, true]) test(`retry with original folder ${removed ? "deleted" : "live"} never uses the unrelated open folder`, async ({page}) => {
  const agent = await start(page);
  await agent.tool("canvas_mode_create", {name:"Photos", folder:true, x:0, y:0});
  await agent.tool("canvas_mode_create", {name:"Other", folder:true, x:350, y:0});
  const all = await cardsOf(agent);
  const photos = all.find((a) => a.title === "Photos");
  const open = async (name:string) => { await page.locator(".react-flow__node-folder").filter({hasText:name}).dblclick(); await expect(page.getByText("The folder is empty")).toBeVisible(); };
  await open("Photos");
  await page.route("**/api/upload?*", route => route.abort());
  await bring(page, "drop", [picture()], {x: 500, y: 260});
  await expect(note(page)).toContainText("shot.png was not added");
  await page.keyboard.press("Escape");
  if (removed) await agent.post("rpc/remove", { ids: [photos?.id] });
  await open("Other");
  await page.unroute("**/api/upload?*");
  await note(page).getByRole("button", {name:"Try again"}).click();
  await expect(note(page)).toContainText("shot.png is on the canvas");
  expect((await cardsOf(agent)).find((a) => a.title === "shot.png")).toMatchObject({parent: removed ? null : photos?.id});
});

test("a message started before the failed upload still waits when a comment is saving", async ({page}) => {
  const agent = await start(page, [text("Plan", 0)]);
  const endUpload = await hold(page);
  let save = () => {};
  const waitSave = new Promise<void>(resolve => { save = resolve; });
  let saving = false;
  await page.route("**/api/rpc/putComment", async (route) => { saving = true; await waitSave; await route.continue().catch(() => {}); });
  await page.route("**/api/rpc/addFile", route => route.abort());
  await bring(page, "drop", [picture()], {x: 1000, y: 200});
  await expect(page.getByRole("progressbar")).toHaveCount(1);
  await page.keyboard.press("c");
  await card(page, "Plan").locator(".p-text").click();
  await page.getByRole("dialog").getByRole("textbox").fill("Read the picture too");
  await page.getByRole("button", {name:"Send now", exact:true}).click();
  await expect.poll(() => saving).toBe(true);
  try {
    endUpload();
    await expect(note(page)).toContainText("shot.png was not added");
  } finally { save(); }
  await expect(page.getByRole("alert")).toContainText("A note or a file was not saved");
  expect((await agent.state()).sent).toHaveLength(0);
});
