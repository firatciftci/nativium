import type { AXNode, Rect } from "@nativium/core/internal/a11y";
import type { HostEnv, Log, Message, Op } from "@nativium/core/internal/dev";
import type {
  BrowserServer,
  CDPSession,
  FileChooser,
  Page,
} from "playwright-core";
import {
  dragOf,
  HUB_PATH,
  pointOf,
  preferences,
} from "@nativium/core/internal/dev";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";
import { chromium, devices } from "playwright-core";

const SHORTCUTS = new Map([
  ["Undo", "ControlOrMeta+z"],
  ["Redo", "ControlOrMeta+Shift+z"],
]);

const STYLES = [
  "display",
  "position",
  "color",
  "background-color",
  "font-family",
  "font-size",
  "font-weight",
  "line-height",
  "opacity",
];

async function launch(): Promise<BrowserServer> {
  try {
    return await chromium.launchServer();
  } catch (error) {
    if (!(
      error instanceof Error &&
      error.message.includes("Executable doesn't exist")
    ))
      throw error;
  }
  process.stdout.write("Installing Chromium for the web device\n");
  const manifest = createRequire(import.meta.url).resolve(
    "playwright-core/package.json",
  );
  execFileSync(
    process.execPath,
    [
      path.join(path.dirname(manifest), "cli.js"),
      "install",
      "--only-shell",
      "chromium",
    ],
    { stdio: "inherit" },
  );
  return chromium.launchServer();
}

function advanceAnimations(milliseconds: number): void {
  for (const animation of document.getAnimations()) {
    const { currentTime } = animation;
    if (typeof currentTime === "number" && animation.playState === "running")
      animation.currentTime = currentTime + milliseconds;
  }
}

async function sweepInPage([selector, dy, milliseconds]: readonly [
  string,
  number,
  number,
]): Promise<Record<string, number>> {
  const element =
    selector === "html" || selector === "body"
      ? (document.scrollingElement ?? document.documentElement)
      : document.querySelector(selector);
  if (element == null) throw new Error(`no element matches ${selector}`);
  const start = element.scrollTop;
  const duration = Math.max(milliseconds, 100);
  const deltas: Array<number> = [];
  const work: Array<number> = [];
  let began: number | null = null;
  let previous: number | null = null;
  await new Promise<void>((resolve) => {
    const tick = (now: number): void => {
      const entered = performance.now();
      if (previous != null) deltas.push(now - previous);
      previous = now;
      began ??= now;
      const progress = Math.min(1, (now - began) / duration);
      element.scrollTop = start + dy * progress;
      work.push(performance.now() - entered);
      if (progress < 1) requestAnimationFrame(tick);
      else resolve();
    };
    requestAnimationFrame(tick);
  });
  const sorted = deltas.toSorted((a, b) => a - b);
  const interval = sorted[Math.floor(sorted.length / 2)] ?? 1000 / 60;
  let long = 0;
  let dropped = 0;
  for (const delta of deltas) {
    if (delta <= interval * 1.5) continue;
    long += 1;
    dropped += Math.round(delta / interval) - 1;
  }
  let total = 0;
  for (const value of work) total += value;
  return {
    frames: deltas.length,
    frameBudgetMilliseconds: interval,
    longFrames: long,
    droppedFrames: dropped,
    longestFrameMilliseconds: sorted.at(-1) ?? 0,
    p50FrameMilliseconds: sorted[Math.floor(sorted.length / 2)] ?? 0,
    p95FrameMilliseconds:
      sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ??
      0,
    maxScrollWorkMilliseconds: Math.max(0, ...work),
    meanScrollWorkMilliseconds: work.length === 0 ? 0 : total / work.length,
    scrolled: element.scrollTop - start,
  };
}

function followLink(url: string): void {
  const link = document.createElement("a");
  link.href = url;
  document.body.append(link);
  link.click();
  link.remove();
}

