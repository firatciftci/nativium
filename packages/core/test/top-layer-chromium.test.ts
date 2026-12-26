import { chromium } from "playwright-core";
import { afterAll, describe, expect, inject, it } from "vitest";
import { launch } from "@nativium/core/headless";

const { context: PHONE, meta: PHONE_META } = inject("phone");

const URL_ = "https://app.test/";
const browser = await chromium.connect(inject("chromium"));
const context = await browser.newContext(PHONE);
const page = await context.newPage();
await page.route("https://app.test/**", async (route) =>
  route.fulfill({
    body: `<!doctype html><html><head>${PHONE_META}</head><body></body></html>`,
    contentType: "text/html",
  }),
);

const evaluate = Reflect.get(globalThis, "eval") as (source: string) => unknown;

afterAll(async () => {
  await browser.close();
});

const OPEN = {
  "a modal dialog": ["<dialog id=box>", "box.showModal()"],
  "a dialog": ["<dialog id=box>", "box.show()"],
  "a dialog that any request closes": [
    "<dialog id=box closedby=any>",
    "box.show()",
  ],
  "an auto popover": ["<div id=box popover>", "box.showPopover()"],
  "a manual popover": ["<div id=box popover=manual>", "box.showPopover()"],
} as const;

const CHANGES = {
  "loses its open attribute": "box.removeAttribute('open')",
  "loses its open attribute and gets it back":
    "box.removeAttribute('open'); measure(); box.setAttribute('open', '')",
  "loses its open attribute and is shown again":
    "box.removeAttribute('open'); attempt(() => box.show()); measure(); attempt(() => box.showModal())",
  "loses its open attribute and is shown as a popover":
    "box.removeAttribute('open'); box.popover = 'manual'; attempt(() => box.showPopover())",
  "loses its open attribute and is closed":
    "box.removeAttribute('open'); attempt(() => box.close('late'))",
  "loses its popover attribute": "box.removeAttribute('popover')",
  "changes its popover attribute":
    "if (box.popover != null) box.popover = box.popover === 'auto' ? 'manual' : 'auto'",
  "is appended to another element": "other.append(box)",
  "is appended to its own parent": "holder.append(box)",
  "is appended with its parent": "other.append(holder)",
  "is moved with moveBefore()": "other.moveBefore(box, null)",
  "is moved with its parent and moveBefore()": "other.moveBefore(holder, null)",
  "is appended and then shown again":
    "other.append(box); attempt(() => box.showModal()); measure(); attempt(() => box.close('moved'))",
  "is appended and then closed":
    "other.append(box); attempt(() => box.close('moved'))",
  "is removed": "box.remove()",
  "is removed and put back": "box.remove(); holder.append(box)",
  "is removed with its parent and put back":
    "holder.remove(); measure(); other.append(holder)",
  "is moved in a fragment":
    "const fragment = new DocumentFragment(); fragment.append(box); other.append(fragment)",
  "is replaced by another element": "box.replaceWith(new Text('gone'))",
  "is in an element that is hidden": "holder.hidden = true",
  "is in an element that is hidden and shown again":
    "holder.hidden = true; measure(); holder.hidden = false",
  "is far inside an element that is hidden": "outer.style.display = 'none'",
  "is far inside an element that is hidden and shown again":
    "outer.style.display = 'none'; measure(); outer.style.display = ''",
  "is in an element with display: contents":
    "holder.style.display = 'contents'",
  "is in an element with visibility: hidden":
    "holder.style.visibility = 'hidden'",
  "is in an element that skips its contents":
    "holder.style.contentVisibility = 'hidden'; document.activeElement.blur()",
  "is in an element that skips its contents and shows them again":
    "holder.style.contentVisibility = 'hidden'; measure(); holder.style.contentVisibility = ''",
  "is moved into a hidden element with moveBefore()":
    "hidden.moveBefore(box, null); measure(); other.moveBefore(box, null)",
  "is in a host without a slot":
    "const host = document.createElement('div'); other.append(host); host.attachShadow({ mode: 'open' }); host.moveBefore(box, null)",
  "is hidden itself": "box.style.display = 'none'",
  "is hidden itself and shown again":
    "box.style.display = 'none'; measure(); box.style.display = ''",
} as const;

const DETAILS = {
  "is in a details element that closes": "details.open = false",
  "is in a details element that closes and opens":
    "details.open = false; measure(); details.open = true",
} as const;

