import type { Browser, Page } from "playwright-core";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { chromium } from "playwright-core";

export const WEBRTC_WPT_ROOT =
  process.env.SN_WEBRTC_WPT ??
  path.join(os.homedir(), ".cache/nativium/wpt-src/wpt-webrtc");
const CASE_FOLDERS = [
  "webrtc",
  "webrtc-encoded-transform",
  "mediacapture-streams",
];
export const WEBRTC_WPT_FOLDERS = [...CASE_FOLDERS, "resources", "common"];
export const WEBRTC_SUBSET: Array<string> = JSON.parse(
  readFileSync(
    path.join(import.meta.dirname, "fixtures/webrtc-wpt-subset.json"),
    "utf8",
  ),
) as Array<string>;
const TIMEOUT = 20_000;

export function hasWebRTCWpt(): boolean {
  return existsSync(path.join(WEBRTC_WPT_ROOT, "webrtc"));
}

export function webrtcCases(): Array<string> {
  const names: Array<string> = [];
  for (const folder of CASE_FOLDERS) {
    const files = readdirSync(path.join(WEBRTC_WPT_ROOT, folder));
    for (const name of files)
      if (name.endsWith(".html") && !name.includes("worker"))
        names.push(`${folder}/${name}`);
  }
  return names.toSorted((first, second) => first.localeCompare(second));
}

function resolve(root: string, from: string, target: string): string {
  return target.startsWith("/")
    ? path.join(root, target)
    : path.resolve(path.dirname(from), target);
}

export function webrtcBundle(name: string, root = WEBRTC_WPT_ROOT): string {
  const file = path.join(root, name);
  const html = readFileSync(file, "utf8");
  const scripts: Array<string> = [];
  const tags = html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi);
  for (const [, attributes = "", inline = ""] of tags) {
    const source = /src=["']?([^"'\s>]+)/i.exec(attributes)?.[1];
    if (source == null) scripts.push(inline);
    else if (!source.endsWith("testharnessreport.js"))
      scripts.push(readFileSync(resolve(root, file, source), "utf8"));
  }
  const [harness = "", ...rest] = scripts;
  const markup = html
    .replaceAll(/<(script|title)[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replaceAll(/<!doctype[^>]*>|<\/?(?:html|head|body|meta)[^>]*>/gi, "");
  return `(async () => {
document.body.innerHTML = ${JSON.stringify(markup)};
${harness}
setup({ explicit_done: true, output: false, explicit_timeout: true });
const __finished = new Promise((resolve) => {
  add_completion_callback((tests, status) => {
    resolve({ status: status.status, tests: tests.map((test) => [test.name, test.status, test.message]) });
  });
});
${rest.join("\n")}
done();
window.dispatchEvent(new Event("load"));
return Promise.race([
  __finished,
  new Promise((resolve) => setTimeout(() => resolve({ status: "timeout", tests: [] }), ${TIMEOUT})),
]);
})()`;
}

export async function webrtcPage(
  browser: Browser,
  context: Parameters<Browser["newPage"]>[0],
): Promise<Page> {
  const page = await browser.newPage(context);
  await page.route("https://localhost/", async (route) =>
    route.fulfill({
      body: "<!doctype html><html><body></body></html>",
      contentType: "text/html",
    }),
  );
  await page.goto("https://localhost/");
  return page;
}

export async function webrtcBrowser(args: Array<string>): Promise<Browser> {
  return chromium.launch({
    args: [
      ...args,
      "--disable-features=WebRtcHideLocalIpsWithMdns",
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
    ],
  });
}
