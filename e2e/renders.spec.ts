// A gesture or a snapshot about 1 card must not draw the other cards again. The counts come from the hook that React
// offers to its developer tools, so the product has no code for it.
import { expect, type Page, test } from "@playwright/test";
import { box, nodes, start } from "./actions";

type Fiber = { type: unknown; flags: number; memoizedProps: { id?: string } | null; child: Fiber | null; sibling: Fiber | null };
type Counts = Record<string, number>;
type Counting = Window & { renders: Counts };
const PERFORMED_WORK = 1;

const countRenders = (page: Page) => page.addInitScript((performedWork) => {
  const counts: Counts = {};
  (window as unknown as Counting).renders = counts;
  let before = new Set<Fiber>();
  const onCommitFiberRoot = (_: number, root: { current: Fiber }) => {
    const now = new Set<Fiber>();
    const walk = (first: Fiber | null) => {
      for (let f = first; f; f = f.sibling) {
        now.add(f);
        const { type } = f;
        // React keeps the object of a component it skipped.
        if (typeof type === "function" && !before.has(f) && f.flags & performedWork) {
          // The bundler adds a number to some names.
          const name = type.name.replace(/\d+$/, "");
          counts[name] = (counts[name] ?? 0) + 1;
        }
        walk(f.child);
      }
    };
    walk(root.current);
    before = now;
  };
  Object.assign(window, { __REACT_DEVTOOLS_GLOBAL_HOOK__: { supportsFiber: true, inject: () => 1, onCommitFiberRoot, onCommitFiberUnmount() {}, onPostCommitFiberRoot() {} } });
}, PERFORMED_WORK);
const reset = (page: Page) => page.evaluate(() => { for (const k of Object.keys((window as unknown as Counting).renders)) delete (window as unknown as Counting).renders[k]; });
const read = (page: Page) => page.evaluate(() => new Promise<Counts>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done({ ...(window as unknown as Counting).renders })))));

const table = { columns: ["Name", "Value"], rows: Array.from({ length: 20 }, (_, i) => [`Row ${i}`, i]) };
const chart = { type: "bar", labels: ["A", "B"], series: [{ name: "S", values: [1, 2] }] };
const cards = Array.from({ length: 30 }, (_, i) => ({
  name: `Card ${i}`, x: (i % 6) * 320, y: Math.floor(i / 6) * 220, w: 300, h: 200,
  ...(i % 3 === 0 ? { table } : i % 3 === 1 ? { chart } : { text: "Text" }),
}));

test("a move and a snapshot of 1 card of 30 draw only that card", async ({ page }) => {
  await countRenders(page);
  const a = await start(page, cards);
  const b = await box(nodes(page).first().locator(".p-head"));
  await page.mouse.move(b.x + 10, b.y + 5);
  await page.mouse.down();
  await page.mouse.move(b.x + 30, b.y + 15, { steps: 3 });
  await read(page);
  await reset(page);
  await page.mouse.move(b.x + 32, b.y + 16);
  const move = await read(page);
  // The save, then the snapshot that it signals.
  const saved = Promise.all(["layout", "canvas"].map((name) => page.waitForResponse(`**/api/rpc/${name}`)));
  await page.mouse.up();
  await saved;
  const { artifacts } = await a.post<{ artifacts: { id: string; x: number }[] }>("rpc/canvas");
  const last = artifacts.at(-1);
  const [first] = artifacts;
  if (!first || !last) throw new Error("no card");
  // The agent works on 1 card and another has a comment: both are in every snapshot.
  await a.post("send");
  await a.tool("canvas_mode_read", { ids: [last.id] });
  await a.post("rpc/putComment", { draft: { artifactId: first.id, text: "Change this", anchor: { kind: "point", label: "Card", quote: "", key: "", x: 50, y: 50, rev: 1 } } });
  await expect(page.locator("[data-pin]")).toHaveCount(1);
  await expect(page.locator("article[data-working]")).toHaveCount(1);
  await read(page);
  await reset(page);
  await a.post("rpc/layout", { items: [{ id: last.id, x: last.x + 10 }] });
  const place = page.locator(`.react-flow__node[data-id="${last.id}"]`);
  await expect(place).toHaveAttribute("style", new RegExp(`translate\\(${last.x + 10}px`));
  const snapshot = await read(page);
  const pick = ({ ArtifactCard = 0, Table = 0, Chart = 0 }: Counts) => ({ ArtifactCard, Table, Chart });
  expect(pick(move)).toEqual({ ArtifactCard: 1, Table: 0, Chart: 0 });
  expect(pick(snapshot)).toEqual({ ArtifactCard: 1, Table: 0, Chart: 0 });
});