function inPage([op, args]: readonly [string, ReadonlyArray<string>]): unknown {
  const normalize = (text: string | null): string =>
    (text ?? "").replaceAll(/\s+/g, " ").trim();
  const query = (
    root: Document | ShadowRoot,
    selector: string,
  ): Element | null => {
    const found = root.querySelector(selector);
    if (found != null) return found;
    for (const element of root.querySelectorAll("*")) {
      const inner =
        element.shadowRoot == null ? null : query(element.shadowRoot, selector);
      if (inner != null) return inner;
    }
    return null;
  };
  const find = (selector: string): Element => {
    let found: Element | null = null;
    if (selector.startsWith("text=")) {
      const text = selector.slice("text=".length);
      for (const element of document.body.querySelectorAll("*")) {
        if (normalize(element.textContent) === text) found = element;
      }
    } else {
      found = query(document, selector);
    }
    if (found != null) return found;
    for (const element of document.body.querySelectorAll("*")) {
      if (normalize(element.textContent) === selector)
        throw new Error(
          `no element matches ${selector}, but an element has that exact text: select it with text=${selector}`,
        );
    }
    throw new Error(`no element matches ${selector}`);
  };
  const rect = (element: Element): Rect => {
    const box = element.getBoundingClientRect();
    return { x: box.x, y: box.y, width: box.width, height: box.height };
  };
  const describe = (element: Element): string =>
    `<${element.tagName.toLowerCase()}${element.id === "" ? "" : `#${element.id}`}${[...element.classList].map((name) => `.${name}`).join("")}>`;
  const actionable = (element: Element): { x: number; y: number } => {
    const center = (): { x: number; y: number } => {
      const box = rect(element);
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const isInside = ({ x, y }: { x: number; y: number }): boolean => {
      let current = element.parentElement;
      while (current != null && current !== document.body) {
        const style = getComputedStyle(current);
        if (/auto|scroll/.test(`${style.overflowX} ${style.overflowY}`)) {
          const box = current.getBoundingClientRect();
          const left = box.left + current.clientLeft;
          const top = box.top + current.clientTop;
          if (
            x < left ||
            y < top ||
            x >= left + current.clientWidth ||
            y >= top + current.clientHeight
          )
            return false;
        }
        current = current.parentElement;
      }
      return x >= 0 && y >= 0 && x < innerWidth && y < innerHeight;
    };
    if (!isInside(center()))
      element.scrollIntoView({
        block: "center",
        inline: "center",
        behavior: "instant",
      });
    const target = center();
    if (!isInside(target))
      throw new Error(`${describe(element)} cannot be scrolled into view`);
    let hit = document.elementFromPoint(target.x, target.y);
    while (hit?.shadowRoot != null) {
      const inner = hit.shadowRoot.elementFromPoint(target.x, target.y);
      if (inner == null || inner === hit) break;
      hit = inner;
    }
    if (hit == null || !element.contains(hit))
      throw new Error(
        `${describe(element)} is covered by ${hit == null ? "nothing that takes touches" : describe(hit)} at ${Math.round(target.x)},${Math.round(target.y)}`,
      );
    return target;
  };
  const ownText = (element: Element): string => {
    let out = "";
    for (const child of element.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) out += child.textContent ?? "";
    }
    return normalize(out);
  };
  const tree = (element: Element): Record<string, unknown> => {
    const node: Record<string, unknown> = {
      tag: element.tagName.toLowerCase(),
    };
    if (element.id !== "") node.id = element.id;
    const className = element.getAttribute("class");
    if (className != null) node.class = className;
    const isControl =
      element instanceof HTMLInputElement ||
      element instanceof HTMLTextAreaElement;
    const label = isControl
      ? (element.getAttribute("aria-label") ??
          normalize(
            [...(element.labels ?? [])]
              .map((item) => item.textContent)
              .join(" "),
          )) ||
        element.getAttribute("placeholder")
      : element.getAttribute("aria-label");
    if (label != null && label !== "") node.label = label;
    const text = ownText(element);
    if (isControl) {
      const isToggle =
        element instanceof HTMLInputElement &&
        (element.type === "checkbox" || element.type === "radio");
      if (isToggle) node.checked = element.checked;
      else node.value = element.value;
      if (document.activeElement === element) node.focused = true;
    }
    if (text !== "") node.text = text;
    node.rect = rect(element);
    const children = [...element.children]
      .filter((child) => !["SCRIPT", "STYLE"].includes(child.tagName))
      .map((child) => tree(child));
    if (children.length > 0) node.children = children;
    return node;
  };
  const [first = "body", ...rest] = args;
  switch (op) {
    case "tree": {
      return tree(
        args.length > 0 ? find(args.join(" ")) : document.documentElement,
      );
    }
    case "layout": {
      return rect(find(args.join(" ") || "html"));
    }
    case "styles": {
      const style = getComputedStyle(find(first));
      return Object.fromEntries(
        rest.map((property) => [property, style.getPropertyValue(property)]),
      );
    }
    case "focus": {
      const element = find(first);
      if (!(element instanceof HTMLElement))
        throw new TypeError(`${first} cannot take focus`);
      actionable(element);
      element.focus();
      return null;
    }
    case "value": {
      const element = find(first);
      if (element instanceof HTMLElement && element.isContentEditable)
        return { html: element.getHTML() };
      return element instanceof HTMLInputElement ||
        element instanceof HTMLTextAreaElement
        ? { value: element.value }
        : null;
    }
    case "scroll": {
      const [dx = "0", dy = "0"] = rest;
      const element =
        first === "html" || first === "body"
          ? (document.scrollingElement ?? document.documentElement)
          : find(first);
      element.scrollBy({
        left: Number(dx),
        top: Number(dy),
        behavior: "instant",
      });
      return { x: element.scrollLeft, y: element.scrollTop };
    }
    case "point": {
      return actionable(find(args.join(" ")));
    }
    default: {
      throw new Error(`unknown page op ${op}`);
    }
  }
}

