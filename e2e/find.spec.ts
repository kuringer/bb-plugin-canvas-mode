// The search of the canvas (Cmd+F): what it finds, where it takes the user, and the way back.
import { expect, type Page, test } from "@playwright/test";
import { box, card, idOf, makeFolder, node, painted, settled, shot, start, text, view } from "./actions";

const field = (page: Page) => page.getByRole("combobox", { name: "Find on the canvas" });
const panel = (page: Page) => page.getByRole("search", { name: "Find on the canvas" });
const results = (page: Page) => page.getByRole("option").and(page.locator(".p-find *"));
const now = (page: Page) => page.locator(".p-find [aria-selected=true]");
const count = (page: Page) => page.locator(".p-find-count");
const ring = (page: Page) => page.locator(".p-find-ring");
const pins = (page: Page) => page.locator(".p-find-pin");
const pill = (page: Page) => page.getByRole("button", { name: "Back to where you were" });

async function find(page: Page, words: string) {
  await page.keyboard.press("ControlOrMeta+f");
  await expect(field(page)).toBeFocused();
  await field(page).fill(words);
}
const highlighted = (page: Page, name: "hit" | "now") => page.evaluate((n) => [...(CSS.highlights.get(`canvas-mode-${n}`) ?? [])].map((r) => {
  if (r instanceof Range) return r.toString();
  const range = document.createRange();
  range.setStart(r.startContainer, r.startOffset);
  range.setEnd(r.endContainer, r.endOffset);
  return range.toString();
}), name);
/** The ring lies in the part of the canvas that nothing covers. */
async function inSight(page: Page) {
  await expect(async () => {
    const r = await box(ring(page).first()), p = await box(panel(page)), dock = await box(page.locator(".p-dock"));
    expect(r.x).toBeGreaterThan(p.x + p.width);
    expect(r.x + r.width).toBeLessThan(1280);
    expect(r.y).toBeGreaterThan(50);
    expect(r.y + r.height).toBeLessThan(dock.y);
  }).toPass({ timeout: 5000 });
}
async function sameView(page: Page, was: Awaited<ReturnType<typeof view>>) {
  await expect(async () => {
    const is = await view(page);
    expect(Math.abs(is.x - was.x) + Math.abs(is.y - was.y)).toBeLessThan(1);
    expect(is.zoom).toBeCloseTo(was.zoom, 4);
  }).toPass({ timeout: 4000 });
}
const innerFrame = async (page: Page, name: string) => {
  const outer = await (await card(page, name).locator("iframe").elementHandle())?.contentFrame();
  const inner = outer?.childFrames()[0];
  if (!inner) throw new Error("no page");
  return inner;
};
const scrollOf = async (page: Page, name: string) => (await innerFrame(page, name)).evaluate(() => scrollY);

const PAGE = `<!doctype html><style>body{margin:0;padding:28px;background:#f5eddb;font:16px/1.5 sans-serif;color:#3a2415}h1{font:36px/1.2 Georgia}.gap{height:900px}</style>
<h1>Káva, pri ktorej sa nikam neponáhľaš</h1><p>Zrno pražíme každý utorok. Koláče pečie <b>Hana</b> z druhého poschodia.</p><div class="gap"></div>
<h2>Časté otázky</h2><p>Máte ovsené mlie<b>ko</b>? Áno, bez príplatku.</p><script>const secret = "mlieko v skripte"</script><style>/* mlieko */</style>`;
const cafe = [
  { name: "Úvodná stránka", html: PAGE, x: 0, y: 0, w: 480, h: 560 },
  { name: "Cenník", table: { columns: ["Nápoj", "Cena", "Poznámka"], rows: [["Cappuccino", "2,90 €", "mlieko 150 ml"], ["Espresso", "1,80 €", ""], ...Array.from({ length: 40 }, (_, i) => [`Čaj ${i}`, "2 €", ""]), ["Kakao", "3,20 €", "plnotučné mlieko"]] }, x: 560, y: 0, w: 420, h: 300 },
  { name: "Zmluva s mliekarňou", text: "# Zmluva s mliekarňou\n\nPodhorie dodáva čerstvé mlieko a smotanu trikrát týždenne.\n\nZáloha je 1 250 eur.", x: 1060, y: 0, w: 380, h: 260 },
  { name: "Tržby", chart: { type: "bar", labels: ["Január", "Február", "Marec"], series: [{ name: "Tržby", values: [1200, 1850, 2400] }], unit: "€" }, x: 0, y: 640, w: 420, h: 300 },
  { note: "Zavolať Rose kvôli mlieku", name: "Poznámka", x: 560, y: 640, w: 220, h: 160 },
  { name: "Hlas značky", text: "# Hlas značky\n\nPíšeme krátko a pokojne.", x: 1060, y: 640, w: 380, h: 200 },
];

