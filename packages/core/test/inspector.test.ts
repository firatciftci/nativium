import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { afterAll, expect, it, onTestFinished } from "vitest";
import { Controller, HeadlessHost, withToken } from "#dev/index";
import { sharedChromium } from "./fixtures/chromium.ts";

type Reply = {
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { message: string };
};
type Described = {
  nodeId: number;
  nodeName: string;
  localName: string;
  attributes?: Array<string>;
  children?: Array<Described>;
};

mkdirSync(fileURLToPath(new URL("fixtures/.scratch", import.meta.url)), {
  recursive: true,
});
const root = mkdtempSync(
  fileURLToPath(new URL("fixtures/.scratch/dev-inspector-", import.meta.url)),
);
cpSync(fileURLToPath(new URL("fixtures/inspector", import.meta.url)), root, {
  recursive: true,
});

const server = await createServer({
  root,
  configFile: `${root}/vite.config.ts`,
  cacheDir: `${root}/.vite`,
  mode: "development",
  logLevel: "error",
  server: { port: 0 },
});
await server.listen();
const url = server.resolvedUrls?.local[0] ?? "";
const controller = await Controller.connect(url);
const device = new HeadlessHost(url, { name: "inspected" });

class Client {
  static async open(address: string): Promise<Client> {
    const socket = new WebSocket(address);
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve, { once: true });
      socket.addEventListener("error", reject, { once: true });
    });
    return new Client(socket);
  }
  private nextId = 0;
  private readonly waiting = new Map<number, (reply: Reply) => void>();
  private readonly socket: WebSocket;
  readonly events: Array<Reply> = [];

  constructor(socket: WebSocket) {
    this.socket = socket;
    socket.addEventListener("message", (event) => {
      const reply = JSON.parse(String(event.data)) as Reply;
      if (reply.id == null) this.events.push(reply);
      else this.waiting.get(reply.id)?.(reply);
    });
  }

  async send(
    method: string,
    params: Record<string, unknown> = {},
  ): Promise<Record<string, unknown>> {
    const id = ++this.nextId;
    const reply = await new Promise<Reply>((resolve) => {
      this.waiting.set(id, resolve);
      this.socket.send(JSON.stringify({ id, method, params }));
    });
    if (reply.error != null) throw new Error(reply.error.message);
    return reply.result ?? {};
  }

  async event(method: string, since = 0): Promise<Reply> {
    for (const deadline = Date.now() + 10_000; Date.now() < deadline;) {
      const found = this.events
        .slice(since)
        .find((event) => event.method === method);
      if (found != null) return found;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`no ${method} event`);
  }

  close(): void {
    this.socket.close();
  }
}

function find(node: Described, name: string): Described | undefined {
  if (node.localName === name) return node;
  const children = node.children ?? [];
  for (const child of children) {
    const found = find(child, name);
    if (found != null) return found;
  }
  return undefined;
}

function byNodeId(node: Described, id: number): Described | undefined {
  if (node.nodeId === id) return node;
  const children = node.children ?? [];
  for (const child of children) {
    const found = byNodeId(child, id);
    if (found != null) return found;
  }
  return undefined;
}

async function json<T>(path: string): Promise<T> {
  const response = await fetch(withToken(new URL(path, url).href));
  return (await response.json()) as T;
}

await device.start();
for (const deadline = Date.now() + 60_000; Date.now() < deadline;) {
  try {
    const title = await controller.drive(
      "eval",
      ["document.querySelector('h1')?.textContent"],
      "inspected",
    );
    if (title === "Inspector") break;
  } catch {}
  await new Promise((resolve) => setTimeout(resolve, 100));
}
const [target] =
  await json<Array<{ webSocketDebuggerUrl: string }>>("/json/list");
if (target == null) throw new Error("no inspector target");
const client = await Client.open(target.webSocketDebuggerUrl);

afterAll(async () => {
  client.close();
  device.close();
  controller.close();
  await server.close();
  rmSync(root, { recursive: true, force: true });
});

it("lists the device for chrome://inspect", async () => {
  const targets = await json<Array<Record<string, string>>>("/json/list");
  expect(targets.map(({ type, title }) => [type, title])).toEqual([
    ["page", "Nativium on inspected"],
  ]);
  expect(targets[0]?.webSocketDebuggerUrl).toMatch(
    /^ws:\/\/.+\/__nativium\/inspector\/1\?token=.+$/,
  );
  const version = await json<Record<string, string>>("/json/version");
  expect(version["Protocol-Version"]).toBe("1.3");
});

