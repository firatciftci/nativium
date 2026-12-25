import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it, vi } from "vitest";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";
import { installLoadFrame } from "./fixtures/frame-load.ts";

const CSP = "content-security-policy";
const requests: Array<string> = [];

const server = createServer((request, response) => {
  const { pathname, searchParams } = new URL(request.url ?? "/", "http://host");
  if (pathname !== "/favicon.ico")
    requests.push(`${request.method ?? ""} ${pathname}`);
  const policy = searchParams.get("policy");
  if (policy != null) response.setHeader(CSP, policy);
  response.setHeader("content-type", "text/html");
  if (pathname === "/shared.js") {
    response.setHeader("content-type", "text/javascript");
    response.end("function shared(frame, url) { frame.location.href = url; }");
    return;
  }
  const to = searchParams.get("to");
  if (to != null) response.writeHead(302, { location: to });
  response.end(
    `<!doctype html><body><p>${pathname}</p>${searchParams.get("body") ?? ""}</body>`,
  );
});
await new Promise<void>((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const browser = await chromium.connect(inject("chromium"));
installLoadFrame();

afterAll(async () => {
  await browser.close();
  server.closeAllConnections();
  server.close();
});

type Result<T> = { value: T; requests: Array<string> };

async function compare<T, Given>(
  policy: string,
  run: (given: Given) => Promise<T>,
  given: Given,
): Promise<{ expected: Result<T>; found: Result<T> }> {
  const url = `${origin}/app?policy=${encodeURIComponent(policy)}`;
  const page = await browser.newPage();
  await page.goto(url);
  await page.evaluate(installLoadFrame);
  requests.length = 0;
  const value = await page.evaluate(
    run as (given: unknown) => Promise<T>,
    given,
  );
  await page.waitForTimeout(100);
  const expected = { value, requests: [...requests] };
  await page.close();
  const app = launch(Counter, { url, contentSecurityPolicy: policy });
  const errors = vi.spyOn(console, "error").mockReturnValue();
  const warnings = vi.spyOn(console, "warn").mockReturnValue();
  try {
    requests.length = 0;
    const foundValue = await run(given);
    await vi.waitFor(() => {
      expect(requests.length).toBeGreaterThanOrEqual(expected.requests.length);
    }, 5000);
    return { expected, found: { value: foundValue, requests: [...requests] } };
  } finally {
    errors.mockRestore();
    warnings.mockRestore();
    await app.destroy();
  }
}

async function leaveSandbox(ways: Array<string>): Promise<Array<unknown>> {
  const out: Array<unknown> = [];
  const policy = encodeURIComponent("sandbox allow-scripts allow-same-origin");
  for (const way of ways) {
    const frame = document.createElement("iframe");
    frame.src = `/page?policy=${policy}`;
    const run = (text: string): void => {
      const script = frame.contentDocument?.createElement("script");
      if (script == null) return;
      script.textContent = text;
      frame.contentDocument?.body.append(script);
    };
    await loadFrame(frame, () => {
      document.body.append(frame);
    });
    await loadFrame(frame, () => {
      run(
        way === "blob"
          ? 'location.href = URL.createObjectURL(new Blob(["<p>blob</p>"], { type: "text/html" }))'
          : 'location.href = "about:blank"',
      );
    });
    const { length } = history;
    run(
      'try { top.location.hash = "escaped"; frameElement.title = "escaped"; } catch (error) { frameElement.title = error.name; }',
    );
    out.push([
      frame.contentDocument?.URL.split(":", 1)[0],
      frame.title,
      history.length - length,
    ]);
    frame.remove();
  }
  return out;
}

it("keeps a page's own CSP sandbox on the blob: and about:blank pages it goes to, as Chromium does", async () => {
  const { expected, found } = await compare("", leaveSandbox, [
    "blob",
    "blank",
  ]);
  expect(expected.value).toEqual([
    ["blob", "SecurityError", 0],
    ["about", "SecurityError", 0],
  ]);
  expect(found.value).toEqual(expected.value);
});

const CALLED = `<script nonce="page">
function go(url) { location.href = url; }
function assigned(url) { location.assign(url); }
function replaced(url) { location.replace(url); }
async function later(url) { await null; location.href = url; }
function promised(url) { Promise.resolve().then(() => { location.href = url; }); }
function timed(url) { setTimeout(() => { location.href = url; }, 0); }
function back(url) { parent.send(url); }
</script>`;

async function call([names, body]: [Array<string>, string]): Promise<
  Record<string, Array<string>>
> {
  const out: Record<string, Array<string>> = {};
  const ran: Array<string> = [];
  const markup = ["app", "page"]
    .map(
      (nonce) => `<script nonce="${nonce}">top.ran.push("${nonce}")</script>`,
    )
    .join("");
  const policy = encodeURIComponent("script-src 'nonce-page'");
  const app = document.createElement("script");
  app.nonce = "app";
  app.textContent = `function send(url) {
    document.querySelector("iframe").contentWindow.location.href = url;
  }`;
  document.body.append(app);
  for (const name of names) {
    const frame = document.createElement("iframe");
    frame.src = `/page?policy=${policy}&body=${encodeURIComponent(body)}`;
    await loadFrame(frame, () => {
      document.body.append(frame);
    });
    Object.assign(globalThis, { ran });
    ran.length = 0;
    const url = URL.createObjectURL(new Blob([markup], { type: "text/html" }));
    const inner = frame.contentWindow as unknown as Record<
      string,
      (url: string) => void
    >;
    const run = inner[name.replace("frame ", "")];
    await loadFrame(frame, () => {
      if (!name.startsWith("frame ")) {
        if (run != null) setTimeout(run, 0, url);
        return;
      }
      const script = frame.contentDocument?.createElement("script");
      if (script == null) return;
      script.nonce = "page";
      script.textContent = `setTimeout(${name.slice(6)}, 0, ${JSON.stringify(url)})`;
      frame.contentDocument?.body.append(script);
    });
    out[name] = [...ran];
    frame.remove();
  }
  return out;
}

it("takes the policies of the page whose script navigates, whoever called it, as Chromium does", async () => {
  const { expected, found } = await compare(
    "script-src 'nonce-app' 'nonce-page'",
    call,
    [
      [
        "go",
        "assigned",
        "replaced",
        "later",
        "promised",
        "timed",
        "back",
        "frame go",
        "frame back",
      ],
      CALLED,
    ] as [Array<string>, string],
  );
  expect(expected.value).toEqual({
    go: ["page"],
    assigned: ["page"],
    replaced: ["page"],
    later: ["page"],
    promised: ["page"],
    timed: ["page"],
    back: ["app", "page"],
    "frame go": ["page"],
    "frame back": ["app", "page"],
  });
  expect(found.value).toEqual(expected.value);
});

const DISGUISES = String.raw`<script nonce="page">
const fake = "Error\n    at " + top.origin + "/app.js:1:1";
const named = "location.href = url\n//# sourceURL=" + top.origin + "/app.js";
const bound = (url) => location.assign.bind(location, url);
const heard = (target, run) => {
  target.addEventListener("heard", run, { once: true });
  setTimeout(target.dispatchEvent.bind(target, new Event("heard")));
};
const observed = (Observer, run) => {
  new Observer(run).observe(document.body, { attributes: true });
  document.body.title = "changed";
};
const ways = {
  name: (url) => ({ [fake]() { location.href = url; } })[fake](),
  limit: (url) => {
    top.Object.defineProperty(top.Error, "stackTraceLimit", { value: 0, writable: false, configurable: true });
    location.href = url;
  },
  prepare: (url) => {
    top.Error.prepareStackTrace = () => fake;
    location.href = url;
  },
  "prepare as a list": (url) => {
    top.Error.prepareStackTrace = () => [];
    location.href = url;
  },
  "prepare as a getter": (url) => {
    top.Object.defineProperty(top.Error, "prepareStackTrace", { configurable: true, get: () => () => fake });
    location.href = url;
  },
  error: (url) => {
    top.Error = function () { this.stack = fake; };
    location.href = url;
  },
  eval: (url) => eval(named),
  function: (url) => new Function("url", named)(url),
  "deep lists": (url) => {
    let run = bound(url);
    for (let index = 0; index < 300; index += 1) run = [0].forEach.bind([0], run);
    run();
  },
  timer: (url) => setTimeout(bound(url), 0),
  "app's timer": (url) => top.setTimeout(bound(url), 0),
  fetch: (url) => fetch("/x").then(bound(url)),
  microtask: (url) => queueMicrotask(bound(url)),
  "app's microtask": (url) => top.queueMicrotask(bound(url)),
  listener: (url) => heard(window, bound(url)),
  "app's listener": (url) => heard(top, bound(url)),
  observer: (url) => observed(MutationObserver, bound(url)),
  "app's observer": (url) => observed(top.MutationObserver, bound(url)),
};
</script><script nonce="page">
ways.comment = (url) => { location.href = url; };
//# sourceURL=ORIGIN/app.js
</script>`;

async function disguise([names, body]: [Array<string>, string]): Promise<
  Record<string, Array<string>>
> {
  const out: Record<string, Array<string>> = {};
  const policy = encodeURIComponent("script-src 'nonce-page' 'unsafe-eval'");
  const markup = ["app", "page"]
    .map(
      (nonce) => `<script nonce="${nonce}">top.ran.push("${nonce}")</script>`,
    )
    .join("");
  const properties = ["Error", "stackTraceLimit", "prepareStackTrace"].map(
    (name) => {
      const owner = name === "Error" ? globalThis : Error;
      const descriptor = Reflect.getOwnPropertyDescriptor(owner, name);
      return { owner, name, descriptor };
    },
  );
  for (const [index, name] of [...names, ...names].entries()) {
    const by = index < names.length ? "app" : "page";
    const frame = document.createElement("iframe");
    frame.src = `/page?policy=${policy}&body=${encodeURIComponent(body)}`;
    await loadFrame(frame, () => {
      document.body.append(frame);
    });
    const ran: Array<string> = [];
    Object.assign(globalThis, { ran });
    const url = URL.createObjectURL(new Blob([markup], { type: "text/html" }));
    const script = frame.contentDocument?.createElement("script");
    if (script == null) return out;
    script.nonce = "page";
    const text = `ways[${JSON.stringify(name)}](${JSON.stringify(url)})`;
    script.textContent = by === "app" ? `globalThis.go = () => ${text}` : text;
    await loadFrame(frame, () => {
      frame.contentDocument?.body.append(script);
      const inner = frame.contentWindow as unknown as { go?: () => void };
      inner.go?.();
    });
    for (const { owner, name: property, descriptor } of properties)
      if (descriptor == null) Reflect.deleteProperty(owner, property);
      else Reflect.defineProperty(owner, property, descriptor);
    out[`${name}, called by the ${by}`] = ran;
    frame.remove();
  }
  return out;
}

it("never takes a looser policy than Chromium when a page hides which script navigates", async () => {
  const names = [
    ...Array.from(
      DISGUISES.matchAll(/^ {2}(?:"([^"]+)"|(\w+)): \(url\)/gmu),
      ([, quoted, plain]) => quoted ?? plain ?? "",
    ),
    "comment",
  ];
  expect(names).toHaveLength(19);
  const { expected, found } = await compare(
    "script-src 'nonce-app' 'nonce-page' 'unsafe-eval'",
    disguise,
    [names, DISGUISES.replace("ORIGIN", () => origin)] as [
      Array<string>,
      string,
    ],
  );
  expect(new Set(Object.values(expected.value).flat())).toEqual(
    new Set(["page"]),
  );
  expect(found.value).toEqual(expected.value);
}, 60_000);

async function move(ways: Array<string>): Promise<Array<unknown>> {
  const out: Array<unknown> = [];
  const add = async (body: string): Promise<HTMLIFrameElement> => {
    const frame = document.createElement("iframe");
    frame.src = `/page?body=${encodeURIComponent(body)}`;
    await loadFrame(frame, () => {
      document.body.append(frame);
    });
    return frame;
  };
  const script = document.createElement("script");
  script.nonce = "app";
  script.src = "/shared.js";
  await new Promise((resolve) => {
    script.addEventListener("load", resolve);
    document.body.append(script);
  });
  const twin = await add('<script src="/shared.js"></script>');
  for (const way of ways) {
    const frame = await add("");
    if (way === "after the twin closed") twin.remove();
    const ran: Array<string> = [];
    Object.assign(globalThis, { ran });
    const blob = new Blob(
      ['<p>blob</p><script nonce="app">top.ran.push("ran")</script>'],
      { type: "text/html" },
    );
    const inner = frame.contentWindow;
    if (inner == null) return out;
    const url = URL.createObjectURL(blob);
    await loadFrame(frame, () => {
      if (way === "assign") inner.location.assign(url);
      else if (way === "bound")
        setTimeout(inner.location.assign.bind(inner.location, url), 0);
      else {
        const app = globalThis as unknown as {
          shared: (frame: Window, url: string) => void;
        };
        app.shared(inner, url);
      }
    });
    out.push([
      way,
      frame.contentDocument?.querySelector("p")?.textContent ?? null,
      ran,
    ]);
    frame.remove();
  }
  return out;
}

it.each(["", "script-src 'nonce-app'"])(
  "keeps loading the app's blob: pages with their scripts in a frame without a policy, also after a page with the same script closed, as in Chromium: %s",
  async (policy) => {
    const ways = ["assign", "bound", "shared", "after the twin closed"];
    const { expected, found } = await compare(policy, move, ways);
    expect(expected.value).toEqual(ways.map((way) => [way, "blob", ["ran"]]));
    expect(found.value).toEqual(expected.value);
  },
);

async function post(actions: Array<string>): Promise<Array<unknown>> {
  const out: Array<unknown> = [];
  const violations: Array<string> = [];
  const listen = (event: SecurityPolicyViolationEvent): void => {
    violations.push(event.blockedURI);
  };
  document.addEventListener("securitypolicyviolation", listen);
  for (const action of actions) {
    violations.length = 0;
    const frame = document.createElement("iframe");
    const form = `<form method="post" action="${action}"><input name="secret" value="1"></form>`;
    frame.src = `/inner?body=${encodeURIComponent(form)}`;
    await loadFrame(frame, () => {
      document.body.append(frame);
    });
    await loadFrame(frame, () => {
      frame.contentDocument?.forms[0]?.submit();
    });
    out.push([
      frame.contentDocument?.querySelector("p")?.textContent ?? null,
      [...violations],
    ]);
    frame.remove();
  }
  document.removeEventListener("securitypolicyviolation", listen);
  return out;
}

it("sends a framed form only where frame-src allows, and shows its answer, as Chromium does", async () => {
  const { expected, found } = await compare(`frame-src ${origin}/inner`, post, [
    "/other",
    "/inner",
    "/inner?to=/other",
    "/inner?to=mailto:a@b.c",
  ]);
  expect(expected).toEqual({
    value: [
      [null, [`${origin}/other`]],
      ["/inner", []],
      ["/other", []],
      [null, [""]],
    ],
    requests: [
      "GET /inner",
      "GET /inner",
      "POST /inner",
      "GET /inner",
      "POST /inner",
      "GET /other",
      "GET /inner",
      "POST /inner",
    ],
  });
  expect(found).toEqual(expected);
});

async function observe(paths: Array<string>): Promise<Array<string>> {
  const reports = new Set<string>();
  const observer = new ReportingObserver((entries) => {
    for (const { type, body } of entries)
      reports.add(`${type} ${String(Reflect.get(body ?? {}, "blockedURL"))}`);
  });
  observer.observe();
  for (const path of paths) {
    const frame = document.createElement("iframe");
    frame.src = path;
    await loadFrame(frame, () => {
      document.body.append(frame);
    });
    frame.remove();
  }
  observer.disconnect();
  return [...reports];
}

it("reports a refused frame to a ReportingObserver, and once to report-uri, as Chromium does", async () => {
  const { expected, found } = await compare(
    "frame-src 'none'; report-uri /report",
    observe,
    ["/one", "/two", "/one", "/two", "/one", "/two"],
  );
  expect(expected.value).toHaveLength(2);
  expect(expected.requests).toEqual(["POST /report", "POST /report"]);
  expect(found).toEqual(expected);
});

async function reloadBlank(ways: Array<string>): Promise<Array<unknown>> {
  const out: Array<unknown> = [];
  for (const way of ways) {
    const frame = document.createElement("iframe");
    if (way.startsWith("src")) frame.setAttribute("src", way.slice(4));
    let loads = 0;
    frame.addEventListener("load", () => {
      loads += 1;
    });
    await loadFrame(frame, () => {
      document.body.append(frame);
    });
    const inner = frame.contentWindow;
    if (inner == null) return [];
    if (way === "replaceState") inner.history.replaceState({ a: 1 }, "");
    await loadFrame(frame, () => {
      if (way === "navigation") Reflect.get(inner, "navigation").reload();
      else inner.location.reload();
    });
    out.push([way, frame.contentDocument?.URL ?? null, loads]);
    frame.remove();
  }
  return out;
}

it("reloads a frame that never went anywhere, as Chromium does", async () => {
  const { expected, found } = await compare("frame-src 'none'", reloadBlank, [
    "nothing",
    "src=",
    "src=about:blank",
    "replaceState",
    "navigation",
  ]);
  expect(expected.value).toHaveLength(5);
  expect(JSON.stringify(expected.value)).not.toContain("null");
  expect(found.value).toEqual(expected.value);
});

async function openAgain(blocked: string): Promise<Array<unknown>> {
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "");
  frame.src = blocked;
  document.body.append(frame);
  for (let turn = 0; turn < 2; turn += 1)
    await new Promise<void>((resolve) => {
      queueMicrotask(resolve);
    });
  frame.removeAttribute("sandbox");
  await loadFrame(frame, () => {
    frame.src = "/last";
  });
  try {
    return [
      frame.contentDocument?.querySelector("p")?.textContent,
      frame.contentWindow?.document.querySelector("p")?.textContent,
    ];
  } catch (error) {
    return [(error as Error).name];
  }
}

it("opens a frame's window again on a page the app may read, as Chromium does", async () => {
  const { expected, found } = await compare(
    "frame-src 'self'",
    openAgain,
    "https://blocked.example/",
  );
  expect(expected.value).toEqual(["/last", "/last"]);
  expect(found.value).toEqual(expected.value);
});

async function redirect(targets: Array<string>): Promise<Array<unknown>> {
  const out: Array<unknown> = [];
  for (const to of targets)
    for (const isFirst of [true, false]) {
      const frame = document.createElement("iframe");
      let loads = 0;
      frame.addEventListener("load", () => {
        loads += 1;
      });
      const src = `/start?to=${encodeURIComponent(to)}`;
      const append = (): void => {
        document.body.append(frame);
      };
      if (isFirst) frame.src = src;
      else {
        frame.srcdoc = "<p>kept</p>";
        await loadFrame(frame, append);
      }
      const go = (): void => {
        frame.contentWindow?.location.assign(src);
      };
      const limit = to.startsWith("javascript:") ? 1000 : 5000;
      await loadFrame(frame, isFirst ? append : go, limit);
      out.push([
        to.split(":", 1)[0],
        frame.contentDocument?.URL ?? null,
        frame.contentDocument?.querySelector("p")?.textContent ?? null,
        loads,
      ]);
      frame.remove();
    }
  return out;
}

it("keeps a frame's page on a redirect to javascript:, and refuses one to file:, data:, or blob:, as Chromium does", async () => {
  const { expected, found } = await compare("", redirect, [
    "javascript:parent.x=1",
    "file:///x",
    "data:text/html,x",
    `blob:${origin}/x`,
    "about:blank",
  ]);
  expect(expected.value.slice(0, 3)).toEqual([
    ["javascript", "about:blank", null, 0],
    ["javascript", "about:srcdoc", "kept", 1],
    ["file", null, null, 1],
  ]);
  expect(found.value).toEqual(expected.value);
});

it("lets go of a frame's earlier pages", { timeout: 60_000 }, async () => {
  setFlagsFromString("--expose-gc");
  const collect = runInNewContext("gc") as () => void;
  const app = launch(Counter, { url: `${origin}/app` });
  const wait = async (time: number): Promise<void> =>
    new Promise((resolve) => {
      setTimeout(resolve, time);
    });
  const pages: Array<WeakRef<Document>> = [];
  const visit = async (): Promise<void> => {
    const link = encodeURIComponent('<a href="">next</a>');
    const frame = document.createElement("iframe");
    frame.src = `/page0?body=${link}`;
    await loadFrame(frame, () => {
      document.body.append(frame);
    });
    for (let index = 1; index < 12; index += 1) {
      const page = frame.contentDocument;
      if (page == null) throw new Error("the frame has no page");
      pages.push(new WeakRef(page));
      const anchor = page.querySelector("a");
      anchor?.setAttribute("href", `/page${index}?body=${link}`);
      await loadFrame(frame, () => {
        anchor?.click();
      });
    }
  };
  try {
    await visit();
    for (let index = 0; index < 5; index += 1) {
      await wait(50);
      collect();
    }
    expect(pages).toHaveLength(11);
    expect(pages.filter((page) => page.deref() != null).length).toBeLessThan(3);
  } finally {
    await app.destroy();
  }
});
