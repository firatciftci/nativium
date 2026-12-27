import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";
import { installLoadFrame } from "./fixtures/frame-load.ts";

const PAGES: Record<string, string> = {
  open: `<div><template shadowrootmode="open"><p>inside</p><slot></slot></template>light</div>`,
  closed: `<div><template shadowrootmode="closed"><p>inside</p></template>light</div>`,
  nested: `<div><template shadowrootmode="open"><section><template shadowrootmode="open">deep</template></section></template></div>`,
  "a second template": `<div><template shadowrootmode="open">one</template><template shadowrootmode="open">two</template></div>`,
  "a template without a mode": `<div><template><p>inside</p></template></div>`,
  "a script that reads it": `<div><template shadowrootmode="open">inside</template></div><script>document.body.append(document.querySelector("div").shadowRoot?.textContent ?? "none")</script>`,
};

const browser = await chromium.connect(inject("chromium"));
installLoadFrame();

afterAll(async () => {
  await browser.close();
});

async function shown(markup: string): Promise<string> {
  const frame = document.createElement("iframe");
  frame.srcdoc = markup;
  await loadFrame(frame, () => {
    document.body.append(frame);
  });
  const describe = (parent: ParentNode): string =>
    [...parent.childNodes]
      .map((node) => {
        if (!("localName" in node)) return node.textContent;
        const element = node as Element;
        const root = element.shadowRoot;
        const inner = `${root == null ? "" : `#${root.mode}(${describe(root)})`}${describe(element)}`;
        return element.localName === "script"
          ? ""
          : `${element.localName}(${inner})`;
      })
      .join("");
  return describe(frame.contentDocument?.body ?? document.createElement("p"));
}

it.for(Object.entries(PAGES))(
  "builds the shadow roots that a frame's page declares as Chromium does: %s",
  async ([, markup]) => {
    const page = await browser.newPage();
    await page.evaluate(installLoadFrame);
    const theirs = await page.evaluate(shown, markup);
    await page.close();
    const app = launch(Counter);
    try {
      expect(await shown(markup)).toBe(theirs);
    } finally {
      await app.destroy();
    }
  },
);
