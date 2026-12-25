import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it, vi } from "vitest";
import type * as ClassicScript from "#web/classic-script";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";
import { installLoadFrame } from "./fixtures/frame-load.ts";

const stack = vi.hoisted(() => ({ isReadable: true }));

vi.mock("#web/classic-script", async (original) => {
  const module = await original<typeof ClassicScript>();
  return {
    ...module,
    isClaimed: (url: string) => !stack.isReadable || module.isClaimed(url),
  };
});

const HELD = "sandbox allow-scripts allow-same-origin allow-forms";
const LEAVING = `<script>
  const { document: page, heard } = top;
  const add = (parent, name, given) => parent.appendChild(Object.assign(page.createElement(name), given));
  const ways = {
    direct: () => { top.location.assign("/direct"); },
    eval: () => { top.kept = (0, eval)("(() => { top.location.assign('/eval'); })"); },
    link: () => { add(page.body, "a", { href: "/link" }).click(); },
    form: () => { add(page.body, "form", { action: "/form" }).submit(); },
    refresh: () => { add(page.head, "meta", { httpEquiv: "refresh", content: "0;url=/refresh" }); },
  };
  try { ways[location.search.slice(1)](); } catch (error) { heard.push(error.name); }
</script>`;

const server = createServer((request, response) => {
  if (request.url === "/data") {
    response.end("data");
    return;
  }
  response.setHeader("content-type", "text/html");
  const [pathname = "", way = ""] = (request.url ?? "").split("?", 2);
  if (pathname === "/held" || pathname === "/holder")
    response.setHeader("content-security-policy", HELD);
  if (pathname === "/holder")
    response.end(`<iframe src="/within?${way}"></iframe>`);
  else if (pathname === "/held" || pathname === "/within")
    response.end(LEAVING);
  else response.end("<!doctype html><head></head><body></body>");
});
await new Promise<void>((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/app`;
const browser = await chromium.connect(inject("chromium"));
installLoadFrame();

afterAll(async () => {
  await browser.close();
  server.closeAllConnections();
  server.close();
});

const PLACE = { latitude: 41, longitude: 29 };
const OBSERVED =
  "top.document.body.title = 'seen'; top.document.body.style.width = '50px';";
const BOUND = "top.location.assign.bind(top.location, '#left')";
const CAUGHT =
  "try { top.location.href = '#left'; top.finish('ran'); } catch (error) { top.finish(error.name); }";
const MADE = `(0, eval)("(() => { ${CAUGHT} })")`;
const DEEP =
  "const deep = (left) => { if (left === 0) go(); else deep(left - 1); };";
const ELEMENT =
  "const Slot = class extends top.HTMLElement {}; Slot.observedAttributes = ['title'];";
const PLACED =
  "top.slots = (top.slots ?? 0) + 1; top.customElements.define('x-slot-' + top.slots, Slot); const slot = new Slot(); slot.id = 'slot'; top.document.body.append(slot);";
const INTERCEPTED =
  "top.navigation.addEventListener('navigateerror', (event) => { top.finish(event.error.name); }, { once: true }); top.goesOn = true;";
const WAYS = {
  direct: "go()",
  "the top page's setTimeout": "top.setTimeout(go, 0)",
  "the top page's setInterval":
    "const id = top.setInterval(() => { top.clearInterval(id); go(); }, 0)",
  "a bound function the top page calls":
    "top.addEventListener('later', top.location.assign.bind(top.location, '#left'), { once: true })",
  "a timer with a changed prototype":
    "Object.setPrototypeOf(go, null); setTimeout(go, 0)",
  "the top page's timer with a changed prototype":
    "Object.setPrototypeOf(go, top.Function.prototype); top.setTimeout(go, 0)",
  "the top page's queueMicrotask":
    "Object.setPrototypeOf(go, null); top.queueMicrotask(go)",
  "the top page's requestAnimationFrame":
    "Object.setPrototypeOf(go, null); top.requestAnimationFrame(go)",
  "the top page's requestIdleCallback":
    "Object.setPrototypeOf(go, null); top.requestIdleCallback(go)",
  "a listener on the top page":
    "Object.setPrototypeOf(go, top.Function.prototype); top.addEventListener('x', go); top.dispatchEvent(new top.Event('x'))",
  "a listener the top page calls":
    "Object.setPrototypeOf(go, top.Function.prototype); top.addEventListener('later', go, { once: true })",
  "a handler on the top page":
    "Object.setPrototypeOf(go, top.Function.prototype); top.document.body.onclick = go; top.document.body.click()",
  "a handler the top page calls":
    "Object.setPrototypeOf(go, top.Function.prototype); top.document.body.onclick = go; top.setTimeout('document.body.click()', 0)",
  "a MutationObserver of the top page": `Object.setPrototypeOf(go, null); new top.MutationObserver(go).observe(top.document.body, { attributes: true }); ${OBSERVED}`,
  "a ResizeObserver of the top page":
    "Object.setPrototypeOf(go, null); new top.ResizeObserver(go).observe(top.document.body)",
  "an IntersectionObserver of the top page":
    "Object.setPrototypeOf(go, null); new top.IntersectionObserver(go).observe(top.document.body)",
  "a PerformanceObserver of the top page":
    "Object.setPrototypeOf(go, null); new top.PerformanceObserver(go).observe({ entryTypes: ['mark'] }); top.performance.mark('seen')",
  "a promise of the top page":
    "Object.setPrototypeOf(go, null); top.Promise.resolve().then(go)",
  "its own frame's flags":
    "frameElement.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-top-navigation'); go()",
  "a function the top page calls itself": "top.run = go",
  "a bound function it registers when the top page calls it":
    "top.run = () => { top.addEventListener('x', top.location.assign.bind(top.location, '#left'), { once: true }); top.dispatchEvent(new top.Event('x')); }",
  "an object that listens for the top page":
    "top.addEventListener('later', Object.assign(new top.Object(), { handleEvent: top.location.assign.bind(top.location, '#left') }), { once: true })",
  "its module script":
    "const script = document.createElement('script'); script.type = 'module'; script.textContent = `try { top.location.href = '#left'; top.finish('ran'); } catch (error) { top.finish(error.name); }`; document.documentElement.append(script)",
  "a link in the top page":
    "const link = top.document.createElement('a'); link.href = '#left'; top.document.body.append(link); link.click(); link.remove()",
  "a script in the top page":
    "const script = top.document.createElement('script'); script.textContent = 'leave()'; top.document.body.append(script); script.remove()",
  "a string the top page's timer runs": "top.setTimeout('leave()', 0)",
  "the top page's eval": "top.eval('leave()')",
  "the top page's own function, called": "top.leave()",
  "the top page's own function, in a timer": "top.setTimeout(top.leave, 0)",
  "the top page's own function, in a listener":
    "top.addEventListener('later', top.leave, { once: true })",
  "a bound function once it gives its window another document":
    "Reflect.defineProperty(window, 'document', { configurable: true, value: top.document }); top.addEventListener('later', top.location.assign.bind(top.location, '#left'), { once: true })",
  "an observable of the top page":
    "new top.Observable(top.location.assign.bind(top.location, '#left')).subscribe({ error: (error) => { top.finish(error.name); } })",
  "a function of the top page it renames":
    "top.Object.defineProperty(top.location.assign, 'name', { value: 'inRealm' }); top.run = () => { try { top.location.assign('#left'); top.finish('ran'); } catch (error) { top.finish(error.name); } }",
};

const UNNAMED = {
  "an eval'd function the top page calls": `top.run = ${MADE}`,
  "a function made from a string that the top page calls": `top.run = Function("${CAUGHT}")`,
  "an eval'd function the top page's own function calls in a timer": `top.setTimeout(top.call, 0, ${MADE})`,
  "an eval'd function the top page's own function calls in a listener": `top.kept = ${MADE}; top.addEventListener('later', top.callKept, { once: true })`,
};

const DOUBTED = {
  "a deep function the top page calls": `${DEEP} top.run = () => { deep(150); }`,
  "a deep function the top page's own function calls in a timer": `${DEEP} top.setTimeout(top.call, 0, () => { deep(150); })`,
  "a custom element the top page removes": `${ELEMENT} Slot.prototype.disconnectedCallback = ${BOUND}; ${PLACED}`,
  "a custom element whose attribute the top page changes": `${ELEMENT} Slot.prototype.attributeChangedCallback = ${BOUND}; ${PLACED}`,
  "a handler of a navigation the top page starts": `top.navigation.addEventListener('navigate', (event) => { event.intercept({ handler: ${BOUND} }); }, { once: true }); ${INTERCEPTED}`,
  "a precommit handler of a navigation the top page starts": `top.navigation.addEventListener('navigate', (event) => { event.intercept({ precommitHandler: ${BOUND} }); }, { once: true }); ${INTERCEPTED}`,
  "a handler it adds before a navigation of the top page commits": `top.navigation.addEventListener('navigate', (event) => { event.intercept({ precommitHandler: (controller) => { controller.addHandler(${BOUND}); } }); }, { once: true }); ${INTERCEPTED}`,
  "a position the top page asks for": `top.navigator.geolocation.getCurrentPosition(${BOUND}, ${BOUND})`,
};

const APP_WAYS = {
  eval: `(0, eval)("location.assign('#left')")`,
  "a function made from a string": `Function("location.assign('#left')")()`,
  "a bound function after a promise":
    "fetch('/data').then(location.assign.bind(location, '#left'))",
  "a bound function in a timer":
    "setTimeout(location.assign.bind(location, '#left'), 0)",
  "a bound function in a listener":
    "addEventListener('later', location.assign.bind(location, '#left'), { once: true }); setTimeout(() => { dispatchEvent(new Event('later')); }, 0)",
  "a bound function in a frame callback":
    "requestAnimationFrame(location.assign.bind(location, '#left'))",
  "a function made from a string, in a timer": `setTimeout(Function("location.assign('#left')"), 0)`,
  "a deep function":
    "const deep = (left) => { if (left === 0) location.assign('#left'); else deep(left - 1); }; deep(150)",
};

async function leaveOnItsOwn(
  ways: Record<string, string>,
): Promise<Array<string>> {
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts allow-same-origin");
  frame.srcdoc = "<script>globalThis.isOpen = true</script>";
  await loadFrame(frame, () => {
    document.body.append(frame);
  });
  const left: Array<string> = [];
  for (const [name, way] of Object.entries(ways)) {
    const own = document.createElement("script");
    own.textContent = `{ ${way} }`;
    document.body.append(own);
    await until(() => location.hash === "#left", 2000);
    if (location.hash === "#left") left.push(name);
    own.remove();
    history.replaceState(null, "", location.pathname);
  }
  frame.remove();
  return left;
}

async function leaveThroughTheApp(
  pages: Array<string>,
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const policy = document.createElement("meta");
  policy.httpEquiv = "Content-Security-Policy";
  policy.content = "script-src 'nonce-own' 'unsafe-eval'";
  document.head.append(policy);
  for (const page of pages) {
    const heard: Array<string> = [];
    const listen = (event: NavigateEvent): void => {
      event.preventDefault();
      heard.push(new URL(event.destination.url).pathname);
    };
    Object.assign(globalThis, { heard, kept: null });
    navigation.addEventListener("navigate", listen);
    const frame = document.createElement("iframe");
    frame.src = page;
    await loadFrame(frame, () => {
      document.body.append(frame);
    });
    const kept = Reflect.get(globalThis, "kept") as (() => void) | null;
    try {
      kept?.();
    } catch (error) {
      heard.push((error as Error).name);
    }
    await until(() => heard.length > 0, 1000);
    out[page] = heard.join(",");
    navigation.removeEventListener("navigate", listen);
    frame.remove();
  }
  policy.remove();
  return out;
}

async function leave(
  ways: Record<string, string>,
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const own = document.createElement("script");
  own.textContent = `
    function leave() {
      try { location.hash = "left"; finish("ran"); } catch (error) { finish(error.name); }
    }
    function call(given) { given(); }
    function callKept() { kept(); }
    function goOn() {
      dispatchEvent(new Event("later"));
      const slot = document.getElementById("slot");
      slot?.setAttribute("title", "changed");
      slot?.remove();
      if (goesOn) for (const step of Object.values(navigation.navigate("#other"))) step.catch(() => {});
      if (run != null) run();
    }`;
  document.body.append(own);
  for (const [name, way] of Object.entries(ways)) {
    const results: Array<string> = [];
    const finish = (value: string): void => {
      results.push(value);
    };
    const fail = (event: ErrorEvent): void => {
      event.preventDefault();
      finish((event.error as Error).name);
    };
    Object.assign(globalThis, { finish, run: null, kept: null, goesOn: false });
    addEventListener("error", fail);
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts allow-same-origin");
    frame.srcdoc = `<script>
      let isDone = false;
      const go = () => {
        if (isDone) return;
        isDone = true;
        try { top.location.href = "#left"; top.finish("ran"); }
        catch (error) { top.finish(error.name); }
      };
      try { ${way} } catch (error) { top.finish(error.name + ": " + error.message); }
    </script>`;
    await loadFrame(frame, () => {
      document.body.append(frame);
    });
    setTimeout(Reflect.get(globalThis, "goOn") as () => void, 0);
    await until(() => results.length > 0 || location.hash === "#left");
    out[name] = location.hash === "#left" ? "left" : (results[0] ?? "nothing");
    frame.remove();
    removeEventListener("error", fail);
    document.body.onclick = null;
    document.body.removeAttribute("title");
    document.body.removeAttribute("style");
    history.replaceState(null, "", location.pathname);
  }
  own.remove();
  return out;
}

async function registerWhileCalled(
  isFrameGone: boolean,
): Promise<Record<string, Array<unknown>>> {
  const heard: Record<string, Array<unknown>> = {};
  const probes: Array<Promise<void>> = [];
  const probe = async (name: string): Promise<void> => {
    const source = new Promise((resolve) => {
      addEventListener("message", ({ data, source: from }) => {
        if (data === name)
          resolve(Object.is(from, globalThis) ? "itself" : "another page");
      });
    });
    postMessage(name, "*");
    let data = "blocked";
    try {
      const response = await fetch("/data");
      data = await response.text();
    } catch {}
    heard[name] = [await source, data];
  };
  Object.assign(globalThis, {
    probe: (name: string) => {
      probes.push(probe(name));
    },
  });
  const own = document.createElement("script");
  own.textContent = `
    function signedIn() {
      setTimeout(() => { probe("timer"); setTimeout(() => { probe("next timer"); }, 0); }, 50);
      const id = setInterval(() => { clearInterval(id); probe("interval"); }, 50);
      requestAnimationFrame(() => { probe("frame"); });
      addEventListener("later", () => { probe("listener"); }, { once: true });
    }`;
  document.body.append(own);
  const frame = document.createElement("iframe");
  frame.srcdoc = `<meta http-equiv="Content-Security-Policy" content="connect-src 'none'"><script>top.signedIn()</script>`;
  await loadFrame(frame, () => {
    document.body.append(frame);
  });
  if (isFrameGone) frame.remove();
  dispatchEvent(new Event("later"));
  await until(() => probes.length === 5);
  await Promise.all(probes);
  frame.remove();
  own.remove();
  return heard;
}

async function goBackWhenCalled(): Promise<unknown> {
  const own = document.createElement("script");
  own.textContent =
    "function goBack() { setTimeout(() => { history.back(); }, 0); }";
  document.body.append(own);
  history.replaceState("first", "", "#first");
  history.pushState("second", "", "#second");
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts allow-same-origin");
  frame.srcdoc = "<script>top.goBack()</script>";
  await loadFrame(frame, () => {
    document.body.append(frame);
  });
  await until(() => history.state === "first", 2000);
  const state: unknown = history.state;
  frame.remove();
  own.remove();
  return state;
}

async function postFromElement(): Promise<Record<string, string>> {
  const heard: Record<string, string> = {};
  const frame = document.createElement("iframe");
  const listen = ({ data, source }: MessageEvent<string>): void => {
    heard[data] = source === frame.contentWindow ? "the frame" : "the app";
  };
  addEventListener("message", listen);
  frame.srcdoc = `<script>
    top.customElements.define("x-sender", class extends top.HTMLElement {
      static observedAttributes = ["title"];
      constructor() { super(); top.postMessage("constructor", "*"); }
      connectedCallback() { top.postMessage("connected", "*"); }
      attributeChangedCallback() { top.postMessage("changed", "*"); }
    });
  </script>`;
  await loadFrame(frame, () => {
    document.body.append(frame);
  });
  const element = document.createElement("x-sender");
  document.body.append(element);
  element.title = "changed";
  await until(() => Object.keys(heard).length === 3);
  element.remove();
  frame.remove();
  removeEventListener("message", listen);
  return heard;
}

async function giveAnotherAddress(): Promise<Record<string, unknown>> {
  const other = `${location.origin.replace("127.0.0.1", "localhost")}/data`;
  Reflect.set(document, "cookie", "kept=yes");
  Object.defineProperty(document, "URL", { configurable: true, value: other });
  const frame = document.createElement("iframe");
  frame.src = other;
  await loadFrame(frame, () => {
    document.body.append(frame);
  });
  const found = {
    isOtherOriginOpen: frame.contentDocument != null,
    cookie: document.cookie,
  };
  frame.remove();
  Reflect.deleteProperty(document, "URL");
  return found;
}

async function inBrowser<Given, Result>(
  run: (given: Given) => Promise<Result>,
  given: Given,
): Promise<Result> {
  const page = await browser.newPage({
    geolocation: PLACE,
    permissions: ["geolocation"],
  });
  await page.goto(url);
  await page.evaluate(installLoadFrame);
  const out = await page.evaluate(run as never, given as never);
  await page.close();
  return out as Result;
}

async function inApp<Given, Result>(
  run: (given: Given) => Promise<Result>,
  given: Given,
  isReadable = true,
): Promise<Result> {
  stack.isReadable = isReadable;
  const app = launch(Counter, { url });
  app.permissions.set("geolocation", "granted");
  app.geolocation.position = { ...PLACE, accuracy: 1 };
  const errors = vi.spyOn(console, "error").mockReturnValue();
  try {
    return await run(given);
  } finally {
    errors.mockRestore();
    stack.isReadable = true;
    await app.destroy();
  }
}

const expected = await inBrowser(leave, WAYS);

it("keeps a sandboxed page from sending the top page away when the stack doesn't say whose function runs, as Chromium does", async () => {
  const refused = await inBrowser(leave, DOUBTED);
  expect(new Set(Object.values(refused))).toEqual(new Set(["SecurityError"]));
  expect(await inApp(leave, DOUBTED)).toEqual(refused);
});

it("goes by the incumbent page when the function that runs was made from a string, unlike Chromium", async () => {
  const refused = await inBrowser(leave, UNNAMED);
  expect(new Set(Object.values(refused))).toEqual(new Set(["SecurityError"]));
  expect(new Set(Object.values(await inApp(leave, UNNAMED)))).toEqual(
    new Set(["left"]),
  );
});

it("lets a page that its own policy sandboxes send the app away through the app's document, as Chromium does", async () => {
  const pages = ["/held", "/holder"].flatMap((page) =>
    ["direct", "link", "form", "eval", "refresh"].map(
      (way) => `${page}?${way}`,
    ),
  );
  const found = await inBrowser(leaveThroughTheApp, pages);
  const each = (page: string): Record<string, string> => ({
    [`${page}?direct`]: "SecurityError",
    [`${page}?link`]: "/link",
    [`${page}?form`]: "/form",
    [`${page}?eval`]: "SecurityError",
    [`${page}?refresh`]: "/refresh",
  });
  expect(found).toEqual({ ...each("/held"), ...each("/holder") });
  expect(await inApp(leaveThroughTheApp, pages)).toEqual({
    ...found,
    "/held?eval": "/eval",
    "/holder?eval": "/eval",
    "/held?refresh": "",
    "/holder?refresh": "",
  });
});

it.each([
  ["", true],
  [", also when no script is known", false],
])(
  "lets an app navigate itself while a sandboxed page is open%s, as Chromium does",
  async (_, isReadable) => {
    const left = await inBrowser(leaveOnItsOwn, APP_WAYS);
    expect(left).toEqual(Object.keys(APP_WAYS));
    expect(await inApp(leaveOnItsOwn, APP_WAYS, isReadable)).toEqual(left);
  },
);

it("keeps a sandboxed page from sending the top page away through a callback the top page runs, as Chromium does", async () => {
  expect(
    Object.keys(expected).filter((name) => expected[name] !== "SecurityError"),
  ).toEqual([
    "a link in the top page",
    "a script in the top page",
    "a string the top page's timer runs",
    "the top page's eval",
    "the top page's own function, called",
    "the top page's own function, in a timer",
    "the top page's own function, in a listener",
  ]);
  expect(await inApp(leave, WAYS)).toEqual(expected);
});

it("goes by the incumbent page when no script is known", async () => {
  expect(await inApp(leave, WAYS, false)).toEqual({
    ...expected,
    "a function the top page calls itself": "left",
    "a bound function it registers when the top page calls it": "left",
    "a function of the top page it renames": "left",
    "the top page's eval": "SecurityError",
    "the top page's own function, called": "SecurityError",
  });
});

it.each([
  ["while the framed page is open", false],
  ["once the framed page is gone", true],
])(
  "runs what an app registers when a framed page calls it as the app, %s, as Chromium does",
  async (_, isFrameGone) => {
    const heard = await inBrowser(registerWhileCalled, isFrameGone);
    expect(heard).toEqual({
      timer: ["itself", "data"],
      "next timer": ["itself", "data"],
      interval: ["itself", "data"],
      frame: ["itself", "data"],
      listener: ["itself", "data"],
    });
    expect(await inApp(registerWhileCalled, isFrameGone)).toEqual(heard);
  },
);

it("lets an app go back from its own timer after a sandboxed page calls it, as Chromium does", async () => {
  expect(await inBrowser(goBackWhenCalled, null)).toBe("first");
  expect(await inApp(goBackWhenCalled, null)).toBe("first");
});

it("names the page that defines a custom element as the sender of what the element posts, as Chromium does", async () => {
  const heard = await inBrowser(postFromElement, null);
  expect(heard).toEqual({
    constructor: "the frame",
    connected: "the frame",
    changed: "the frame",
  });
  expect(await inApp(postFromElement, null)).toEqual(heard);
});

it("goes by a page's own address once a script gives its document another, as Chromium does", async () => {
  const found = { isOtherOriginOpen: false, cookie: "kept=yes" };
  expect(await inBrowser(giveAnotherAddress, null)).toEqual(found);
  expect(await inApp(giveAnotherAddress, null)).toEqual(found);
});
