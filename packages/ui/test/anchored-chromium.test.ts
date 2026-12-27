import { afterAll, expect, it } from "vitest";
import { webBundle, webPage } from "./web.ts";

const { browser, page } = await webPage("popover.ts");
await page.addScriptTag({ content: await webBundle("tooltip.ts") });

afterAll(async () => {
  await browser.close();
});

await page.evaluate(() => {
  document.body.innerHTML = `
<button id="share" style="margin: 100px 40px 0">Share</button>
<nv-popover for="share" placement="bottom-start" distance="8"><button>Copy link</button></nv-popover>
<button id="info" style="margin: 100px 40px 0">Info</button>
<nv-tooltip for="info" distance="4">More about this</nv-tooltip>`;
});

async function geometry(
  tag: string,
  anchor: string,
): Promise<Record<string, number | boolean>> {
  return page.evaluate(
    ({ name, id }) => {
      const popover = document
        .querySelector(name)
        ?.shadowRoot?.querySelector<HTMLElement>("[popover]");
      const box = popover?.getBoundingClientRect();
      const target = document.querySelector(`#${id}`)?.getBoundingClientRect();
      return {
        open: popover?.matches(":popover-open") ?? false,
        gapBelow: Math.round((box?.top ?? 0) - (target?.bottom ?? 0)),
        gapAbove: Math.round((target?.top ?? 0) - (box?.bottom ?? 0)),
        left: Math.round((box?.left ?? 0) - (target?.left ?? 0)),
      };
    },
    { name: tag, id: anchor },
  );
}

it("anchors a popover below the start edge of its button and toggles it from there", async () => {
  await page.locator("#share").click();
  expect(await geometry("nv-popover", "share")).toMatchObject({
    open: true,
    gapBelow: 8,
    left: 0,
  });
  await page.locator("#share").click();
  expect(await geometry("nv-popover", "share")).toMatchObject({ open: false });
});

it("shows a tooltip above its anchor on hover and hides it when the pointer leaves", async () => {
  await page.locator("#info").hover();
  await page.waitForTimeout(700);
  expect(await geometry("nv-tooltip", "info")).toMatchObject({
    open: true,
    gapAbove: 4,
  });
  await page.mouse.move(0, 0);
  await page.waitForTimeout(400);
  expect(await geometry("nv-tooltip", "info")).toMatchObject({ open: false });
});

it.each(["ltr", "rtl"])(
  "keeps left and right on their own sides in a page that runs %s",
  async (dir) => {
    const gaps = await page.evaluate((direction) => {
      document.documentElement.dir = direction;
      document.body.innerHTML = `<button id="b" style="margin: 200px 150px; width: 60px; height: 60px">b</button>
<nv-popover for="b" distance="8"><div style="width: 40px; height: 20px"></div></nv-popover>`;
      const popover = document.querySelector("nv-popover");
      const surface = popover?.shadowRoot?.querySelector("[popover]");
      const anchor = document.querySelector("#b")?.getBoundingClientRect();
      const found: Array<Array<number>> = [];
      for (const placement of ["left", "right", "left-start", "right-end"]) {
        popover?.close();
        popover?.setAttribute("placement", placement);
        popover?.show();
        const box = surface?.getBoundingClientRect();
        if (box == null || anchor == null) continue;
        found.push([
          placement.startsWith("left")
            ? anchor.left - box.right
            : box.left - anchor.right,
          box.top - anchor.top,
          anchor.bottom - box.bottom,
        ]);
      }
      document.documentElement.dir = "";
      return found;
    }, dir);
    const [left, right, leftStart, rightEnd] = gaps;
    expect(left?.[0]).toBe(8);
    expect(left?.[1]).toBe(left?.[2]);
    expect(right).toEqual(left);
    expect(leftStart?.slice(0, 2)).toEqual([8, 0]);
    expect([rightEnd?.[0], rightEnd?.[2]]).toEqual([8, 0]);
  },
);