type Started = { page: Page; cdp: CDPSession };

type ChromiumValue = { value?: unknown };
type ChromiumNode = {
  nodeId: string;
  ignored: boolean;
  role?: ChromiumValue;
  name?: ChromiumValue;
  description?: ChromiumValue;
  value?: ChromiumValue;
  properties?: Array<{ name: string; value: ChromiumValue }>;
  childIds?: Array<string>;
  backendDOMNodeId?: number;
};

function text(value: ChromiumValue | undefined): string {
  return typeof value?.value === "string" ? value.value : "";
}

function axNode(node: ChromiumNode, children: Array<AXNode>): AXNode {
  const out: AXNode = {
    id: node.backendDOMNodeId ?? 0,
    role: text(node.role),
    name: text(node.name),
  };
  const description = text(node.description);
  const value = text(node.value);
  if (description !== "") out.description = description;
  if (value !== "") out.value = value;
  const properties = node.properties ?? [];
  for (const property of properties) {
    if (property.value.value !== true) continue;
    if (property.name === "focusable") out.focusable = true;
    else if (property.name === "disabled") out.disabled = true;
  }
  if (children.length > 0) out.children = children;
  return out;
}

function axChildren(
  nodes: Map<string, ChromiumNode>,
  ids: Array<string>,
  depth: number,
): Array<AXNode> {
  const out: Array<AXNode> = [];
  if (depth > 512) return out;
  for (const id of ids) {
    const node = nodes.get(id);
    if (node == null || text(node.role) === "InlineTextBox") continue;
    const children = axChildren(nodes, node.childIds ?? [], depth + 1);
    if (node.ignored) out.push(...children);
    else out.push(axNode(node, children));
  }
  return out;
}

async function accessibilityTree(cdp: CDPSession): Promise<AXNode | null> {
  const { nodes } = (await cdp.send("Accessibility.getFullAXTree")) as {
    nodes: Array<ChromiumNode>;
  };
  const first = nodes[0];
  if (first == null) return null;
  const [root] = axChildren(
    new Map(nodes.map((node) => [node.nodeId, node])),
    [first.nodeId],
    0,
  );
  return root ?? null;
}