type Shape = {
  name: string;
  attributes: Array<string>;
  children: Array<Shape>;
};

function shape(node: Described): Shape {
  return {
    name: node.localName,
    attributes: node.attributes ?? [],
    children: (node.children ?? [])
      .filter((child) => child.localName !== "")
      .map((child) => shape(child)),
  };
}

const COMPARED = [
  "display",
  "color",
  "padding-top",
  "margin-top",
  "font-size",
  "font-weight",
  "box-sizing",
  "position",
];

async function panels(
  send: (
    method: string,
    params?: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>,
) {
  await send("DOM.enable");
  await send("CSS.enable");
  const { root: documentNode } = (await send("DOM.getDocument", {
    depth: -1,
  })) as { root: Described };
  const body = find(documentNode, "body");
  const main = find(documentNode, "main");
  if (body == null || main == null) throw new Error("no body or main");
  const { computedStyle } = (await send("CSS.getComputedStyleForNode", {
    nodeId: main.nodeId,
  })) as { computedStyle: Array<{ name: string; value: string }> };
  const matched = (await send("CSS.getMatchedStylesForNode", {
    nodeId: main.nodeId,
  })) as {
    matchedCSSRules: Array<{
      rule: { origin: string; selectorList: { text: string } };
      matchingSelectors: Array<number>;
    }>;
  };
  const { model } = (await send("DOM.getBoxModel", {
    nodeId: main.nodeId,
  })) as { model: Record<string, Array<number>> };
  const edge = (outer: string, inner: string): number =>
    Math.round((model[inner]?.[0] ?? 0) - (model[outer]?.[0] ?? 0));
  const { result: evaluated } = (await send("Runtime.evaluate", {
    expression: "({ a: 1 })",
  })) as { result: Record<string, unknown> };
  const { nodeIds: flexIds } = (await send("DOM.getNodesForSubtreeByStyle", {
    nodeId: documentNode.nodeId,
    computedStyles: [
      { name: "display", value: "flex" },
      { name: "display", value: "grid" },
    ],
  })) as { nodeIds: Array<number> };
  const flex = flexIds.map((id) => byNodeId(documentNode, id)?.localName);
  await send("Overlay.setShowFlexOverlays", {
    flexNodeHighlightConfigs: flexIds.map((nodeId) => ({
      nodeId,
      flexContainerHighlightConfig: {
        containerBorder: { color: { r: 1, g: 2, b: 3 } },
      },
    })),
  });
  await send("Overlay.setShowFlexOverlays", { flexNodeHighlightConfigs: [] });
  const snapshot = (await send("DOMSnapshot.captureSnapshot", {
    computedStyles: ["display", "color"],
  })) as {
    strings: Array<string>;
    documents: Array<{
      nodes: { nodeName: Array<number>; nodeType: Array<number> };
      layout: {
        nodeIndex: Array<number>;
        bounds: Array<Array<number>>;
        styles: Array<Array<number>>;
        text: Array<number>;
      };
    }>;
  };
  const [captured] = snapshot.documents;
  const text = (index: number | undefined): string | undefined =>
    index == null || index < 0 ? undefined : snapshot.strings[index];
  const layouts = (captured?.layout.nodeIndex ?? []).map((node, index) => ({
    type: captured?.nodes.nodeType[node],
    name: text(captured?.nodes.nodeName[node]),
    bounds: (captured?.layout.bounds[index] ?? []).map((value) =>
      Math.round(value),
    ),
    styles: (captured?.layout.styles[index] ?? []).map((value) => text(value)),
    text: text(captured?.layout.text[index]),
  }));
  return {
    tree: shape(body),
    computed: COMPARED.map((name) => [
      name,
      computedStyle.find((property) => property.name === name)?.value,
    ]),
    rules: matched.matchedCSSRules
      .filter(({ rule }) => rule.origin === "regular")
      .map(({ rule, matchingSelectors }) => [
        rule.selectorList.text,
        matchingSelectors,
      ]),
    box: [
      edge("margin", "border"),
      edge("border", "padding"),
      edge("padding", "content"),
    ],
    object: [evaluated.type, evaluated.className, evaluated.description],
    flex,
    snapshot: [
      layouts
        .filter(({ type }) => type === 1)
        .map(({ name, bounds, styles }) => [
          name,
          bounds[0],
          bounds[2],
          styles,
        ]),
      layouts.filter(({ type }) => type === 3).map(({ text: value }) => value),
    ],
  };
}

it("matches Chrome's answers for the same page", async () => {
  const headless = await panels(async (method, params) =>
    client.send(method, params),
  );
  const browser = await sharedChromium({ channel: "chromium" });
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    const page = await context.newPage();
    const source = readFileSync(`${root}/main.ts`, "utf8").replace(
      /^console\.warn.*$/m,
      "",
    );
    await page.setContent(
      '<!doctype html><html><head><meta name="viewport" content="width=device-width"></head><body></body></html>',
    );
    await page.evaluate(source);
    const session = await context.newCDPSession(page);
    const chrome = await panels(async (method, params) =>
      session.send(method as "DOM.enable", params),
    );
    expect(headless).toEqual(chrome);
    expect(headless.flex).toEqual(["section"]);
  } finally {
    await browser.close();
  }
}, 60_000);

