import { installWindow } from "@nativium/core/headless";
import { nativeHost } from "@nativium/core/internal/renderer";
import { afterAll, describe, expect, it } from "vitest";
import { fixtureNames } from "#fixtures";
import {
  ORACLE_TIMEOUT,
  renderFixture,
  startOracle,
  withClipboard,
} from "./harness.ts";

installWindow();

const oracle = await startOracle({ hasOwnBrowser: true });
const { page } = oracle;
await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);

afterAll(async () => {
  await oracle.close();
});

type Helpers = {
  outcome: (run: () => unknown) => Promise<unknown>;
  one: (items: Record<string, string | Blob>) => Array<ClipboardItem>;
  read: (formats: unknown) => Promise<Array<ClipboardItem>>;
};

type Probe = (helpers: Helpers) => Promise<unknown>;

async function outcome(run: () => unknown): Promise<unknown> {
  try {
    return await run();
  } catch (error) {
    return error instanceof Error ? `${error.name}: ${error.message}` : "?";
  }
}

function one(items: Record<string, string | Blob>): Array<ClipboardItem> {
  return [new ClipboardItem(items)];
}

async function read(formats: unknown): Promise<Array<ClipboardItem>> {
  const reader: (formats: unknown) => Promise<Array<ClipboardItem>> =
    navigator.clipboard.read.bind(navigator.clipboard);
  return reader(formats);
}

const HELPERS = `{ outcome: ${outcome.toString()}, one: ${one.toString()}, read: ${read.toString()} }`;