async function traverse(page: Page, op: "back" | "forward"): Promise<void> {
  const isBack = op === "back";
  const canGo = await page.evaluate(
    (back) => (back ? navigation.canGoBack : navigation.canGoForward),
    isBack,
  );
  if (!canGo) throw new Error(`there is no page to go ${op} to`);
  try {
    const isSameDocument = await page.evaluate(async (back) => {
      const entry = await (back ? navigation.back() : navigation.forward())
        .committed;
      return entry?.sameDocument === true;
    }, isBack);
    if (isSameDocument) return;
  } catch {}
  await page.waitForLoadState("load");
}

async function navigate(
  page: Page,
  op: "goto" | "back" | "forward" | "url",
  args: Array<string>,
): Promise<string> {
  switch (op) {
    case "goto": {
      const url = new URL(args.join(" ") || "/", page.url()).href;
      await page.evaluate(followLink, url);
      await page.waitForURL(url, { waitUntil: "commit" });

      break;
    }
    case "back":
    case "forward": {
      await traverse(page, op);
      break;
    }
    case "url": {
      break;
    }
  }
  return page.url();
}

async function drag(
  page: Page,
  cdp: CDPSession,
  args: Array<string>,
): Promise<ReturnType<typeof dragOf>> {
  const path = dragOf(args);
  const [x, y] = path.from;
  const [toX, toY] = path.to;
  const steps = Math.max(1, Math.round(path.duration / 16));
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x, y }],
  });
  const indices = Array.from({ length: steps }, (_, index) => index + 1);
  for (const step of indices) {
    await page.waitForTimeout(path.duration / steps);
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [
        {
          x: x + ((toX - x) * step) / steps,
          y: y + ((toY - y) * step) / steps,
        },
      ],
    });
  }
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  return path;
}

const START_LIMIT = 120_000;

export class WebDevice {
  private readonly url: string;
  private readonly logs: Array<Log> = [];
  private server: BrowserServer | null = null;
  private started: Started | null = null;
  private socket: WebSocket | null = null;
  private chooser: FileChooser | null = null;
  private isPaused = false;

  constructor(url: string) {
    this.url = url;
  }

  private async answer(id: number, op: Op, args: Array<string>): Promise<void> {
    try {
      const value = await this.drive(op, args);
      this.post({ channel: "result", id, value });
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      this.post({ channel: "result", id, error: text.split("\n", 1)[0] ?? "" });
    }
  }

  private async screenshot(
    page: Page,
    args: Array<string>,
  ): Promise<{ png: string }> {
    if (args.length > 0) await this.drive("scroll", args);
    const png = await page.screenshot();
    return { png: png.toString("base64") };
  }

  private async compose(args: Array<string>): Promise<unknown> {
    if (this.started == null) throw new Error("the browser has not started");
    const { page, cdp } = this.started;
    const [selector = "", text = "", ...marked] = args;
    await page.evaluate(inPage, ["focus", [selector]] as const);
    for (const step of marked)
      await cdp.send("Input.imeSetComposition", {
        text: step,
        selectionStart: step.length,
        selectionEnd: step.length,
      });
    await cdp.send("Input.insertText", { text });
    return page.evaluate(inPage, ["value", [selector]] as const);
  }