type Sent = (
  method: string,
  params?: Record<string, unknown>,
) => Promise<Record<string, unknown>>;

async function fetched(send: Sent, events: () => Array<Reply>) {
  await send("Network.enable");
  await send("Runtime.evaluate", {
    expression: "fetch('/data.json').then((response) => response.text())",
    awaitPromise: true,
  });
  const of = (method: string, requestId?: unknown): Reply | undefined =>
    events().find(
      ({ method: name, params }) =>
        name === method &&
        (requestId == null
          ? String(
              (params?.request as { url?: string } | undefined)?.url,
            ).endsWith("/data.json")
          : params?.requestId === requestId),
    );
  const sent = of("Network.requestWillBeSent");
  const requestId = sent?.params?.requestId;
  for (
    const deadline = Date.now() + 10_000;
    of("Network.loadingFinished", requestId) == null && Date.now() < deadline;
  )
    await new Promise((resolve) => setTimeout(resolve, 20));
  const response = of("Network.responseReceived", requestId)?.params
    ?.response as { status?: number; mimeType?: string } | undefined;
  const { body } = await send("Network.getResponseBody", { requestId });
  await send("Network.disable");
  return {
    type: sent?.params?.type,
    method: (sent?.params?.request as { method?: string } | undefined)?.method,
    status: response?.status,
    mimeType: response?.mimeType,
    isFinished: of("Network.loadingFinished", requestId) != null,
    body: JSON.parse(String(body)) as unknown,
  };
}

it("shows the app's requests in the Network panel as Chrome does", async () => {
  const headless = await fetched(
    async (method, params) => client.send(method, params),
    () => client.events,
  );
  const browser = await sharedChromium({ channel: "chromium" });
  try {
    const page = await browser.newPage();
    await page.goto(new URL("data.json", url).href);
    const session = await page.context().newCDPSession(page);
    const events: Array<Reply> = [];
    for (const method of [
      "Network.requestWillBeSent",
      "Network.responseReceived",
      "Network.loadingFinished",
    ] as const)
      session.on(method, (params) => {
        events.push({ method, params });
      });
    const chrome = await fetched(
      async (method, params) =>
        session.send(method as "Network.enable", params),
      () => events,
    );
    expect(headless).toEqual(chrome);
    expect(headless.isFinished).toBe(true);
  } finally {
    await browser.close();
  }
}, 60_000);

it("evaluates in the app and replays the console", async () => {
  await client.send("Runtime.enable");
  const logged = await client.event("Runtime.consoleAPICalled");
  expect(logged.params?.type).toBe("warning");
  expect((logged.params?.args as Array<Record<string, unknown>>)[0]).toEqual({
    type: "string",
    value: "ready",
  });
  const { result } = await client.send("Runtime.evaluate", {
    expression: "document.querySelectorAll('p').length + 1",
  });
  expect(result).toEqual({ type: "number", value: 2, description: "2" });
  const thrown = await client.send("Runtime.evaluate", {
    expression: "missing.value",
  });
  expect(thrown.exceptionDetails).toBeDefined();
  const { result: object } = (await client.send("Runtime.evaluate", {
    expression: "({ a: 1, b: 'two' })",
  })) as { result: { objectId: string } };
  const { result: properties } = await client.send("Runtime.getProperties", {
    objectId: object.objectId,
    ownProperties: true,
  });
  expect(
    (properties as Array<{ name: string }>).map(({ name }) => name),
  ).toEqual(["a", "b", "__proto__"]);
});