test("finds words in every kind of card without accents, and the canvas goes to the place", async ({ page }) => {
  await start(page, cafe);
  const was = await view(page);
  await find(page, "mlieko");
  // The page, 2 rows of the table, the contract. The name „mliekarňou“ and the note „mlieku“ are other endings of the stem.
  await expect(panel(page)).toContainText("Máte ovsené mlieko? Áno");
  await expect(panel(page)).toContainText("Kakao · 3,20 € · plnotučné mlieko");
  await expect(panel(page)).toContainText("Podhorie dodáva čerstvé mlieko a smotanu");
  await expect(panel(page)).toContainText("Zavolať Rose kvôli mlieku");
  await expect(panel(page)).not.toContainText("skripte");
  await expect(count(page)).toHaveText("1 / 5");
  await expect(now(page)).toContainText("mlieko");
  await inSight(page);
  // The page has scrolled to the words.
  expect(await scrollOf(page, "Úvodná stránka")).toBeGreaterThan(300);
  await expect(pins(page)).toHaveText(["1", "2", "3", "4"]);
  await shot(page, "find-page");

  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(count(page)).toHaveText("3 / 5");
  await inSight(page);
  expect(await highlighted(page, "now")).toEqual(["mlieko"]);
  expect((await highlighted(page, "hit")).sort()).toEqual(["mlieko", "mlieko", "mlieko", "mlieku"]);
  expect(await card(page, "Cenník").locator(".p-scroll").evaluate((e) => e.scrollTop)).toBeGreaterThan(500);
  await shot(page, "find-table");

  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await sameView(page, was);
  await expect(ring(page)).toHaveCount(0);
  expect(await highlighted(page, "hit")).toEqual([]);
  // The cards are scrolled where they were too.
  expect(await card(page, "Cenník").locator(".p-scroll").evaluate((e) => e.scrollTop)).toBe(0);
  await expect.poll(() => scrollOf(page, "Úvodná stránka")).toBe(0);
  await expect(pill(page)).toHaveCount(0);
  await expect(page.locator(".react-flow__node.selected")).toHaveCount(0);
});

test("finds a label of a chart, a number written another way and all the words in any order", async ({ page }) => {
  await start(page, cafe);
  await find(page, "februar");
  await expect(count(page)).toHaveText("1 / 1");
  await inSight(page);
  await field(page).fill("1250");
  await expect(panel(page)).toContainText("Záloha je 1 250 eur");
  await field(page).fill("smotanu podhorie");
  await expect(panel(page)).toContainText("Podhorie dodáva čerstvé mlieko a smotanu");
});