  private async drive(op: Op, args: Array<string>): Promise<unknown> {
    if (this.started == null) throw new Error("the browser has not started");
    const { page, cdp } = this.started;
    switch (op) {
      case "tree":
      case "layout": {
        return page.evaluate(inPage, [op, args] as const);
      }
      case "styles": {
        const [selector = "body", ...properties] = args;
        const values: Array<string> = [
          selector,
          ...(properties.length > 0 ? properties : STYLES),
        ];
        return page.evaluate(inPage, [op, values] as const);
      }
      case "a11y": {
        return accessibilityTree(cdp);
      }
      case "screenshot": {
        return this.screenshot(page, args);
      }
      case "tap": {
        const point =
          pointOf(args) ??
          ((await page.evaluate(inPage, ["point", args] as const)) as {
            x: number;
            y: number;
          });
        await page.touchscreen.tap(point.x, point.y);
        return point;
      }
      case "type": {
        const [selector = "", ...words] = args;
        await page.evaluate(inPage, ["focus", [selector]] as const);
        const text = words.join(" ").replaceAll(String.raw`\n`, "\n");
        const [first = "", ...rest] = text.split("\n");
        if (first !== "") await page.keyboard.insertText(first);
        for (const segment of rest) {
          await page.keyboard.press("Enter");
          if (segment !== "") await page.keyboard.insertText(segment);
        }
        return page.evaluate(inPage, ["value", [selector]] as const);
      }
      case "compose": {
        return this.compose(args);
      }
      case "key": {
        const [name = "", modifier] = args;
        const shortcut = SHORTCUTS.get(name) ?? name;
        await page.keyboard.press(
          modifier === "shift" ? `Shift+${shortcut}` : shortcut,
        );
        return { key: name };
      }
      case "scroll": {
        const [selector = "html", dx = "0", dy = "0"] = args;
        return page.evaluate(inPage, ["scroll", [selector, dx, dy]] as const);
      }
      case "eval": {
        return page.evaluate(args.join(" "));
      }
      case "logs": {
        return this.logs.slice(-Number(args[0] ?? 50));
      }
      case "clock": {
        return this.clock(this.started, args);
      }
      case "frames": {
        const [selector = "html", dy = "4000", milliseconds = "2000"] = args;
        return page.evaluate(sweepInPage, [
          selector,
          Number(dy),
          Number(milliseconds),
        ] as const);
      }
      case "perf": {
        const { metrics } = await cdp.send("Performance.getMetrics");
        return Object.fromEntries(
          metrics.map((metric) => [metric.name, metric.value]),
        );
      }
      case "prefer": {
        const env = preferences(args);
        await this.prefer(this.started, env);
        return env;
      }
      case "goto":
      case "back":
      case "forward":
      case "url": {
        return { url: await navigate(page, op, args) };
      }
      case "drag": {
        return drag(page, cdp, args);
      }
      case "reader": {
        throw new Error("this host has no screen reader tree");
      }
      case "choose": {
        throw new Error("the web host opens no native pickers");
      }
      case "answer": {
        throw new Error("no dialog is open");
      }
      case "pick": {
        const { chooser } = this;
        if (chooser == null) throw new Error("no file picker is open");
        this.chooser = null;
        const files = args.map(
          (arg) => JSON.parse(arg) as { name: string; path: string },
        );
        await chooser.setFiles(files.map((file) => file.path));
        return { picked: files.map((file) => file.name) };
      }
      case "surfaces":
      case "dismiss":
      case "select":
      case "longpress": {
        return this.overlay(page, op, args);
      }
      case "autoplay": {
        throw new Error(
          "the web device can't turn off Chromium's autoplay policy once Chromium runs",
        );
      }
    }
  }

  private async overlay(
    page: Page,
    op: "surfaces" | "dismiss" | "select" | "longpress",
    args: Array<string>,
  ): Promise<unknown> {
    switch (op) {
      case "surfaces": {
        return page.evaluate(() =>
          [
            ...document.querySelectorAll(
              "[data-state=open][role=dialog], [data-state=open][role=alertdialog], [role=menu], [role=tooltip], [data-state=open][data-popover-content], [data-state=open][data-link-preview-content]",
            ),
          ].map((element) => ({
            name: element.getAttribute("role") ?? "popover",
            text: element.textContent
              .replaceAll(/\s+/g, " ")
              .trim()
              .slice(0, 120),
          })),
        );
      }
      case "dismiss": {
        const [reason = "outside"] = args;
        if (reason === "escape") await page.keyboard.press("Escape");
        else await page.touchscreen.tap(2, 2);
        return { dismissed: reason };
      }
      case "select": {
        const title = args.join(" ");
        await page
          .locator(
            "[role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=option]",
          )
          .filter({ hasText: title })
          .first()
          .click();
        return { selected: title };
      }
      case "longpress": {
        const element = page.locator(args.join(" ")).first();
        const box = await element.boundingBox();
        if (box == null) throw new Error(`${args.join(" ")} is not visible`);
        await element.dispatchEvent("contextmenu", {
          clientX: box.x + box.width / 2,
          clientY: box.y + box.height / 2,
        });
        return { pressed: args.join(" ") };
      }
    }
  }