const PROBES: Record<string, Probe> = {
  "ClipboardItem and its errors": async ({ outcome }) => {
    const item = new ClipboardItem({
      "text/plain": "a",
      "text/html": new Blob(["<b>x</b>"], { type: "text/html" }),
    });
    const typed = await item.getType("text/plain");
    return [
      [
        "text/plain",
        "text/html",
        "image/png",
        "image/svg+xml",
        "image/jpeg",
        "text/uri-list",
        "web text/custom",
        "web ",
        "TEXT/PLAIN",
        "",
      ].map((type) => ClipboardItem.supports(type)),
      item.types,
      Object.prototype.toString.call(item),
      [typed.type, typed.size],
      await outcome(() => new ClipboardItem({})),
      await outcome(async () => item.getType("image/png")),
      await outcome(async () => {
        const numeric = new ClipboardItem(
          JSON.parse('{ "text/plain": 5 }') as Record<string, string>,
        );
        const blob = await numeric.getType("text/plain");
        return blob.text();
      }),
    ];
  },
  "write and read errors": async ({ outcome, one, read }) => {
    const { clipboard } = navigator;
    return [
      await outcome(async () =>
        clipboard.write([
          new ClipboardItem({ "text/plain": "a" }),
          new ClipboardItem({ "text/plain": "b" }),
        ]),
      ),
      await outcome(async () =>
        clipboard.write(one({ "application/json": "{}" })),
      ),
      await outcome(async () =>
        clipboard.write(
          one({ "image/png": new Blob(["x"], { type: "image/png" }) }),
        ),
      ),
      await outcome(async () =>
        clipboard.write(
          one({ "text/plain": new Blob(["x"], { type: "text/html" }) }),
        ),
      ),
      await outcome(async () =>
        clipboard.write(JSON.parse('"x"') as Array<ClipboardItem>),
      ),
      await outcome(async () => read({ unsanitized: ["text/plain"] })),
      await outcome(async () => read(5)),
      await outcome(async () => {
        await clipboard.writeText("kept");
        await clipboard.write([]);
        const items = await clipboard.read();
        return items.map((item) => item.types);
      }),
      await outcome(async () => {
        await clipboard.writeText("");
        const items = await clipboard.read();
        return items.map((item) => item.types);
      }),
      await outcome(async () => {
        await clipboard.writeText("a\r\nb");
        return clipboard.readText();
      }),
      await outcome(async () => {
        await clipboard.write(one({ "text/html": "<b>x</b>" }));
        const text = await clipboard.readText();
        const items = await clipboard.read();
        return [text, items.map((item) => item.types)];
      }),
    ];
  },
  "HTML is sanitized on read": async ({ read }) => {
    const results: Array<unknown> = [];
    for (const markup of [
      '<p style="color:red" onclick="x()">rich<script>bad()</script></p>',
      '<img src="x.png" onerror="bad()">',
      '<a href="javascript:bad()">l</a><a href="/rel">r</a>',
      "<!--c--><b>b</b>",
      '<iframe src="https://x.test"></iframe><form action="/x"><input name=a></form>',
      '<html><head><meta charset="utf-8"><title>t</title></head><body><p>x</p></body></html>',
      '<svg><script>bad()</script><circle r="1" onload="bad()"/></svg>',
      "plain & <text",
      "<table><tr><td>c</td></tr></table>",
      '<base href="https://other.test/"><a href="y">y</a>',
      '<object data="x"></object><embed src="y"><noscript>n</noscript>',
      "<p hidden>h</p><template><b>t</b></template>",
      '<p data="x" src="x" href="x" action="x" cite="x" poster="x" background="x" longdesc="x">p</p><object data="o" codebase="c" classid="ci"></object><img src="i" longdesc="l" usemap="#m" srcset="s 1x"><video poster="v" src="vs"></video><blockquote cite="q"></blockquote><q cite="qq"></q><ins cite="in"></ins><button formaction="f"></button><input src="is" formaction="if"><table background="t"><tr><td background="td"></td></tr></table><link href="lk"><iframe src="fr" longdesc="fl"></iframe><frame src="fs"><svg><a href="sa"></a><image xlink:href="si" href="sh"/><use href="su"/></svg><area href="ar"><source src="so" srcset="ss"><track src="tr"><audio src="au"></audio><form action="fa"></form><a ping="pi" href="ah"></a><img lowsrc="lo" dynsrc="dy">',
      '<body background="bb"><math href="mh"><mi href="mi">x</mi></math></body>',
      "<style>p{color:red}</style><p>a</p>",
      '<style>.b{font-weight:bold}</style><div class="b">x <span style="color:blue">y</span></div>',
      '<link rel="stylesheet" href="s.css"><p style="margin:0">z</p>',
    ]) {
      await navigator.clipboard.write([
        new ClipboardItem({ "text/plain": "p", "text/html": markup }),
      ]);
      const [item] = await navigator.clipboard.read();
      const [raw] = await read({ unsanitized: ["text/html"] });
      const sanitized = await item?.getType("text/html");
      const unsanitized = await raw?.getType("text/html");
      results.push(
        [await sanitized?.text(), await unsanitized?.text()].map((text) =>
          text?.replaceAll(location.origin, "ORIGIN"),
        ),
      );
    }
    return results;
  },
};

const FIXTURE = fixtureNames[0] ?? "";

async function chromium(probe: Probe): Promise<unknown> {
  await page.bringToFront();
  return withClipboard(async () =>
    page.evaluate(`(${probe.toString()})(${HELPERS})`),
  );
}

async function headless(probe: Probe): Promise<unknown> {
  const app = await renderFixture(FIXTURE, { viewport: oracle.viewport });
  const host = nativeHost();
  if (host != null) host.url = "http://localhost:5173/";
  installWindow();
  app.settle();
  const result = await probe({ outcome, one, read });
  await app.destroy();
  return result;
}

describe("the async Clipboard API matches Chromium", () => {
  for (const [name, probe] of Object.entries(PROBES))
    it(
      name,
      async () => {
        const ours = await headless(probe);
        const theirs = await chromium(probe);
        expect(ours).toEqual(theirs);
      },
      ORACLE_TIMEOUT,
    );
});
