import type { Server } from "node:http";
import { HeadlessHost } from "@nativium/core/internal/dev";
import { nativium } from "@nativium/vite";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { afterAll, expect, it, vi } from "vitest";
import { bundleApp } from "nativium/internal/build";
import { bundleOnVm, hasVm } from "./frameworks/vm.ts";

const root = fileURLToPath(new URL("fixtures/imported-css", import.meta.url));

const PROBE = String.raw`JSON.stringify({
  head: [...document.head.children]
    .filter((element) => element.localName === "style" || element.localName === "link")
    .map((element) => [element.localName, ...[...element.attributes].map(({ name, value }) => name + "=" + value.replace(/\/assets\/[^/]+\.css$/, "/assets/*.css"))]),
  sheets: [...document.styleSheets].map((sheet) => [
    sheet.ownerNode.localName,
    sheet.href == null ? null : sheet.href.slice(location.origin.length).replace(/\/assets\/[^/]+\.css$/, "/assets/*.css"),
    [...sheet.cssRules].map((rule) => rule.cssText),
  ]),
  first: getComputedStyle(document.querySelector(".first")).color,
  second: getComputedStyle(document.querySelector(".second")).color,
  named: ["#third", "#dash"].map((selector) => {
    const element = document.querySelector(selector);
    const { color, fontWeight } = getComputedStyle(element);
    return [element.className, color, fontWeight];
  }),
  edited: globalThis.edited,
})`;

const NAMED = [
  [expect.stringMatching(/^_third_\S+ _base_\S+$/), "rgb(1, 2, 3)", "700"],
  [expect.stringMatching(/^_with-dash_\S+$/), "rgb(4, 5, 6)", "400"],
];

const REMOVAL = `JSON.stringify((() => {
  const color = (selector) => getComputedStyle(document.querySelector(selector)).color;
  const out = [];
  const last = [...document.styleSheets].at(-1);
  last.disabled = true;
  out.push(color(".first"), color(".second"), document.styleSheets.length);
  last.disabled = false;
  out.push(color(".first"), color(".second"));
  last.ownerNode.remove();
  out.push(color(".first"), color(".second"), document.styleSheets.length);
  for (const element of document.head.querySelectorAll("style, link")) element.remove();
  out.push(color(".first"), color(".second"), document.styleSheets.length);
  return out;
})())`;

const server = await createServer({
  root,
  configFile: false,
  mode: "development",
  logLevel: "error",
  plugins: [nativium({ entry: "/main.js" })],
  server: { port: 0 },
});
await server.listen();
const url = server.resolvedUrls?.local[0] ?? "";
const browser = await chromium.launch();
const out = mkdtempSync(path.join(tmpdir(), "sn-imported-css-"));
const built = bundleApp(root, { outDir: out, hasBytecode: false });

afterAll(async () => {
  await browser.close();
  await server.close();
  rmSync(out, { recursive: true, force: true });
}, 60_000);

async function serve(directory: string): Promise<Server> {
  const files = createHttpServer((request, response) => {
    const pathname = new URL(request.url ?? "/", "http://localhost").pathname;
    const file = path.join(
      directory,
      pathname.endsWith("/") ? `${pathname}index.html` : pathname,
    );
    if (existsSync(file) && statSync(file).isFile()) {
      if (file.endsWith(".html"))
        response.setHeader("content-type", "text/html");
      if (file.endsWith(".js"))
        response.setHeader("content-type", "text/javascript");
      if (file.endsWith(".css")) response.setHeader("content-type", "text/css");
      response.end(readFileSync(file));
      return;
    }
    response.statusCode = 404;
    response.end();
  });
  await new Promise<void>((resolve) => files.listen(0, resolve));
  return files;
}

function origin(files: Server): string {
  const address = files.address();
  const port =
    typeof address === "object" && address != null ? address.port : 0;
  return `http://localhost:${port}/`;
}

async function inChromium(page: string): Promise<[unknown, unknown]> {
  const tab = await browser.newPage();
  try {
    await tab.goto(page);
    await tab.waitForFunction("globalThis.ready === true");
    return [
      JSON.parse(String(await tab.evaluate(PROBE))),
      JSON.parse(String(await tab.evaluate(REMOVAL))),
    ];
  } finally {
    await tab.close();
  }
}

