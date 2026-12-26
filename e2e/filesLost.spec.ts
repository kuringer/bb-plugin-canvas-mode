// A file that does not arrive: what the user reads, what goes again, and what the message does.
import { expect, test } from "@playwright/test";
import { card, start, text } from "./actions";
import { bring, cardsOf, hold, note, picture } from "./fileActions";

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

test("a silent connection ends the wait: the message comes back and all files can be tried again", async ({ page }) => {
  const agent = await start(page);
  let asked = 0;
  // Never answered: the page itself has to give up.
  await page.route("**/api/upload?*", () => { asked++; });
  await page.clock.install();
  await bring(page, "drop", [picture("a.png"), picture("b.png"), picture("c.png")], { x: 400, y: 200 });
  await expect.poll(() => asked).toBe(1);
  const message = page.getByLabel("Message", { exact: true });
  await message.fill("What is in them?");
  await message.press("Enter");
  await page.clock.fastForward(95_000);
  await expect(note(page)).toContainText("3 files were not added: bb did not answer in time.");
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  await expect(message).toHaveValue("What is in them?");
  expect((await agent.state()).sent).toHaveLength(0);
  expect(asked).toBe(1);
  await page.unroute("**/api/upload?*");
  await note(page).getByRole("button", { name: "Try again" }).click();
  await expect(page.locator("article")).toHaveCount(3);
});

test("a lost connection is noticed after 2 files, not after all of them", async ({ page }) => {
  await start(page);
  const ids = new Set<string | null>();
  await page.route("**/api/upload?*", (route) => { ids.add(new URL(route.request().url()).searchParams.get("id")); return route.abort(); });
  await bring(page, "drop", Array.from({ length: 6 }, (_, i) => picture(`${i}.png`)), { x: 400, y: 200 });
  await expect(note(page)).toContainText("6 files were not added");
  expect(ids.size).toBe(2);
});

test("trying again after a lost answer does not make a second card", async ({ page }) => {
  const agent = await start(page);
  await page.route("**/api/rpc/addFile", async (route) => { await route.fetch(); await route.abort(); }, { times: 1 });
  await bring(page, "drop", [picture("one.png")], { x: 400, y: 200 });
  await expect(note(page)).toContainText("one.png was not added");
  await note(page).getByRole("button", { name: "Try again" }).click();
  await expect(note(page)).toContainText("one.png is on the canvas");
  expect((await cardsOf(agent)).map((a) => a.title)).toEqual(["one.png"]);
});

test("a file the server refused does not take the retry from one the connection lost", async ({ page }) => {
  await start(page);
  let n = 0;
  // A smaller size than the one that came: the server says no.
  await page.route("**/api/rpc/addFile", (route) => (n++ ? route.abort() : route.continue({ postData: route.request().postData()?.replace(/"size":\d+/, '"size":3') ?? "" })));
  await bring(page, "drop", [picture("a.png"), picture("b.png")], { x: 400, y: 200 });
  await expect(note(page)).toContainText("a.png was not added: a part of it did not arrive. b.png was not added: ");
  await page.unroute("**/api/rpc/addFile");
  await note(page).getByRole("button", { name: "Try again" }).click();
  await expect(note(page)).toContainText("b.png is on the canvas");
  await expect(page.locator("article")).toHaveCount(1);
});

test("a drop the user took back offers nothing, also when one of its files had failed", async ({ page }) => {
  const agent = await start(page);
  const ids = new Set<string | null>();
  await page.route("**/api/upload?*", (route) => { ids.add(new URL(route.request().url()).searchParams.get("id")); return ids.size === 1 ? route.abort() : undefined; });
  await bring(page, "drop", [picture("a.png"), picture("b.png")], { x: 400, y: 200 });
  await expect.poll(() => ids.size).toBe(2);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  await agent.say("Go on without them");
  await expect(note(page)).toHaveCount(0);
});

test("an error goes by itself when nothing else happens on the canvas", async ({ page }) => {
  await start(page, [text("Plan", 0)]);
  await page.clock.install();
  await page.route("**/api/rpc/layout", (route) => route.abort());
  await card(page, "Plan").locator(".p-head").click();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("alert")).toContainText("The layout was not saved");
  await page.clock.fastForward(9000);
  await expect(page.getByRole("alert")).toHaveCount(0);
});