function program(
  [tag, open]: readonly [string, string],
  change: string,
): string {
  return `(async () => {
    document.head.insertAdjacentHTML("beforeend", "<style>body { margin: 0 } .line { height: 40px } summary { height: 0; overflow: hidden } #box { width: 100px; height: 60px; padding: 0; border: 0; margin: 20px; inset: 0; background: green } #box::backdrop { background: #0008 } #box * { width: 20px; height: 20px }</style>");
    document.body.innerHTML = "<div id=outer class=line><details id=details open><summary></summary><div id=holder class=line>${tag}<button id=inside></button>${tag.startsWith("<dialog") ? "</dialog>" : "</div>"}</div></details></div><div id=other class=line></div><div id=hidden style='display: none'></div><button id=outside></button>";
    const [outer, details, holder, box, other, hidden, outside] =
      ["outer", "details", "holder", "box", "other", "hidden", "outside"].map((id) => document.getElementById(id));
    const lines = [];
    for (const type of ["beforetoggle", "toggle", "close", "cancel"])
      box.addEventListener(type, (event) => lines.push([type, event.oldState ?? "", event.newState ?? "", String(box.returnValue)].join(" ")));
    globalThis.report = () => JSON.stringify(lines);
    const attempt = (body) => {
      try { body(); } catch (error) { lines.push(error.name + ": " + error.message); }
    };
    const measure = () => {
      const { x, y, width, height } = box.getBoundingClientRect();
      const hits = [[30, 30], [70, 70], [110, 60], [10, 10], [200, 50], [200, 300]].map(([left, top]) => document.elementFromPoint(left, top)?.id || "page");
      lines.push({
        box: [x, y, width, height].join(" "),
        states: [":modal", ":popover-open", "[open]"].filter((selector) => box.matches(selector)).join(" "),
        display: box.isConnected ? getComputedStyle(box).display : null,
        hits: hits.join(" "),
        focused: document.activeElement?.id || "page",
      });
    };
    outside.focus();
    ${open};
    await new Promise((resolve) => setTimeout(resolve, 50));
    lines.length = 0;
    measure();
    attempt(() => {
      ${change};
    });
    measure();
    await new Promise((resolve) => setTimeout(resolve, 50));
    outside.focus();
    measure();
  })()`;
}

type Line = string | Record<string, string | null>;

function settledLines(report: unknown): Array<Line> {
  const lines = JSON.parse(String(report)) as Array<Line>;
  return [
    ...lines.filter((line) => typeof line !== "string"),
    ...lines.filter((line) => typeof line === "string").toSorted(),
  ];
}

const pause = async (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 50));

async function both(source: string): Promise<[unknown, unknown]> {
  await page.goto(URL_);
  const expected: unknown = await page.evaluate(source);
  const app = launch(() => {}, { url: URL_ });
  try {
    return [evaluate(source), expected];
  } finally {
    await app.destroy();
  }
}

it("keeps a dialog and a popover above a z-index of 2147483647", async () => {
  const [hits, expected] = await both(`(() => {
    document.body.innerHTML = "<div id=under></div><div id=over></div><dialog id=dialog></dialog><div id=popover popover=manual></div>";
    const place = (id, css) => {
      const box = document.getElementById(id);
      box.style.cssText = "position: fixed; margin: 0; padding: 0; border: 0; " + css;
      return box;
    };
    place("over", "inset: 0").style.zIndex = "2147483646";
    place("under", "inset: 0; right: 50%").style.zIndex = "2147483647";
    const dialog = place("dialog", "left: 0; top: 0; width: 100px; height: 100px");
    const popover = place("popover", "left: 0; top: 200px; width: 100px; height: 100px");
    const hits = () => [[50, 50], [50, 250], [50, 400], [300, 400]].map(([x, y]) => document.elementFromPoint(x, y).id);
    popover.showPopover();
    const shown = hits();
    dialog.showModal();
    return JSON.stringify([shown, hits()]);
  })()`);
  expect(hits).toBe(expected);
});

it("keeps every digit of a large z-index", async () => {
  const [values, expected] = await both(`(() => {
    const box = document.createElement("div");
    document.body.append(box);
    const values = [];
    for (const value of ["5", "+7", "-3", "16777217", "2147483645", "2147483647", "99999999999", "-99999999999", "1.5"]) {
      for (const write of [
        () => { box.style.zIndex = value; },
        () => { box.style.cssText = "z-index: " + value; },
        () => { box.setAttribute("style", "z-index: " + value); },
        () => { box.style.order = value; },
      ]) {
        box.removeAttribute("style");
        write();
        values.push([box.style.zIndex, box.style.order, getComputedStyle(box).zIndex].join(" "));
      }
    }
    return JSON.stringify(values);
  })()`);
  expect(values).toBe(expected);
});

for (const [name, open] of Object.entries(OPEN)) {
  const changes = Object.entries(
    name.startsWith("a dialog") ? CHANGES : { ...CHANGES, ...DETAILS },
  );
  describe(name, () => {
    it.for(changes)("%s", async ([, change]) => {
      const source = program(open, change);
      await page.goto(URL_);
      await page.evaluate(source);
      await page.keyboard.press("Escape");
      await pause();
      const expected = settledLines(await page.evaluate("report()"));
      const app = launch(() => {}, { url: URL_ });
      try {
        await evaluate(source);
        app.press(document.activeElement ?? document.body, "Escape");
        await pause();
        expect(settledLines(evaluate("report()"))).toEqual(expected);
      } finally {
        await app.destroy();
      }
    });
  });
}
