import type { AddressInfo } from "node:net";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import * as webaudio from "#web/parts/webaudio";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

type Policy = { name: string; policy: string; report?: string; nonce?: string };
type Page = { policy: string; report: string; html: string };

const CSP = "content-security-policy";
const SHARED = "/shared.js";
const pages = new Map<string, Page>();
const urls: Array<string> = [];
const asked: Array<string> = [];

function typeOf(pathname: string): string {
  if (pathname === "/case") return "text/html";
  if (pathname.endsWith(".json")) return "application/json";
  return pathname.endsWith(".css") ? "text/css" : "text/javascript";
}

function contentOf(pathname: string): string {
  if (pathname.endsWith(".json")) return "{}";
  return pathname.endsWith(".css") ? "p {}" : "export default 1;";
}

const servers = [0, 1].map((index) =>
  createServer((request, response) => {
    const { pathname, searchParams } = new URL(
      request.url ?? "/",
      "http://host",
    );
    if (index === 1) asked.push(searchParams.get("id") ?? pathname);
    response.setHeader("access-control-allow-origin", "*");
    response.setHeader("cache-control", "no-store");
    response.setHeader("content-type", typeOf(pathname));
    const target = searchParams.get("to");
    if (target != null) response.writeHead(302, { location: target });
    if (pathname === "/missing.js") response.writeHead(404);
    const page = pages.get(searchParams.get("name") ?? "");
    if (page != null && page.policy !== "")
      response.setHeader(CSP, page.policy);
    if (page != null && page.report !== "")
      response.setHeader(`${CSP}-report-only`, page.report);
    response.end(page?.html ?? searchParams.get("body") ?? contentOf(pathname));
  }),
);
for (const server of servers) {
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  urls.push(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
}
const [origin = "", other = ""] = urls;
const browser = await chromium.connect(inject("chromium"));

afterAll(async () => {
  await browser.close();
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
});

const THERE = `${other}/s.js?id=ID`;
const JSON_THERE = `${other}/s.json?id=ID`;
const CSS_THERE = `${other}/s.css?id=ID`;
const OWN = `${origin}/own.js`;
const REDIRECT = `${origin}/to.js?to=${encodeURIComponent(THERE)}`;
const RAN = 'note("ran")';

function own(body: string): string {
  return `${origin}/x.js?body=${encodeURIComponent(body)}`;
}

function dynamic(url: string, type = ""): string {
  const options = type === "" ? "" : `, { with: { type: "${type}" } }`;
  return `import("${url}"${options}).then(() => ${RAN}, (error) => note(error.name + " " + error.message))`;
}

function classic(body: string) {
  return (nonce: string): string => `<script${nonce}>${body}</script>`;
}

function module(body: string) {
  return (nonce: string): string =>
    `<script type="module"${nonce}>${body}</script>`;
}

function external(type: string, url: string) {
  return (nonce: string): string =>
    `<script${type}${nonce} src="${url}"></script>`;
}

function added(type: string, source: string): (nonce: string) => string {
  return classic(
    `const script = document.createElement("script"); script.type = "${type}"; ${source}; document.head.append(script)`,
  );
}

function worker(
  body: string,
  type = "module",
  isBlob = true,
): (nonce: string) => string {
  const url = isBlob
    ? `URL.createObjectURL(new Blob([${JSON.stringify(body)}], { type: "text/javascript" }))`
    : JSON.stringify(own(body));
  return classic(
    `const worker = new Worker(${url}, { type: "${type}" }); worker.onmessage = (event) => note(event.data); worker.onerror = () => note("worker error")`,
  );
}

function dataURL(body: string): string {
  return `data:text/javascript,${encodeURIComponent(body)}`;
}

function dataWorker(body: string, type = "module"): (nonce: string) => string {
  return classic(
    `const worker = new Worker(${JSON.stringify(dataURL(body))}, { type: "${type}" }); worker.onmessage = (event) => note(event.data); worker.onerror = () => note("worker error")`,
  );
}

function nested(body: string): string {
  return `const worker = new Worker(${JSON.stringify(dataURL(body))}, { type: "module" }); worker.onmessage = (event) => postMessage(event.data); worker.onerror = () => postMessage("inner error")`;
}

const POST = 'postMessage("ran")';
const POST_DYNAMIC = `import("${THERE}").then(() => ${POST}, (error) => postMessage(error.name))`;

function imported(url: string): string {
  return `try { importScripts("${url}"); ${POST} } catch (error) { postMessage(error.name) }`;
}

const CASES: Record<string, (nonce: string) => string> = {
  "a module's import": module(`import "${THERE}"; ${RAN}`),
  "an import two modules down": external(
    ' type="module"',
    own(`import "${own(`import "${THERE}"; ${RAN}`)}"`),
  ),
  "an import of the app's own": module(`import "${OWN}"; ${RAN}`),
  "import() in an inline script": classic(dynamic(THERE)),
  "import() of the app's own": classic(dynamic(OWN)),
  "import() in a module": module(dynamic(THERE)),
  "import() in a script file": external("", own(dynamic(THERE))),
  "import() one module down": module(`import "${own(dynamic(THERE))}"`),
  "import() in a timer": classic(`setTimeout(() => ${dynamic(THERE)}, 20)`),
  "import() in an added script": added(
    "",
    `script.textContent = ${JSON.stringify(dynamic(THERE))}`,
  ),
  "an import of an added module": added(
    "module",
    `script.src = ${JSON.stringify(own(`import "${THERE}"; ${RAN}`))}; script.onerror = () => note("script error")`,
  ),
  "import() beside a script with a nonce": (nonce) =>
    `<script${nonce}>1</script><script>${dynamic(THERE)}</script>`,
  "import() of a module that another script loaded": (nonce) =>
    `<script type="module"${nonce}>import "${THERE}"</script><script>setTimeout(() => ${dynamic(THERE)}, 300)</script>`,
  "an import that a page without a policy loaded": module(
    `import "${other}${SHARED}"; ${RAN}`,
  ),
  JSON: module(
    `import value from "${JSON_THERE}" with { type: "json" }; ${RAN}`,
  ),
  "import() of JSON": classic(dynamic(JSON_THERE, "json")),
  CSS: module(`import value from "${CSS_THERE}" with { type: "css" }; ${RAN}`),
  "an import that redirects": module(`import "${REDIRECT}"; ${RAN}`),
  "import() that redirects": classic(dynamic(REDIRECT)),
  "a module that redirects": external(
    ' type="module"',
    `${origin}/to.js?to=${encodeURIComponent(`${THERE}&body=${encodeURIComponent(RAN)}`)}`,
  ),
  "a script file elsewhere": external(
    "",
    `${THERE}&body=${encodeURIComponent(RAN)}`,
  ),
  "import() of a missing file": classic(dynamic(`${origin}/missing.js`)),
  "import() that redirects to mailto:": classic(
    dynamic(`${origin}/to.js?to=mailto:a@b.c`),
  ),
  "a data: module": module(`import "data:text/javascript,1"; ${RAN}`),
  "import() of a blob:": classic(
    `import(URL.createObjectURL(new Blob(["1"], { type: "text/javascript" }))).then(() => ${RAN}, (error) => note(error.name))`,
  ),
  "a worker's import": worker(`import "${THERE}"; ${POST}`),
  "a worker's import of the app's own": worker(`import "${OWN}"; ${POST}`),
  "a worker's import two modules down": worker(
    `import "${own(`import "${THERE}"`)}"; ${POST}`,
  ),
  "a worker's JSON": worker(
    `import value from "${JSON_THERE}" with { type: "json" }; ${POST}`,
  ),
  "import() in a worker": worker(POST_DYNAMIC),
  "import() one module down in a worker": worker(
    `import "${own(POST_DYNAMIC)}"`,
  ),
  "import() in a classic worker": worker(POST_DYNAMIC, "classic"),
  "importScripts()": worker(imported(`${THERE}&body=1`), "classic"),
  "importScripts() that redirects": worker(
    imported(`${origin}/to.js?to=${encodeURIComponent(`${THERE}&body=1`)}`),
    "classic",
  ),
  "an import of a worker file": worker(
    `import "${THERE}"; ${POST}`,
    "module",
    false,
  ),
  "import() in a worker file": worker(POST_DYNAMIC, "module", false),
  "a worker of the app": worker(POST, "classic", false),
  "two modules that import the same file": module(
    `import "${own(`import "${THERE}"`)}"; import "${own(`import "${THERE}"; 1`)}"; ${RAN}`,
  ),
  "an import with a fragment": module(`import "${THERE}#part"; ${RAN}`),
  "import() with a fragment": classic(dynamic(`${THERE}#part`)),
  "an import in a data: worker": dataWorker(`import "${OWN}"; ${POST}`),
  "import() in a data: worker": dataWorker(
    `import("${OWN}").then(() => ${POST}, (error) => postMessage(error.name))`,
    "classic",
  ),
  "an import elsewhere in a data: worker": dataWorker(
    `import "${THERE}"; ${POST}`,
  ),
  "a worker in a data: worker": dataWorker(
    nested(`import "${OWN}"; ${POST}`),
    "classic",
  ),
  "a worker in a data: worker that imports elsewhere": dataWorker(
    nested(`import "${THERE}"; ${POST}`),
    "classic",
  ),
  "a service worker": classic(
    `navigator.serviceWorker.register("/worker.js?body=1", { scope: "/none/ID" }).then((registration) => { ${RAN}; void registration.unregister(); }, (error) => note(error.name + " " + error.message))`,
  ),
};

const NONCE = ' nonce="x"';
const BASE = "'nonce-listener'";
const POLICIES: Array<Policy> = [
  {
    name: "a nonce",
    policy: `script-src ${BASE} 'nonce-x' HASH; worker-src blob:`,
    nonce: NONCE,
  },
  {
    name: "a nonce and 'strict-dynamic'",
    policy: `script-src ${BASE} 'nonce-x' 'strict-dynamic' HASH; worker-src blob: 'self'`,
    nonce: NONCE,
  },
  {
    name: "'strict-dynamic' for workers too",
    policy: `script-src ${BASE} 'nonce-x' 'strict-dynamic'`,
    nonce: NONCE,
  },
  {
    name: "hashes and 'strict-dynamic'",
    policy: `script-src ${BASE} HASH 'strict-dynamic'; worker-src blob: 'strict-dynamic'`,
  },
  {
    name: "'self'",
    policy: `script-src ${BASE} 'self' HASH; worker-src blob:`,
  },
  {
    name: "one file elsewhere",
    policy: `script-src ${BASE} 'self' HASH ${other}/one.js; worker-src blob: 'self'`,
  },
  {
    name: "default-src with a nonce",
    policy: `default-src ${BASE} 'nonce-x' blob:`,
    nonce: NONCE,
  },
  {
    name: "default-src with 'strict-dynamic'",
    policy: `default-src ${BASE} 'nonce-x' 'strict-dynamic' blob:`,
    nonce: NONCE,
  },
  {
    name: "'self' for data: workers",
    policy: `script-src ${BASE} 'self' HASH; worker-src data: 'self'`,
  },
  { name: "default-src 'self'", policy: `default-src ${BASE} 'self' HASH` },
  {
    name: "a policy that only reports",
    policy: "",
    report: `script-src ${BASE} 'self' HASH; worker-src 'none'`,
  },
];

function hashes(html: string): string {
  const found = html.matchAll(/<script(?![^>]*src=)[^>]*>(.*?)<\/script>/gsu);
  return [...found]
    .map(
      ([, text = ""]) =>
        `'sha256-${createHash("sha256").update(text).digest("base64")}'`,
    )
    .join(" ");
}

async function visit([names, expected]: [
  Array<string>,
  Record<string, string>,
]): Promise<Record<string, string>> {
  const notes: Record<string, Array<string>> = {};
  Object.assign(globalThis, {
    addNote: (name: string, text: string) => {
      notes[name] = [...(notes[name] ?? []), text];
    },
  });
  const wait = async (time: number): Promise<void> =>
    new Promise((resolve) => {
      setTimeout(resolve, time);
    });
  const isDone = (name: string): boolean => {
    const noted = notes[name] ?? [];
    const count = expected[name]?.split("; ").length ?? 1;
    return (
      noted.length >= count && noted.some((note) => !note.startsWith("report "))
    );
  };
  const frames: Array<HTMLIFrameElement> = [];
  for (const name of names) {
    const frame = document.createElement("iframe");
    frame.src = `/case?name=${encodeURIComponent(name)}`;
    document.body.append(frame);
    frames.push(frame);
    if (frames.length % 8 !== 1) continue;
    for (let time = 0; time < 10_000; time += 20) {
      if (names.slice(0, frames.length).every((each) => isDone(each))) break;
      await wait(20);
    }
  }
  for (let time = 0; time < 10_000; time += 20) {
    if (names.every((name) => isDone(name))) break;
    await wait(20);
  }
  const total = (): number => Object.values(notes).flat().length;
  for (let last = -1; last !== total();) {
    last = total();
    await wait(600);
  }
  for (const frame of frames) frame.remove();
  return Object.fromEntries(
    names.map((name) => [name, (notes[name] ?? []).toSorted().join("; ")]),
  );
}

function register(
  { name, policy, report = "", nonce = "" }: Policy,
  titles: Array<string>,
): Array<string> {
  const loose = `${name}: loose`;
  pages.set(loose, {
    policy: "",
    report: "",
    html: `<!doctype html><script type="module">import "${other}${SHARED}"; parent.addNote(${JSON.stringify(loose)}, "ran")</script>`,
  });
  const names = [loose];
  for (const title of titles) {
    const key = `${name}: ${title}`;
    names.push(key);
    const body = (CASES[title]?.(nonce) ?? "").replaceAll("ID", () =>
      encodeURIComponent(key),
    );
    const add = (text: string): string =>
      text.replace("HASH", () => hashes(body));
    pages.set(key, {
      policy: add(policy),
      report: add(report),
      html: `<!doctype html><html><head><script nonce="listener">globalThis.note = (text) => parent.addNote(${JSON.stringify(key)}, text); document.addEventListener("securitypolicyviolation", (event) => note([event.disposition, event.effectiveDirective, event.blockedURI, event.target === document ? "document" : "element"].join(" ")));</script>${body}</head><body></body></html>`,
    });
  }
  return names;
}

async function compare(
  policy: Policy,
  titles = Object.keys(CASES),
): Promise<Array<string>> {
  const names = register(policy, titles);
  const page = await browser.newPage();
  await page.goto(`${origin}/case`);
  asked.length = 0;
  const expected = await page.evaluate(visit, [names, {}] as [
    Array<string>,
    Record<string, string>,
  ]);
  const expectedRequests = asked.toSorted();
  await page.close();
  const app = launch(Counter, { url: `${origin}/case` });
  const settling = setInterval(() => {
    app.settle();
  }, 5);
  try {
    asked.length = 0;
    expect(await visit([names, expected])).toEqual(expected);
    expect(asked.toSorted()).toEqual(expectedRequests);
  } finally {
    clearInterval(settling);
    await app.destroy();
  }
  return names.slice(1).map((name) => expected[name] ?? "");
}

it.each(POLICIES)(
  "loads each module and worker that a page may, under $name, as Chromium does",
  { timeout: 120_000 },
  async (policy) => {
    await compare(policy);
  },
);

it("gives an import the nonce of the script it's in, never that of another script, as Chromium does", async () => {
  const policy = `script-src ${BASE} 'nonce-x' HASH`;
  expect(
    await compare({ name: "inherited", policy, nonce: NONCE }, [
      "a module's import",
      "import() in an inline script",
      "import() beside a script with a nonce",
    ]),
  ).toEqual(["ran", "ran", expect.stringContaining("enforce script-src-elem")]);
});

it("checks a module worker's own imports against worker-src of the page that made it, as Chromium does", async () => {
  const policy = `script-src ${BASE} 'self' HASH ${other}; worker-src blob: 'self'`;
  expect(
    await compare({ name: "creator", policy }, [
      "a worker's import",
      "a worker's import of the app's own",
      "an import of a worker file",
      "import() in a worker",
    ]),
  ).toEqual(["worker error", "ran", "worker error", "ran"]);
});

type AudioResult = Record<string, string>;

async function loadWorklets(
  given: Record<string, string>,
): Promise<AudioResult> {
  const out: AudioResult = {};
  for (const [name, url] of Object.entries(given)) {
    const { audioWorklet } = new OfflineAudioContext(1, 128, 44_100);
    try {
      await audioWorklet.addModule(url);
      out[name] = "loaded";
    } catch (error) {
      out[name] = (error as DOMException).name;
    }
  }
  return out;
}

it.each([
  "script-src 'self'",
  "script-src 'nonce-x'",
  "script-src 'nonce-x' 'strict-dynamic'",
  `script-src 'self' ${other}/one.js; worker-src *`,
])(
  "loads the audio worklets that a page may, under %s, as Chromium does",
  { timeout: 60_000 },
  async (policy) => {
    pages.set(policy, { policy, report: "", html: "<!doctype html>" });
    const url = `${origin}/case?name=${encodeURIComponent(policy)}`;
    const worklets = {
      own: OWN,
      elsewhere: THERE,
      redirected: REDIRECT,
      importing: own(`import "${THERE}"`),
      data: "data:text/javascript,1",
    };
    const page = await browser.newPage();
    await page.goto(url);
    asked.length = 0;
    const expected = await page.evaluate(loadWorklets, worklets);
    const expectedRequests = asked.toSorted();
    await page.close();
    const app = launch(Counter, { url, contentSecurityPolicy: policy });
    for (const [name, value] of Object.entries(webaudio))
      Reflect.set(globalThis, name, value);
    try {
      asked.length = 0;
      expect(await loadWorklets(worklets)).toEqual(expected);
      expect(asked.toSorted()).toEqual(expectedRequests);
    } finally {
      await app.destroy();
    }
  },
);