it("serves the DOM and applies edits live", async () => {
  const { root: documentNode } = (await client.send("DOM.getDocument", {
    depth: -1,
  })) as { root: Described };
  const main = find(documentNode, "main");
  expect(main?.attributes).toEqual(["class", "card", "id", "title"]);
  const paragraph = find(documentNode, "p");
  if (main == null || paragraph == null) throw new Error("no main or p");
  const beforeEdit = client.events.length;
  await client.send("DOM.setAttributeValue", {
    nodeId: main.nodeId,
    name: "data-edited",
    value: "yes",
  });
  expect(
    await controller.drive(
      "eval",
      ["document.querySelector('main').dataset.edited"],
      "inspected",
    ),
  ).toBe("yes");
  const modified = await client.event("DOM.attributeModified", beforeEdit);
  expect(modified.params).toEqual({
    nodeId: main.nodeId,
    name: "data-edited",
    value: "yes",
  });
  const { outerHTML } = await client.send("DOM.getOuterHTML", {
    nodeId: paragraph.nodeId,
  });
  expect(outerHTML).toBe(
    await controller.drive(
      "eval",
      ["document.querySelector('.note').outerHTML"],
      "inspected",
    ),
  );
  const beforeAppend = client.events.length;
  await controller.drive(
    "eval",
    [
      "document.querySelector('main').append(document.createElement('span')), 1",
    ],
    "inspected",
  );
  const inserted = await client.event("DOM.childNodeInserted", beforeAppend);
  expect(inserted.params).toMatchObject({
    parentNodeId: main.nodeId,
    node: { localName: "span" },
  });
  const { model } = (await client.send("DOM.getBoxModel", {
    nodeId: main.nodeId,
  })) as {
    model: { width: number; content: Array<number>; padding: Array<number> };
  };
  expect(model.width).toBeGreaterThan(0);
  expect((model.content[0] ?? 0) - (model.padding[0] ?? 0)).toBe(
    await controller.drive(
      "eval",
      [
        "parseFloat(getComputedStyle(document.querySelector('main')).paddingLeft)",
      ],
      "inspected",
    ),
  );
  await controller.drive(
    "eval",
    [
      "const main = document.querySelector('main'); main.removeAttribute('data-edited'); main.querySelector(':scope > span:last-child').remove(), 1",
    ],
    "inspected",
  );
});

type EditedStyle = { styleSheetId: string; range: Record<string, number> };

async function restyle(style: EditedStyle, text: string): Promise<EditedStyle> {
  const { styles } = (await client.send("CSS.setStyleTexts", {
    edits: [{ styleSheetId: style.styleSheetId, range: style.range, text }],
  })) as { styles: Array<EditedStyle> };
  const [next] = styles;
  if (next == null) throw new Error("no edited style");
  return next;
}

