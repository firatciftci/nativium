import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

const origins: Array<string> = [];
const asked: Array<string> = [];

const SHEETS: Record<string, string> = {
  "/deep/a/style.css": `@import "../b/inner.css";
@import url("/redirect?to=/moved/d/import.css") screen;
.linked { background-image: url(pic.png); }
.rooted { background-image: url("/pic.png"); }
.set { background-image: image-set("one.png" 1x, "two.png" 2x); }`,
  "/deep/b/inner.css": `@import url("nested/last.css") layer(last);
.imported { background-image: url(pic.png); }`,
  "/deep/b/nested/last.css": ".nested { background-image: url(../pic.png); }",
  "/moved/d/import.css": `@import "beside.css";
.redirected-import { background-image: url(pic.png); }`,
  "/moved/d/beside.css": ".beside-import { background-image: url(pic.png); }",
  "/moved/c/style.css": `@import "beside.css";
.redirected { background-image: url(pic.png); }`,
  "/moved/c/beside.css": ".beside { background-image: url(pic.png); }",
  "/cross/style.css": `@import "inner/last.css";
.cross { background-image: url(pic.png); }`,
  "/cross/inner/last.css": ".cross-import { background-image: url(pic.png); }",
  "/shadow/style.css": ".shadow { background-image: url(pic.png); }",
};

const servers = Array.from({ length: 2 }, () =>
  createServer((request, response) => {
    const { pathname, searchParams } = new URL(
      request.url ?? "/",
      "http://localhost",
    );
    asked.push(pathname);
    response.setHeader("access-control-allow-origin", "*");
    if (pathname === "/redirect") {
      response.writeHead(302, { location: searchParams.get("to") ?? "" });
      response.end();
      return;
    }
    const sheet = SHEETS[pathname];
    response.setHeader(
      "content-type",
      sheet == null ? "text/html" : "text/css",
    );
    response.end(sheet ?? "<!doctype html>");
  }),
);
for (const server of servers)
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
for (const server of servers)
  origins.push(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);

afterAll(() => {
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
});

async function probe(other: string): Promise<Record<string, unknown>> {
  const loading: Array<Promise<HTMLLinkElement | HTMLStyleElement>> = [];
  const added = <T extends HTMLLinkElement | HTMLStyleElement>(
    element: T,
    parent: ParentNode,
  ): T => {
    loading.push(
      new Promise((resolve, reject) => {
        element.addEventListener("load", () => resolve(element));
        element.addEventListener("error", () =>
          reject(new Error(element.outerHTML)),
        );
      }),
    );
    parent.append(element);
    return element;
  };
  const link = (href: string, parent: ParentNode = document.head) => {
    const element = document.createElement("link");
    element.rel = "stylesheet";
    element.href = href;
    return added(element, parent);
  };
  const boxes = (names: Array<string>, parent: ParentNode) =>
    names.map((name) => {
      const box = document.createElement("div");
      box.className = name;
      parent.append(box);
      return box;
    });
  const host = document.createElement("div");
  document.body.append(host);
  const shadow = host.attachShadow({ mode: "open" });
  const linked = link("/deep/a/style.css");
  const links = [
    linked,
    link("/redirect?to=/moved/c/style.css"),
    link(`${other}/cross/style.css`),
    link("/shadow/style.css", shadow),
    link("data:text/css,.data { background-image: url(pic.png); }"),
  ];
  const style = document.createElement("style");
  style.textContent = `@import "/deep/b/nested/last.css";
.inline { background-image: url(pic.png); }`;
  added(style, document.head);
  const adopted = new CSSStyleSheet();
  adopted.replaceSync(".adopted { background-image: url(pic.png); }");
  document.adoptedStyleSheets = [adopted];
  await Promise.all(loading);
  linked.sheet?.insertRule(
    ".inserted { background-image: url(pic.png); }",
    linked.sheet.cssRules.length,
  );
  const images: Record<string, string> = {};
  for (const box of [
    ...boxes(
      [
        "linked",
        "rooted",
        "set",
        "imported",
        "nested",
        "redirected-import",
        "beside-import",
        "redirected",
        "beside",
        "cross",
        "cross-import",
        "inline",
        "adopted",
        "inserted",
        "data",
      ],
      document.body,
    ),
    ...boxes(["shadow"], shadow),
  ])
    images[box.className] = (
      getComputedStyle(box).backgroundImage.match(/url\("[^"]*"\)/g) ?? []
    ).join(" ");
  return { images, addresses: links.map(({ sheet }) => sheet?.href) };
}

it("resolves the addresses in a sheet that loads while the app runs against the sheet's own, as Chromium does", async () => {
  const [own = "", other = ""] = origins;
  const browser = await chromium.connect(inject("chromium"));
  const page = await browser.newPage();
  await page.goto(`${own}/page/start.html`);
  const expected = await page.evaluate(probe, other);
  await browser.close();
  asked.length = 0;
  const app = launch(Counter, { url: `${own}/page/start.html` });
  try {
    const found = await probe(other);
    expect(
      asked.filter((path) => Object.hasOwn(SHEETS, path)).toSorted(),
    ).toEqual(Object.keys(SHEETS).toSorted());
    expect(found).toEqual(expected);
    expect(found.images).toMatchObject({
      linked: `url("${own}/deep/a/pic.png")`,
      imported: `url("${own}/deep/b/pic.png")`,
      redirected: `url("${own}/moved/c/pic.png")`,
      cross: `url("${other}/cross/pic.png")`,
      inline: `url("${own}/page/pic.png")`,
      adopted: `url("${own}/page/pic.png")`,
    });
  } finally {
    await app.destroy();
  }
}, 60_000);