test("Enter stays at the place, the button and Escape go back", async ({ page }) => {
  await start(page, cafe);
  const was = await view(page);
  await find(page, "smotanu");
  // At once, before the view has left.
  await page.keyboard.press("Enter");
  await expect(panel(page)).toHaveCount(0);
  await expect(pill(page)).toBeVisible();
  await settled(page);
  const there = await view(page);
  expect(Math.abs(there.x - was.x) + Math.abs(there.y - was.y) + Math.abs(there.zoom - was.zoom)).toBeGreaterThan(1);
  await shot(page, "find-stay");
  await pill(page).click();
  await sameView(page, was);
  await expect(pill(page)).toHaveCount(0);

  // The last words are still there: the first Enter goes to them, the next one stays.
  await page.keyboard.press("ControlOrMeta+f");
  await expect(count(page)).toHaveText("1");
  await sameView(page, was);
  await page.keyboard.press("Enter");
  await expect(ring(page)).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(pill(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await sameView(page, was);

  await find(page, "podhorie");
  await expect(ring(page)).toHaveCount(1);
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Stay here" }).click();
  await expect(pill(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await sameView(page, there);
});

test("the search opens a folder and comes back out of it", async ({ page }) => {
  await start(page, [...cafe.slice(0, 1), text("One", 700), { ...text("Two", 1000), text: "# Two\n\nponuka z roku 2026" }]);
  await makeFolder(page, ["One", "Two"], "Staré ponuky");
  await settled(page);
  const was = await view(page);
  await find(page, "ponuka");
  // The name of the folder is another ending of the word, on this surface.
  await expect(panel(page)).toContainText("in Staré ponuky");
  await results(page).filter({ hasText: "z roku" }).click();
  await expect(page.getByRole("navigation", { name: "Path" })).toContainText("Staré ponuky");
  await expect(field(page)).toBeFocused();
  await inSight(page);
  expect(await highlighted(page, "now")).toEqual(["ponuka"]);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("navigation", { name: "Path" })).toHaveCount(0);
  await sameView(page, was);
});

test("comments and words on an arrow are found", async ({ page }) => {
  const a = await start(page, [text("One", 0), text("Two", 600)]);
  await a.tool("canvas_mode_link", { items: [{ from: await idOf(page, "One"), to: await idOf(page, "Two"), label: "odvážnejšie" }] });
  await expect(page.locator(".p-link-words")).toContainText("odvážnejšie");
  await find(page, "odvaznej");
  await expect(panel(page)).toContainText("Arrow: odvážnejšie");
  await inSight(page);
  expect(await highlighted(page, "now")).toEqual(["odvážnej"]);
});

test("a card the agent changes during the search keeps the user at their place", async ({ page }) => {
  const a = await start(page, [{ ...text("One", 0), text: "# One\n\nmlieko prvé\n\nmlieko druhé" }, { ...text("Two", 900), text: "# Two\n\nčaj" }]);
  await find(page, "mlieko");
  await expect(count(page)).toHaveText("1 / 2");
  await page.keyboard.press("ArrowDown");
  await expect(now(page)).toContainText("mlieko druhé");
  await settled(page);
  const was = await view(page);
  await a.update(0, { text: "# One\n\nNový začiatok\n\nmlieko prvé\n\nmlieko druhé" });
  await expect(node(page, "One")).toContainText("Nový začiatok");
  await a.update(1, { text: "# Two\n\nčaj a mlieko" });
  await expect(count(page)).toHaveText("2 / 3");
  await expect(now(page)).toContainText("mlieko druhé");
  await a.tool("canvas_mode_create", { name: "Three", text: "mlieko tretie", x: 4000, y: 3000 });
  await expect(count(page)).toHaveText("2 / 4");
  await painted(page);
  await sameView(page, was);
  await expect(ring(page)).toHaveCount(1);
});

test("nothing found says so and does not move the canvas", async ({ page }) => {
  await start(page, cafe);
  const was = await view(page);
  await page.keyboard.press("ControlOrMeta+f");
  await expect(panel(page)).toContainText("What do you remember?");
  await shot(page, "find-empty");
  await field(page).fill("traktor");
  await expect(panel(page)).toContainText("Nothing with “traktor”");
  await expect(panel(page).getByRole("status")).toHaveText("Nothing found");
  await page.keyboard.press("Enter");
  await expect(field(page)).toBeFocused();
  await sameView(page, was);
  await shot(page, "find-nothing");
});

test("Cmd+F comes from the message and from a page, and Escape gives the message back", async ({ page }) => {
  await start(page, cafe);
  const message = page.getByLabel("Message", { exact: true });
  await message.fill("Uprav cenník");
  await find(page, "kakao");
  await expect(count(page)).toHaveText("1 / 1");
  await page.keyboard.press("Escape");
  await expect(message).toBeFocused();
  await expect(message).toHaveValue("Uprav cenník");

  // A page the user works in.
  await card(page, "Úvodná stránka").locator(".p-head").click();
  await (await innerFrame(page, "Úvodná stránka")).locator("h1").click();
  await page.keyboard.press("ControlOrMeta+f");
  await expect(field(page)).toBeFocused();
  // The last words are there, ready to be written over.
  await expect(field(page)).toHaveValue("kakao");
  await page.keyboard.type("espresso");
  await expect(field(page)).toHaveValue("espresso");
});

test("the key stays with bb over the messages and outside of the canvas", async ({ page }) => {
  await start(page, cafe);
  await page.evaluate(() => {
    const el = document.createElement("input");
    el.id = "elsewhere";
    document.body.append(el);
    window.addEventListener("keydown", (e) => { if (e.key === "f") document.body.dataset.left = String(!e.defaultPrevented); });
  });
  await page.locator("#elsewhere").focus();
  await page.keyboard.press("ControlOrMeta+f");
  await expect(page.locator("body")).toHaveAttribute("data-left", "true");
  await expect(panel(page)).toHaveCount(0);
});

test("from the full view: Escape opens the card again", async ({ page }) => {
  await start(page, cafe);
  await card(page, "Hlas značky").locator(".p-head").dblclick();
  await expect(page.locator(".p-full")).toBeVisible();
  await find(page, "kakao");
  await expect(page.locator(".p-full")).toHaveCount(0);
  await inSight(page);
  await page.keyboard.press("Escape");
  await expect(page.locator(".p-full")).toBeVisible();
  // A card opened from the search ends it.
  await find(page, "smotanu");
  await expect(ring(page)).toHaveCount(1);
  await card(page, "Zmluva s mliekarňou").locator(".p-head").dblclick();
  await expect(page.locator(".p-full")).toBeVisible();
  await expect(panel(page)).toHaveCount(0);
});

test("narrow: the list on top, the place under it", async ({ page }) => {
  await page.setViewportSize({ width: 420, height: 800 });
  await start(page, cafe);
  await page.getByRole("button", { name: "Find", exact: true }).click();
  await field(page).fill("mlieko");
  await expect(ring(page)).toHaveCount(1);
  await expect(async () => {
    const r = await box(ring(page)), p = await box(panel(page));
    expect(r.y).toBeGreaterThan(p.y + p.height);
    expect(r.y + r.height).toBeLessThan(800);
    expect(r.x).toBeGreaterThan(0);
    expect(r.x + r.width).toBeLessThan(420);
  }).toPass({ timeout: 4000 });
  await shot(page, "find-narrow");
});

test("without motion the view jumps", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await start(page, cafe);
  await find(page, "smotanu");
  await expect(ring(page)).toHaveCount(1);
  const there = await view(page);
  await painted(page);
  expect(await view(page)).toEqual(there);
});

