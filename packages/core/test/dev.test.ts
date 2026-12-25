import { Buffer } from "node:buffer";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { afterAll, beforeAll, expect, it, onTestFinished } from "vitest";
import type { Op } from "#dev/index";
import { Controller, HeadlessHost } from "#dev/index";

type Tree = {
  tag: string;
  text?: string;
  class?: string;
  children?: Array<Tree>;
};

mkdirSync(fileURLToPath(new URL("fixtures/.scratch", import.meta.url)), {
  recursive: true,
});
const root = mkdtempSync(
  fileURLToPath(new URL("fixtures/.scratch/dev-", import.meta.url)),
);
cpSync(fileURLToPath(new URL("fixtures/dev", import.meta.url)), root, {
  recursive: true,
});
const app = `${root}/app.ts`;
const source = readFileSync(app, "utf8");
const main = `${root}/main.ts`;
const mainSource = readFileSync(main, "utf8");
const label = `${root}/label.ts`;
const config = `${root}/vite.config.ts`;
writeFileSync(
  config,
  'import { nativium } from "@nativium/vite";\n\nexport default { plugins: [nativium({ entry: "/main.ts" })] };\n',
);

function find(tree: Tree, isMatch: (node: Tree) => boolean): Tree | null {
  if (isMatch(tree)) return tree;
  const children = tree.children ?? [];
  for (const child of children) {
    const found = find(child, isMatch);
    if (found != null) return found;
  }
  return null;
}