it("serves computed and matched styles, and edits them live", async () => {
  await client.send("CSS.enable");
  const { root: documentNode } = (await client.send("DOM.getDocument", {
    depth: -1,
  })) as { root: Described };
  const main = find(documentNode, "main");
  const paragraph = find(documentNode, "p");
  if (main == null || paragraph == null) throw new Error("no main or p");
  const { computedStyle } = (await client.send("CSS.getComputedStyleForNode", {
    nodeId: main.nodeId,
  })) as { computedStyle: Array<{ name: string; value: string }> };
  expect(computedStyle).toContainEqual({ name: "padding-top", value: "8px" });
  expect(computedStyle).toContainEqual({
    name: "color",
    value: "rgb(0, 0, 255)",
  });
  const matched = (await client.send("CSS.getMatchedStylesForNode", {
    nodeId: main.nodeId,
  })) as {
    matchedCSSRules: Array<{
      rule: {
        selectorList: { text: string };
        style: {
          styleSheetId: string;
          range: Record<string, number>;
          cssText: string;
        };
      };
    }>;
  };
  expect(
    matched.matchedCSSRules.map(({ rule }) => rule.selectorList.text),
  ).toEqual([".card", "#title.card"]);
  const [card] = matched.matchedCSSRules;
  if (card == null) throw new Error("no .card rule");
  const edited = await restyle(
    card.rule.style,
    "padding: 12px; color: rgb(0, 128, 0);",
  );
  onTestFinished(async () => {
    await restyle(edited, card.rule.style.cssText);
  });
  expect(
    await controller.drive(
      "eval",
      ["getComputedStyle(document.querySelector('main')).paddingTop"],
      "inspected",
    ),
  ).toBe("12px");
  const inline = (await client.send("CSS.getInlineStylesForNode", {
    nodeId: paragraph.nodeId,
  })) as {
    inlineStyle: {
      styleSheetId: string;
      range: Record<string, number>;
      cssProperties: Array<{ name: string; value: string }>;
    };
  };
  expect(inline.inlineStyle.cssProperties).toContainEqual(
    expect.objectContaining({ name: "color", value: "red" }),
  );
  await restyle(inline.inlineStyle, "color: blue");
  onTestFinished(async () => {
    await controller.drive(
      "eval",
      [
        "document.querySelector('.note').setAttribute('style', 'color: red'), 1",
      ],
      "inspected",
    );
  });
  expect(
    await controller.drive(
      "eval",
      ["getComputedStyle(document.querySelector('.note')).color"],
      "inspected",
    ),
  ).toBe("rgb(0, 0, 255)");
});

it("highlights a node on the device without showing the highlight in the tree", async () => {
  const { root: documentNode } = (await client.send("DOM.getDocument", {
    depth: -1,
  })) as { root: Described };
  const main = find(documentNode, "main");
  if (main == null) throw new Error("no main");
  const before = client.events.length;
  await client.send("Overlay.highlightNode", {
    nodeId: main.nodeId,
    highlightConfig: { contentColor: { r: 0, g: 0, b: 255, a: 0.5 } },
  });
  expect(
    await controller.drive(
      "eval",
      ["document.documentElement.lastElementChild.children.length"],
      "inspected",
    ),
  ).toBe(4);
  await client.send("Overlay.hideHighlight");
  expect(
    await controller.drive(
      "eval",
      ["document.documentElement.lastElementChild.localName"],
      "inspected",
    ),
  ).toBe("body");
  expect(
    client.events
      .slice(before)
      .filter(({ method }) => method?.startsWith("DOM.") === true),
  ).toEqual([]);
});

it("answers unknown methods with an error, as Chrome does", async () => {
  await expect(client.send("Nope.nothing")).rejects.toThrow(
    "'Nope.nothing' wasn't found",
  );
});

async function emulated(send: Sent): Promise<Array<unknown>> {
  const query = async (): Promise<unknown> => {
    const { result } = await send("Runtime.evaluate", {
      expression:
        "[matchMedia('(prefers-color-scheme: dark)').matches, matchMedia('(prefers-reduced-motion: reduce)').matches]",
      returnByValue: true,
    });
    return (result as { value?: unknown } | undefined)?.value;
  };
  const before = await query();
  const results: Array<unknown> = [];
  for (const [scheme, motion] of [
    ["dark", "reduce"],
    ["light", "no-preference"],
    ["", ""],
  ]) {
    await send("Emulation.setEmulatedMedia", {
      media: "",
      features: [
        { name: "prefers-color-scheme", value: scheme },
        { name: "prefers-reduced-motion", value: motion },
      ],
    });
    results.push(await query());
  }
  const reset = results.pop();
  expect(reset).toEqual(before);
  return results;
}

it("emulates the color scheme and reduced motion from the Rendering panel as Chrome does", async () => {
  const headless = await emulated(async (method, params) =>
    client.send(method, params),
  );
  const browser = await sharedChromium({ channel: "chromium" });
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      colorScheme: null,
      reducedMotion: null,
    });
    const page = await context.newPage();
    await page.setContent("<!doctype html><html><body></body></html>");
    const session = await context.newCDPSession(page);
    const chrome = await emulated(async (method, params) =>
      session.send(method as "DOM.enable", params),
    );
    expect(headless).toEqual(chrome);
    expect(headless).toEqual([
      [true, true],
      [false, false],
    ]);
  } finally {
    await browser.close();
  }
}, 60_000);