async function inHost(host: HeadlessHost): Promise<unknown> {
  try {
    await host.start();
    await vi.waitFor(
      () => {
        expect(host.evaluate("globalThis.ready")).toBe(true);
      },
      { timeout: 60_000, interval: 25 },
    );
    const probed: unknown = JSON.parse(String(host.evaluate(PROBE)));
    return [probed, JSON.parse(String(host.evaluate(REMOVAL)))];
  } finally {
    host.close();
  }
}

it("puts CSS that the app's JS imports into the head as style elements, in development", async () => {
  const chromiumResult = await inChromium(url);
  expect(chromiumResult[0]).toMatchObject({
    head: [
      ["style"],
      [
        "style",
        "type=text/css",
        `data-vite-dev-id=${root.replaceAll("\\", "/")}/names.module.css`,
      ],
      [
        "style",
        "type=text/css",
        `data-vite-dev-id=${root.replaceAll("\\", "/")}/first.css`,
      ],
      [
        "style",
        "type=text/css",
        `data-vite-dev-id=${root.replaceAll("\\", "/")}/second.css`,
      ],
    ],
    first: "rgb(18, 52, 86)",
    second: "rgb(101, 67, 33)",
    named: NAMED,
    edited: ["3px", "7px"],
  });
  expect(chromiumResult[1]).toEqual([
    "rgb(18, 52, 86)",
    "rgb(0, 0, 0)",
    4,
    "rgb(18, 52, 86)",
    "rgb(101, 67, 33)",
    "rgb(18, 52, 86)",
    "rgb(0, 0, 0)",
    3,
    "rgb(0, 0, 0)",
    "rgb(0, 0, 0)",
    0,
  ]);
  expect(await inHost(new HeadlessHost(url))).toEqual(chromiumResult);
}, 120_000);

it("links the CSS that the app's JS imports from the head of a release build", async () => {
  const { bundle } = await built;
  const web = await serve(path.join(out, "web"));
  const native = await serve(bundle);
  try {
    const chromiumResult = await inChromium(origin(web));
    expect(chromiumResult[0]).toMatchObject({
      head: [
        ["style"],
        ["link", "rel=stylesheet", "crossorigin=", "href=/assets/*.css"],
      ],
      sheets: [
        ["style", null, expect.any(Array)],
        ["link", "/assets/*.css", expect.any(Array)],
      ],
      named: NAMED,
      edited: ["3px", "7px"],
    });
    expect(chromiumResult[1]).toEqual([
      "rgb(17, 17, 17)",
      "rgb(0, 0, 0)",
      2,
      "rgb(18, 52, 86)",
      "rgb(101, 67, 33)",
      "rgb(17, 17, 17)",
      "rgb(0, 0, 0)",
      1,
      "rgb(0, 0, 0)",
      "rgb(0, 0, 0)",
      0,
    ]);
    expect(
      await inHost(
        new HeadlessHost(origin(native), {
          script: path.join(bundle, "main.js"),
        }),
      ),
    ).toEqual(chromiumResult);
    const sheets = readdirSync(path.join(bundle, "assets")).filter((file) =>
      file.endsWith(".css"),
    );
    expect(sheets).toHaveLength(1);
    expect(
      readFileSync(path.join(bundle, "assets", sheets[0] ?? ""), "utf8"),
    ).toMatch(/\.first[\s\S]*\.second/);
  } finally {
    web.close();
    native.close();
  }
}, 300_000);

(hasVm ? it : it.skip)(
  "runs that release build on the Hermes VM with the linked sheet",
  async () => {
    await built;
    const lines = await bundleOnVm(out);
    expect(
      lines.filter((line) => /^(?:Uncaught|console\.error)/.test(line)),
      lines.join("\n"),
    ).toEqual([]);
    expect(
      lines.find((line) => line.includes(".second")),
      lines.join("\n"),
    ).toMatch(/^vm sheet .*\.first[\s\S]*\.second\s*\{/);
  },
  300_000,
);