async function until(
  isReady: () => Promise<boolean>,
  timeout = 20_000,
): Promise<void> {
  for (const deadline = Date.now() + timeout; Date.now() < deadline;) {
    try {
      if (await isReady()) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const trails = await Promise.all(
    ["headless", "second"].map(async (target) => {
      let trail: unknown;
      try {
        trail = await drive(
          "eval",
          [String.raw`__nativium_dev.hot.slice(-40).join('\n')`],
          target,
        );
      } catch (error) {
        trail = error;
      }
      return `${target}'s last hot updates and module fetches:\n${String(trail)}`;
    }),
  );
  throw new Error(`timed out\n${trails.join("\n")}`);
}

const server = await createServer({
  root,
  configFile: config,
  cacheDir: `${root}/.vite`,
  mode: "development",
  logLevel: "error",
  server: { port: 0 },
});
await server.listen();
const url = server.resolvedUrls?.local[0] ?? "";
const reloads: Array<unknown> = [];
const startupReloads: Array<unknown> = [];
const nativeHot = server.environments.native?.hot;
if (nativeHot != null) {
  const send: unknown = Reflect.get(nativeHot, "send");
  Reflect.set(nativeHot, "send", (...args: Array<unknown>) => {
    const [payload] = args;
    if (
      typeof payload === "object" &&
      payload != null &&
      Reflect.get(payload, "type") === "full-reload"
    )
      reloads.push(payload);
    if (typeof send === "function") Reflect.apply(send, nativeHot, args);
  });
}
const controller = await Controller.connect(url);
const device = new HeadlessHost(url);
const second = new HeadlessHost(url, { name: "second" });

async function drive(
  op: Op,
  args: Array<string> = [],
  target = "headless",
): Promise<unknown> {
  return controller.drive(op, args, target);
}

async function text(
  selector: string,
  target = "headless",
): Promise<string | undefined> {
  const tree = (await drive("tree", [selector], target)) as Tree;
  return tree.text;
}

beforeAll(async () => {
  await device.start();
  await until(async () => (await text(".count")) === "0", 60_000);
  await second.start();
  await until(async () => (await text(".count", "second")) === "0");
  startupReloads.push(...reloads);
}, 90_000);

afterAll(async () => {
  device.close();
  second.close();
  controller.close();
  await server.close();
  rmSync(root, { recursive: true, force: true });
});

it("finds every dependency before the first load", () => {
  expect(startupReloads).toEqual([]);
});

it("drives the app over the hub", async () => {
  const listed = async (): Promise<Array<Array<string>>> => {
    const connected = await controller.devices();
    return connected
      .map(({ name, platform }) => [name, platform])
      .toSorted(([a = ""], [b = ""]) => a.localeCompare(b));
  };
  const shared = [
    ["headless", "headless"],
    ["second", "headless"],
  ];
  await until(
    async () => JSON.stringify(await listed()) === JSON.stringify(shared),
  );
  expect(await listed()).toEqual(shared);
  const devices = await controller.devices();
  expect(
    await drive(
      "eval",
      ["1 + 1"],
      devices.find(({ name }) => name === "second")?.id,
    ),
  ).toBe(2);
  const tree = (await drive("tree")) as Tree;
  expect(find(tree, (node) => node.tag === "h1")?.text).toBe("Counter");

  await drive("tap", ["text=+"]);
  await drive("tap", ["text=+"]);
  expect(await text(".count")).toBe("2");
  await expect(drive("tap", ["Counter"])).rejects.toThrow(
    "no element matches Counter, but an element has that exact text: select it with text=Counter",
  );
  await expect(drive("tap", ["Nothing"])).rejects.toThrow(
    /^no element matches Nothing$/,
  );
  expect(await drive("styles", ["h1", "font-size"])).toEqual({
    "font-size": "20px",
  });
  const rect = (await drive("layout", [".count"])) as { x: number };
  expect(rect.x).toBeTypeOf("number");
  expect(await drive("eval", ["1 + 1"])).toBe(2);
  await expect(drive("screenshot")).rejects.toThrow("cannot take screenshots");
  const a11y = JSON.stringify(await drive("a11y"));
  expect(a11y).toContain('"role":"heading","name":"Counter","level":1');
  expect(a11y).toContain(
    '"role":"button","focusable":true,"defaultAction":true,"name":"+"',
  );
});

it("delivers CSS images to the core", async () => {
  await drive("eval", [
    `(() => {
      const box = document.createElement("div");
      box.id = "shaped";
      box.setAttribute("style", "display: flow-root; width: 300px");
      const float = document.createElement("div");
      float.setAttribute("style", "float: left; width: 100px; height: 100px; shape-outside: url(/triangle.svg)");
      const text = document.createElement("p");
      text.setAttribute("style", "margin: 0");
      text.textContent = "aa bb cc dd ee ff gg hh ii jj kk ll mm nn oo pp qq rr ss tt uu vv ww xx yy zz";
      box.append(float, text);
      document.body.append(box);
    })()`,
  ]);
  const starts = `(() => {
    const range = document.createRange();
    range.selectNodeContents(document.querySelector("#shaped p"));
    return new Set([...range.getClientRects()].map((rect) => Math.round(rect.left))).size;
  })()`;
  await until(async () => ((await drive("eval", [starts])) as number) > 2);
  await drive("eval", ['document.querySelector("#shaped").remove()']);
});

it("lists and dismisses a pending share sheet", async () => {
  await drive("eval", [
    "globalThis.shareResult = 'pending'; navigator.share({ title: 'notes', text: 'hello' }).catch((error) => { globalThis.shareResult = error.name; }); 0",
  ]);
  expect(await drive("surfaces")).toEqual([
    { handle: 0, name: "share", text: "notes hello" },
  ]);
  expect(await drive("dismiss")).toEqual({ dismissed: "share" });
  await until(
    async () => (await drive("eval", ["shareResult"])) === "AbortError",
  );
  expect(await drive("surfaces")).toEqual([]);
});

it("gives the app the same web classes that the globals use", async () => {
  expect(
    await drive("eval", [
      `(() => {
        const rect = document.body.getBoundingClientRect();
        const copy = structuredClone(rect);
        const blob = structuredClone(new Blob(["a"]));
        return [
          rect.constructor === window.DOMRect,
          copy instanceof DOMRect,
          copy.width === rect.width,
          structuredClone(new DOMRectReadOnly(1, 2, 3, 4)) instanceof DOMRectReadOnly,
          blob instanceof Blob,
          new Event("x") instanceof Event,
        ];
      })()`,
    ]),
  ).toEqual([true, true, true, true, true, true]);
});

it("passes a timer's extra arguments to its callback", async () => {
  await drive("eval", [
    "globalThis.timed = []; setTimeout((...args) => timed.push(args), 0, 'a', 2); const id = setInterval((...args) => { clearInterval(id); timed.push(args); }, 0, 'b'); 0",
  ]);
  await until(
    async () => ((await drive("eval", ["timed.length"])) as number) === 2,
  );
  expect(await drive("eval", ["timed"])).toEqual([["a", 2], ["b"]]);
  expect(
    await drive("eval", ["[setTimeout.length, setInterval.length]"]),
  ).toEqual([1, 1]);
});

it("drags a finger through the host's touch handling", async () => {
  await drive("eval", [
    "globalThis.dragged = []; for (const type of ['pointerdown', 'pointermove', 'pointerup']) document.body.addEventListener(type, (event) => dragged.push(event.type + ' ' + Math.round(event.clientX))); 0",
  ]);
  const rect = (await drive("layout", ["h1"])) as {
    x: number;
    y: number;
    height: number;
  };
  const y = String(rect.y + rect.height / 2);
  const x = rect.x + 2;
  await drive("drag", [String(x), y, String(x + 40), y, "64"]);
  expect(await drive("eval", ["dragged"])).toEqual([
    `pointerdown ${Math.round(x)}`,
    `pointermove ${Math.round(x + 10)}`,
    `pointermove ${Math.round(x + 20)}`,
    `pointermove ${Math.round(x + 30)}`,
    `pointerup ${Math.round(x + 40)}`,
  ]);
  await expect(drive("drag", ["1", "2"])).rejects.toThrow(
    "drag needs <x1> <y1> <x2> <y2>",
  );
});

it("scrolls the target of a tap or a type into view first", async () => {
  await drive("eval", [
    'globalThis.tapped = 0; const page = document.createElement(\'div\'); page.id = \'far\'; page.innerHTML = \'<div style="height: 3000px"></div><button id="below">Below</button><div id="inner" style="height: 120px; overflow: auto; border: 2px solid"><div style="height: 900px"></div><input id="deep"></div><div style="position: relative"><button id="hidden">Hidden</button><div id="veil" style="position: absolute; inset: 0" hidden></div></div>\'; document.body.append(page); document.getElementById(\'below\').addEventListener(\'click\', () => tapped++); 0',
  ]);
  await drive("tap", ["#below"]);
  expect(await drive("eval", ["tapped"])).toBe(1);
  expect(
    await drive("eval", ["document.documentElement.scrollTop > 2000"]),
  ).toBe(true);
  expect(await drive("type", ["#deep", "found"])).toEqual({ value: "found" });
  await drive("eval", [
    "document.body.insertAdjacentHTML('beforeend', '<div id=\"note\" contenteditable>ab</div>')",
  ]);
  expect(await drive("type", ["#note", String.raw`c\nd`])).toEqual({
    html: "c<div>dab</div>",
  });
  expect(await drive("compose", ["#note", "日本", "に", "にほ"])).toEqual({
    html: "c<div>d日本ab</div>",
  });
  expect(await drive("key", ["Backspace"])).toEqual({
    html: "c<div>d日ab</div>",
  });
  expect(await drive("key", ["Undo"])).toEqual({ html: "c<div>d日本ab</div>" });
  expect(await drive("key", ["Redo"])).toEqual({ html: "c<div>d日ab</div>" });
  expect(
    await drive("eval", ["document.getElementById('inner').scrollTop > 700"]),
  ).toBe(true);
  await drive("eval", ["document.getElementById('veil').hidden = false"]);
  await expect(drive("tap", ["#hidden"])).rejects.toThrow(
    "<button#hidden> is covered by <div#veil>",
  );
  await drive("eval", [
    "document.getElementById('far').remove(); scrollTo(0, 0)",
  ]);
});

function pickedFile(name: string, text: string): string {
  return JSON.stringify({ name, data: Buffer.from(text).toString("base64") });
}

it("completes an open file picker with fixture files", async () => {
  await expect(drive("pick", [pickedFile("a.txt", "a")])).rejects.toThrow(
    "no file picker is open",
  );
  await drive("eval", [
    "globalThis.picked = []; const input = document.createElement('input'); input.type = 'file'; input.multiple = true; input.id = 'picker'; input.addEventListener('change', async () => { for (const file of input.files) picked.push([file.name, await file.text()]); }); document.body.append(input); 0",
  ]);
  await drive("tap", ["#picker"]);
  expect(
    await drive("pick", [
      pickedFile("a.txt", "first"),
      pickedFile("b.txt", "second!"),
    ]),
  ).toEqual({ picked: ["a.txt", "b.txt"] });
  await until(
    async () => ((await drive("eval", ["picked.length"])) as number) === 2,
  );
  expect(await drive("eval", ["picked"])).toEqual([
    ["a.txt", "first"],
    ["b.txt", "second!"],
  ]);
});

it("runs timers on the seekable clock", async () => {
  await drive("clock", ["pause"]);
  onTestFinished(async () => {
    await drive("clock", ["resume"]);
  });
  await drive("eval", [
    "setTimeout(() => console.log('fired on the seekable clock'), 1000), 0",
  ]);
  await drive("clock", ["advance", "999"]);
  const before = (await drive("logs")) as Array<{ text: string }>;
  expect(before.some((log) => log.text === "fired on the seekable clock")).toBe(
    false,
  );
  await drive("clock", ["advance", "1"]);
  const after = (await drive("logs")) as Array<{ text: string }>;
  expect(after.some((log) => log.text === "fired on the seekable clock")).toBe(
    true,
  );
});

it("logs an error that an event listener throws", async () => {
  const reported = await drive("eval", [
    "globalThis.reported = 0; addEventListener('error', () => { reported += 1 }, { once: true }); addEventListener('message', () => { throw new Error('listener failed') }, { once: true }); dispatchEvent(new Event('message')), reported",
  ]);
  expect(reported).toBe(1);
  onTestFinished(async () => {
    await drive("eval", ["document.querySelector('pre')?.click(), 0"]);
  });
  const logs = (await drive("logs")) as Array<{ level: string; text: string }>;
  expect(
    logs.some(
      (log) =>
        log.level === "error" &&
        log.text.startsWith("Uncaught Error: listener failed"),
    ),
  ).toBe(true);
});

it("hot-swaps an edited module on every device", async () => {
  second.latency = 200;
  onTestFinished(() => {
    second.latency = 0;
  });
  const edited = source.replace("<h1>Counter</h1>", "<h1>Tally</h1>");
  writeFileSync(app, edited);
  await new Promise((resolve) => setTimeout(resolve, 120));
  writeFileSync(app, `${edited}\n`);
  await until(async () => (await text("h1")) === "Tally");
  await until(async () => (await text("h1", "second")) === "Tally");
  onTestFinished(async () => {
    writeFileSync(app, source);
    await until(async () => (await text("h1")) === "Counter");
    await until(async () => (await text("h1", "second")) === "Counter");
  });
  expect(await text(".count")).toBe("0");
  expect(await drive("styles", ["h1", "font-size"], "second")).toEqual({
    "font-size": "20px",
  });
  const perf = (await drive("perf")) as {
    flushes: number;
    core: { restyled: number } | null;
  };
  expect(perf.flushes).toBeGreaterThan(0);
  expect(perf.core?.restyled).toBeTypeOf("number");
});

it("re-evaluates the accepting module when a dependency changes", async () => {
  expect(await text(".label")).toBe("Label");
  for (const next of ["Edited", "Edited again"]) {
    writeFileSync(label, `export const LABEL = ${JSON.stringify(next)};\n`);
    await until(async () => (await text(".label")) === next);
    await until(async () => (await text(".label", "second")) === next);
  }
});

it("navigates through location with the goto, back, and url ops", async () => {
  const traveler = new HeadlessHost(url, { name: "traveler" });
  onTestFinished(() => {
    traveler.close();
  });
  await traveler.start();
  await until(async () => (await text(".count", "traveler")) === "0");
  await expect(drive("back", [], "traveler")).rejects.toThrow(
    "there is no page to go back to",
  );
  const target = new URL("/settings?tab=2", url).href;
  expect(await drive("goto", ["/settings?tab=2"], "traveler")).toEqual({
    url: target,
  });
  await until(async () => {
    const { url: current } = (await drive("url", [], "traveler")) as {
      url: string;
    };
    return current === target && (await text(".count", "traveler")) === "0";
  });
});

it("navigates when an app assigns to location, self.location, or document.location", async () => {
  const assigner = new HeadlessHost(url, { name: "assigner" });
  onTestFinished(() => {
    assigner.close();
  });
  await assigner.start();
  await until(async () => (await text(".count", "assigner")) === "0");
  for (const target of [
    "globalThis.location",
    "location",
    "self.location",
    "document.location",
  ]) {
    const hash = `#${target}`;
    assigner.evaluate(`${target} = ${JSON.stringify(hash)}`);
    expect(assigner.evaluate("location.hash")).toBe(hash);
  }
  expect(
    assigner.evaluate(
      'Object.getOwnPropertyDescriptor(globalThis, "location").get.call(undefined) === location',
    ),
  ).toBe(true);
  expect(() =>
    assigner.evaluate(
      'Object.getOwnPropertyDescriptor(globalThis, "location").get.call({})',
    ),
  ).toThrow("Illegal invocation");
  assigner.evaluate("globalThis.wasHere = true");
  assigner.evaluate('window.location = "/settings?tab=3"');
  await until(
    async () =>
      assigner.evaluate("globalThis.wasHere") == null &&
      (await text(".count", "assigner")) === "0",
  );
  expect(assigner.evaluate("location.href")).toBe(
    new URL("/settings?tab=3", url).href,
  );
});

it("keeps the URL when a full reload restarts the app", async () => {
  const devices = ["headless", "second"];
  for (const target of devices)
    await drive(
      "eval",
      [
        'history.pushState(null, "", "/pushed"), sessionStorage.setItem("tab", "2"), globalThis.beforeReload = true',
      ],
      target,
    );
  writeFileSync(main, `${mainSource}export {};\n`);
  for (const target of devices) {
    await until(
      async () =>
        (await drive("eval", ["globalThis.beforeReload"], target)) == null,
    );
    await until(async () => (await text(".count", target)) === "0");
    expect(await drive("url", [], target)).toEqual({
      url: new URL("/pushed", url).href,
    });
    expect(await drive("eval", ['sessionStorage.getItem("tab")'], target)).toBe(
      "2",
    );
  }
});

it("starts a new app session with empty sessionStorage", async () => {
  const restarted = new HeadlessHost(url, { name: "restarted" });
  onTestFinished(() => {
    restarted.close();
  });
  await restarted.start();
  await until(async () => (await text(".count", "restarted")) === "0");
  expect(
    await drive("eval", ['sessionStorage.getItem("tab")'], "restarted"),
  ).toBeNull();
});

it("waits for a named device that connects after the request", async () => {
  const late = new HeadlessHost(url, { name: "late" });
  onTestFinished(() => {
    late.close();
  });
  const answer = drive("eval", ["1 + 1"], "late");
  await late.start();
  expect(await answer).toBe(2);
});

it("drives a device's only window by the device name, and asks for one when it has several", async () => {
  const only = new HeadlessHost(url, { name: "lab 12" });
  onTestFinished(() => {
    only.close();
  });
  await only.start();
  expect(await drive("eval", ["1 + 1"], "lab")).toBe(2);
  const other = new HeadlessHost(url, { name: "lab 13" });
  onTestFinished(() => {
    other.close();
  });
  await other.start();
  await expect(drive("eval", ["1 + 1"], "lab")).rejects.toThrow(
    "more than one device",
  );
  expect(await drive("eval", ["2 + 2"], "lab 13")).toBe(4);
});

it("fails the requests of a device that disconnects", async () => {
  const leaving = new HeadlessHost(url, { name: "leaving" });
  onTestFinished(() => {
    leaving.close();
  });
  await leaving.start();
  const pending = expect(
    drive(
      "eval",
      ["globalThis.waiting = true, new Promise(() => {})"],
      "leaving",
    ),
  ).rejects.toThrow("leaving disconnected");
  await until(async () => leaving.evaluate("globalThis.waiting") === true);
  leaving.close();
  await pending;
});

it("bundles a module worker from the dev server and reloads when it changes", async () => {
  expect(await drive("eval", ['askWorker("worker")'])).toBe("Hello, worker");
  writeFileSync(`${root}/greeting.ts`, 'export const GREETING = "Hi";\n');
  await until(
    async () => (await drive("eval", ['askWorker("worker")'])) === "Hi, worker",
  );
});
