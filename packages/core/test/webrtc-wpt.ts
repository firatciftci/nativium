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
const SUBSET = JSON.parse(
  readFileSync(
    path.join(import.meta.dirname, "fixtures/webrtc-wpt-subset.json"),
    "utf8",
  ),
) as Array<string>;
const isEncoded = (name: string): boolean =>
  name.startsWith("webrtc-encoded-transform/");
export const WEBRTC_SUBSET = SUBSET.filter((name) => !isEncoded(name));
export const WEBRTC_ENCODED = SUBSET.filter((name) => isEncoded(name));
const TIMEOUT = 20_000;
const DIFFERENT = new Set([
  "Receiver and sender read/write frames (inplace, audio).",
  "Receiver and sender read/write frames (detach, audio).",
  "Receiver and sender read/write frames (overwrite, audio).",
  "Receiver and sender read/write frames (clone-frame, audio).",
  "Receiver and sender read/write frames (inplace, video).",
  "Receiver and sender read/write frames (detach, video).",
  "Receiver and sender read/write frames (overwrite, video).",
  "Receiver and sender read/write frames (clone-frame, video).",
  "video metadata: captureTime",
  "video passes through untransformed once the sender transform is cleared",
  "RTCEncodedVideoFrame clone works with buffer from a different window",
  "RTCEncodedVideoFrame copy c'tor works with buffer from a different window",
  "RTCEncodedAudioFrame clone works with buffer from a different window",
  "RTCEncodedAudioFrame copy c'tor works with buffer from a different window",
  "getSettings() of an ended camera track only exposes inherent properties",
  "getSettings() of an ended microphone track only exposes inherent properties",
  "getSettings() of an ended WebAudio track only exposes inherent properties",
]);

export function isKnownDifference(line: string): boolean {
  return [...DIFFERENT].some((known) => line.startsWith(`${known}: `));
}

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

export function webrtcBundle(
  name: string,
  root = WEBRTC_WPT_ROOT,
  timeout = TIMEOUT,
): string {
  const file = path.join(root, name);
  const html = readFileSync(file, "utf8");
  const scripts: Array<string> = [];
  const sources: Array<string> = [];
  const tags = html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi);
  for (const [, attributes = "", inline = ""] of tags) {
    const source = /src\s*=\s*["']?([^"'\s>]+)/i.exec(attributes)?.[1];
    if (source != null) sources.push(source);
    if (source == null) scripts.push(inline);
    else if (!source.endsWith("testharnessreport.js"))
      scripts.push(readFileSync(resolve(root, file, source), "utf8"));
    if (source?.endsWith("/testdriver.js") === true)
      scripts.push(
        "window.test_driver_internal.set_permission = async () => {};",
      );
  }
  const [harness = "", ...rest] = scripts;
  const folder = path.dirname(file);
  const workers: Record<string, string> = {};
  for (const entry of readdirSync(folder))
    if (
      entry.endsWith(".js") &&
      html.includes(entry) &&
      sources.every((source) => !source.endsWith(entry))
    )
      workers[entry] = readFileSync(path.join(folder, entry), "utf8");
  const wrapped: Array<[string, string]> = isEncoded(name)
    ? [
        ["Worker", "terminate"],
        ["RTCPeerConnection", "close"],
      ]
    : Object.keys(workers).length > 0
      ? [["Worker", "terminate"]]
      : [];
  const shim = `const __made = [];
const __restore = [];
const __sources = ${JSON.stringify(workers)};
for (const [name, close] of ${JSON.stringify(wrapped)}) {
  const Base = window[name];
  if (typeof Base !== "function") continue;
  window[name] = { [name]: class extends Base {
    constructor(first, ...rest) {
      const source = name === "Worker" ? __sources[String(first)] : null;
      super(source == null ? first : URL.createObjectURL(new Blob([source], { type: "text/javascript" })), ...rest);
      __made.push(() => this[close]());
    }
  } }[name];
  __restore.push(() => { window[name] = Base; });
}`;
  const markup = html
    .replaceAll(/<(script|title)[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replaceAll(/<!doctype[^>]*>|<\/?(?:html|head|body|meta)[^>]*>/gi, "");
  return `(async () => {
"show source";
document.title = "";
document.body.innerHTML = ${JSON.stringify(markup)};
${harness}
${shim}
setup({ explicit_done: true, output: false, explicit_timeout: true });
const __results = [];
add_result_callback((test) => __results.push([test.name, test.status, test.message]));
const __finished = new Promise((resolve) => {
  add_completion_callback((tests, status) => {
    resolve({ status: status.status, tests: tests.map((test) => [test.name, test.status, test.message]) });
  });
});
${rest.join("\n")}
done();
window.dispatchEvent(new Event("load"));
const __result = await Promise.race([
  __finished,
  new Promise((resolve) => setTimeout(() => resolve({ status: "timeout", tests: __results }), ${timeout})),
]);
for (const restore of __restore) restore();
for (const close of __made) close();
return __result;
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