  private async clock(
    { page, cdp }: Started,
    args: Array<string>,
  ): Promise<unknown> {
    const [action, amount] = args;
    switch (action) {
      case "pause": {
        const now = await page.evaluate(() => Date.now());
        await page.clock.pauseAt(now);
        await cdp.send("Animation.enable");
        await cdp.send("Animation.setPlaybackRate", { playbackRate: 0 });
        this.isPaused = true;

        break;
      }
      case "resume": {
        await page.clock.resume();
        await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });
        this.isPaused = false;

        break;
      }
      case "advance": {
        const milliseconds = Number(amount ?? 0);
        await page.clock.runFor(milliseconds);
        await page.evaluate(advanceAnimations, milliseconds);

        break;
      }
      default: {
        break;
      }
    }
    const now = await page.evaluate(() => performance.now());
    return { now, isPaused: this.isPaused };
  }

  private async prefer(
    { page, cdp }: Started,
    { dark, reducedMotion, fontScale, width, height }: HostEnv,
  ): Promise<void> {
    if (dark != null)
      await page.emulateMedia({ colorScheme: dark ? "dark" : "light" });
    if (reducedMotion != null)
      await page.emulateMedia({
        reducedMotion: reducedMotion ? "reduce" : "no-preference",
      });
    if (fontScale != null)
      await cdp.send("Page.setFontSizes", {
        fontSizes: { standard: Math.round(16 * fontScale) },
      });
    const viewport = page.viewportSize() ?? { width: 390, height: 844 };
    await page.setViewportSize({
      width: width ?? viewport.width,
      height: height ?? viewport.height,
    });
  }

  private post(message: Message): void {
    this.socket?.send(JSON.stringify(message));
  }

  async start(limit = START_LIMIT): Promise<void> {
    this.server = await launch();
    const browser = await chromium.connect(this.server.wsEndpoint(), {
      timeout: limit,
    });
    const { userAgent, deviceScaleFactor } = devices["Pixel 7"];
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      userAgent,
      deviceScaleFactor,
      isMobile: true,
      hasTouch: true,
    });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send("Performance.enable");
    this.started = { page, cdp };
    page.on("console", (message) => {
      const level = message.type() === "warning" ? "warn" : message.type();
      this.logs.push({ level, text: message.text(), time: Date.now() });
    });
    page.on("filechooser", (chooser) => {
      this.chooser = chooser;
    });
    page.on("pageerror", (error) => {
      this.logs.push({ level: "error", text: error.message, time: Date.now() });
    });
    await page.clock.install();
    await page.goto(this.url, { waitUntil: "commit", timeout: limit });
    const socket = new WebSocket(
      new URL(HUB_PATH, this.url.replace(/^http/, "ws")),
    );
    this.socket = socket;
    const started = Promise.withResolvers<void>();
    socket.addEventListener("message", (event: MessageEvent<string>) => {
      const message = JSON.parse(event.data) as Message;
      if (message.channel === "start") started.resolve();
      else if (message.channel === "drive")
        void this.answer(message.id, message.op, message.args);
    });
    socket.addEventListener("open", () => {
      this.post({
        channel: "hello",
        role: "device",
        device: { name: "chromium", platform: "web" },
      });
    });
    socket.addEventListener("close", () => {
      started.reject(
        new Error(
          `the dev server at ${this.url} closed the browser's hub connection before starting it`,
        ),
      );
    });
    const timer = setTimeout(() => {
      started.reject(
        new Error(
          `the dev server at ${this.url} didn't start the browser in ${limit / 1000} s`,
        ),
      );
    }, limit);
    try {
      await started.promise;
    } finally {
      clearTimeout(timer);
    }
  }

  async close(): Promise<void> {
    this.socket?.close();
    await this.server?.close();
  }
}
