import type { Rect } from "#a11y";
import type { Flushed, SNParent } from "#renderer";
import { tree as axTree, decode } from "#a11y";
import { setTimelineClock, stepAnimations } from "#dom/animation";
import { isContentEditable } from "#dom/document-members";
import { loadedFrame } from "#dom/frame";
import { hasHistoryEntry } from "#dom/navigation";
import { flushFrameworks } from "#hooks";
import { host } from "#host";
import { nativeViews } from "#native-bridge";
import {
  activeElement,
  body,
  didHostKey,
  document,
  elementById,
  emulateComposition,
  emulateTyping,
  flatParentElement,
  flush,
  html,
  isTextControl,
  nodesOf,
  onFlush,
  scrollports,
  slots,
  SNElement,
  SNText,
} from "#renderer";
import Contacts from "#web/contacts.native";
import Editor from "#web/editor.native";
import { allowAutoplay } from "#web/events";
import Files from "#web/files.native";
import Forms from "#web/forms.native";
import { dismissShare, pendingShares } from "#web/share";
import type { Op } from "./protocol.ts";
import { dragOf, pointOf, preferences } from "./protocol.ts";
import { devState } from "./state.ts";

type TreeNode = {
  tag: string;
  id?: string;
  class?: string;
  label?: string;
  text?: string;
  value?: string;
  checked?: boolean;
  focused?: boolean;
  rect?: Rect;
  children?: Array<TreeNode>;
};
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
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
];

const flushes: Array<Flushed> = [];
onFlush((flushed) => {
  flushes.push(flushed);
  if (flushes.length > 200) flushes.shift();
});

const FRAME = 1000 / 60;

function timeline(action: () => void): void {
  if (host().animations != null) action();
}

function settle(): void {
  flushFrameworks();
  flush();
}

function rects(): Map<number, Rect> {
  const flat = host().layout?.() ?? [];
  const out = new Map<number, Rect>();
  for (let index = 0; index + 4 < flat.length; index += 5) {
    out.set(flat[index] ?? -1, {
      x: flat[index + 1] ?? 0,
      y: flat[index + 2] ?? 0,
      width: flat[index + 3] ?? 0,
      height: flat[index + 4] ?? 0,
    });
  }
  return out;
}

function* elements(root: SNParent): Generator<SNElement> {
  for (const child of nodesOf(root)) {
    if (!(child instanceof SNElement)) continue;
    yield child;
    yield* elements(child);
    const shadow = child.shadowRoot;
    if (shadow != null) yield* elements(shadow);
  }
}

function textOf(element: SNElement): string {
  let out = "";
  for (const child of nodesOf(element)) {
    if (child instanceof SNElement) out += textOf(child);
    else if (slots(child).kind === "text") out += child.data;
  }
  return out.replaceAll(/\s+/g, " ").trim();
}

function ownText(element: SNElement): string {
  let out = "";
  for (const child of nodesOf(element)) {
    if (child instanceof SNText) out += child.data;
  }
  return out.replaceAll(/\s+/g, " ").trim();
}

function find(selector: string): SNElement {
  if (selector.startsWith("text=")) {
    const text = selector.slice("text=".length);
    let found: SNElement | null = null;
    for (const element of elements(body)) {
      if (textOf(element) === text) found = element;
    }
    if (found != null) return found;
    throw new Error(`no element has the text ${text}`);
  }
  const element = document.querySelector(selector);
  if (element != null) return element;
  for (const host of elements(html)) {
    const found = host.shadowRoot?.querySelector(selector);
    if (found != null) return found;
  }
  for (const candidate of elements(body)) {
    if (textOf(candidate) === selector)
      throw new Error(
        `no element matches ${selector}, but an element has that exact text: select it with text=${selector}`,
      );
  }
  throw new Error(`no element matches ${selector}`);
}

function rectOf(element: SNElement): Rect {
  const rect = rects().get(slots(element).nodeId);
  if (rect == null) throw new Error(`<${slots(element).tag}> is not rendered`);
  return rect;
}

function tree(element: SNElement, layout: Map<number, Rect>): TreeNode {
  const node: TreeNode = { tag: slots(element).tag };
  const id = slots(element).attributes.get("id");
  const className = slots(element).attributes.get("class");
  const isControl =
    slots(element).tag === "input" || slots(element).tag === "textarea";
  const label = isControl
    ? labelOf(element)
    : (slots(element).attributes.get("aria-label") ?? null);
  const text = ownText(element);
  const rect = layout.get(slots(element).nodeId);
  if (id != null) node.id = id;
  if (className != null) node.class = className;
  if (label != null) node.label = label;
  if (text !== "") node.text = text;
  if (isControl) {
    if (isTextControl(element)) node.value = element.value;
    else node.checked = element.checked;
    if (activeElement() === element) node.focused = true;
  }
  if (rect != null) node.rect = rect;
  const children = [...nodesOf(element)]
    .filter((child) => child instanceof SNElement)
    .map((child) => tree(child, layout));
  if (children.length > 0) node.children = children;
  return node;
}

function labelOf(element: SNElement): string | null {
  const own = slots(element).attributes.get("aria-label");
  if (own != null) return own;
  const id = slots(element).attributes.get("id");
  for (const label of elements(html)) {
    if (slots(label).tag !== "label") continue;
    const target = slots(label).attributes.get("for");
    const isLabel =
      (id != null && target === id) ||
      (target == null && [...elements(label)].includes(element));
    const text = isLabel ? textOf(label) : "";
    if (text !== "") return text;
  }
  return slots(element).attributes.get("placeholder") ?? null;
}

function surfaceOf(element: SNElement): SNElement | null {
  for (
    let current: SNElement | null = element;
    current != null;
    current = flatParentElement(current)
  )
    if (slots(current).attributes.has("data-nativium-surface")) return current;
  return null;
}

type Point = { x: number; y: number; surface?: number };

function describe(element: SNElement): string {
  const id = slots(element).attributes.get("id");
  const className = slots(element).attributes.get("class");
  return `<${slots(element).tag}${id == null ? "" : `#${id}`}${className == null || className === "" ? "" : `.${className.trim().replaceAll(/\s+/g, ".")}`}>`;
}

function center(element: SNElement): { x: number; y: number } {
  const rect = rectOf(element);
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

function isInside(
  element: SNElement,
  { x, y }: { x: number; y: number },
): boolean {
  const [width = 0, height = 0] = host().viewport?.() ?? [];
  return [
    ...scrollports(element).map(([, port]) => port),
    { left: 0, top: 0, right: width, bottom: height },
  ].every(
    (port) =>
      x >= port.left && x < port.right && y >= port.top && y < port.bottom,
  );
}

function actionable(element: SNElement): Point {
  const surface = surfaceOf(element);
  if (!isInside(element, center(element))) {
    element.scrollIntoView({ block: "center", inline: "center" });
    settle();
  }
  const target = center(element);
  if (!isInside(element, target))
    throw new Error(`${describe(element)} cannot be scrolled into view`);
  if (surface != null) return { ...target, surface: slots(surface).nodeId };
  const hit = host().hitTest?.(target.x, target.y);
  if (hit === undefined) return target;
  const cover = hit == null ? undefined : elementById(hit);
  let current: SNParent | null = cover ?? null;
  while (current !== element && current instanceof SNElement)
    current = slots(current).parent;
  if (current !== element) {
    throw new Error(
      `${describe(element)} is covered by ${cover == null ? "nothing that takes touches" : describe(cover)} at ${Math.round(target.x)},${Math.round(target.y)}`,
    );
  }
  return target;
}

function point(args: Array<string>): Point {
  return pointOf(args) ?? actionable(find(args.join(" ")));
}

function surfaces(): unknown {
  const shares = pendingShares().map((share) => ({
    handle: 0,
    name: "share",
    text: [share.title, share.text, share.url]
      .filter((part) => part !== "")
      .join(" "),
  }));
  const views = nativeViews().map((view) => {
    const surface =
      typeof view.props.surface === "number"
        ? elementById(view.props.surface)
        : undefined;
    return {
      handle: view.handle,
      name: view.name,
      ...(surface != null && {
        surface: slots(surface).nodeId,
        text: textOf(surface).slice(0, 120),
      }),
      ...(typeof view.props.anchor === "number" && {
        anchor: view.props.anchor,
      }),
    };
  });
  return [...views, ...shares];
}

function topView(name?: string): { handle: number; name: string } {
  const views = nativeViews().filter(
    (view) =>
      (name == null || view.name === name) &&
      (view.name !== "menu" || view.props.open === true),
  );
  const top = views.at(-1);
  if (top == null) throw new Error("nothing is presented");
  return top;
}

function dismiss(args: Array<string>): unknown {
  const [reason = "outside"] = args;
  if (pendingShares().length > 0) {
    dismissShare();
    settle();
    return { dismissed: "share" };
  }
  return { dismissed: userAction(topView(), "user-dismiss", { reason }) };
}

function userAction(
  view: { handle: number; name: string },
  method: string,
  props: Record<string, unknown>,
): string {
  const call = host().native;
  if (call == null) throw new Error("this host has no native views");
  const result = call(view.handle, view.name, method, JSON.stringify(props));
  settle();
  return result;
}

async function drag(args: Array<string>): Promise<unknown> {
  const native = host();
  if (native.drag == null) throw new Error("this host cannot drag");
  const path = dragOf(args);
  native.drag(...path.from, ...path.to, path.duration);
  await new Promise((resolve) => setTimeout(resolve, path.duration + 100));
  settle();
  return path;
}

async function longpress(args: Array<string>): Promise<unknown> {
  const element = find(args.join(" "));
  const menu = nativeViews().find(
    (view) =>
      view.name === "menu" && view.props.anchor === slots(element).nodeId,
  );
  if (menu != null) {
    userAction(menu, "user-open", {});
    return { menu: menu.handle };
  }
  const native = host();
  native.dispatch?.(slots(element).nodeId, "pointerdown");
  settle();
  await new Promise((resolve) => setTimeout(resolve, 700));
  native.dispatch?.(slots(element).nodeId, "pointerup");
  settle();
  return { pressed: slots(element).nodeId };
}

function serializable(value: unknown): unknown {
  if (value === undefined) return null;
  try {
    const text = JSON.stringify(value);
    return JSON.parse(text) as unknown;
  } catch {
    return String(value);
  }
}

function clock(args: Array<string>): unknown {
  const state = devState().clock;
  const [action, amount] = args;
  switch (action) {
    case "pause": {
      state.pause();
      timeline(() => setTimelineClock(state.now()));
      break;
    }
    case "resume": {
      state.resume();
      timeline(() => setTimelineClock(null, state.offset));
      break;
    }
    case "advance": {
      const end = state.now() + Number(amount ?? 0);
      do {
        state.advance(Math.min(FRAME, end - state.now()));
        timeline(() => stepAnimations(state.now()));
        settle();
      } while (state.now() < end);
      break;
    }
    case "now":
    case undefined: {
      break;
    }
    default: {
      throw new Error(`unknown clock action ${action}`);
    }
  }
  settle();
  return { now: state.now(), isPaused: state.isPaused };
}

function perf(): unknown {
  let total = 0;
  let longest = 0;
  let words = 0;
  for (const flushed of flushes) {
    total += flushed.milliseconds;
    longest = Math.max(longest, flushed.milliseconds);
    words += flushed.words;
  }
  return {
    flushes: flushes.length,
    totalMilliseconds: total,
    longestMilliseconds: longest,
    words,
    recent: flushes.slice(-10),
    core: host().stats?.() ?? null,
  };
}

async function frames(args: Array<string>): Promise<unknown> {
  const { sweep } = host();
  if (sweep == null) throw new Error("this host cannot measure frames");
  const [selector = "html", dy = "4000", milliseconds = "2000"] = args;
  const element =
    selector === "html" || selector === "body" ? html : find(selector);
  return new Promise((resolve) => {
    sweep(slots(element).nodeId, Number(dy), Number(milliseconds), resolve);
  });
}

const KEY_NAMES: Record<string, string> = {
  Enter: "Enter",
  Space: "Space",
  Tab: "Tab",
};

const EDITOR_KEYS = new Set(["Backspace", "Undo", "Redo"]);

function keyOfCode(code: string, isShift: boolean): string {
  if (/^Key[A-Z]$/.test(code))
    return isShift ? code.slice(3) : code.slice(3).toLowerCase();
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (code === "Space") return " ";
  return code.replace(/^(Shift|Control|Alt|Meta)(?:Left|Right)$/, "$1");
}

function pressCodes(spec: string, isHeld: boolean): void {
  const codes = spec.split("+");
  const held = codes.slice(0, -1);
  const main = codes.at(-1) ?? "";
  let modifiers = 0;
  const send = (code: string, isDown: boolean, isRepeat = false): void => {
    didHostKey(
      code,
      keyOfCode(code, (modifiers & 1) !== 0),
      isDown,
      modifiers,
      isRepeat,
    );
    settle();
  };
  const bits: Record<string, number> = {
    Shift: 1,
    Control: 2,
    Alt: 4,
    Meta: 8,
  };
  for (const code of held) {
    modifiers |= bits[keyOfCode(code, false)] ?? 0;
    send(code, true);
  }
  send(main, true);
  if (isHeld) send(main, true, true);
  send(main, false);
  for (const code of held.toReversed()) {
    modifiers &= ~(bits[keyOfCode(code, false)] ?? 0);
    send(code, false);
  }
}

function press(args: Array<string>): unknown {
  const native = host();
  const [name = "", option] = args;
  const active = activeElement();
  if (active !== body && EDITOR_KEYS.has(name) && isContentEditable(active))
    return driveEditor(active, { text: "", key: name });
  const named = KEY_NAMES[name];
  const spec =
    named == null ? name : option === "shift" ? `ShiftLeft+${named}` : named;
  if (spec === "")
    throw new Error(
      "key takes Enter, Space, Tab, or physical key codes joined with +",
    );
  const isHeld = option === "hold";
  if (native.press == null) pressCodes(spec, isHeld);
  else native.press(spec, isHeld);
  settle();
  const focused = activeElement();
  return { key: name, focused: focused === body ? null : slots(focused).tag };
}

function type(args: Array<string>): unknown {
  const native = host();
  const [selector = "", ...words] = args;
  const element = find(selector);
  actionable(element);
  const text = words.join(" ").replaceAll(String.raw`\n`, "\n");
  if (slots(element).tag === "iframe") {
    if (native.type == null)
      throw new Error("this host cannot type into a frame");
    native.type(slots(element).nodeId, text);
    return null;
  }
  if (isContentEditable(element)) return driveEditor(element, { text });
  if (!isTextControl(element))
    throw new Error(`<${slots(element).tag}> does not take text`);
  if (native.type == null) emulateTyping(element, text, settle);
  else native.type(slots(element).nodeId, text);
  settle();
  return { value: element.value };
}

function driveEditor(
  element: SNElement,
  detail: { text: string; marked?: Array<string>; key?: string },
): unknown {
  if (activeElement() !== element && !element.contains(activeElement()))
    element.focus();
  settle();
  const marked = detail.marked ?? [];
  if (detail.key != null || marked.length > 0) {
    Editor.drive({ key: detail.key ?? null, text: detail.text, marked });
    settle();
    return { html: element.getHTML() };
  }
  return typeEach(element, [...detail.text]);
}

async function typeEach(
  element: SNElement,
  characters: Array<string>,
): Promise<unknown> {
  for (const text of characters) {
    Editor.drive({ key: null, text, marked: [] });
    settle();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return { html: element.getHTML() };
}

function compose(args: Array<string>): unknown {
  const native = host();
  const [selector = "", text = "", ...marked] = args;
  const element = find(selector);
  actionable(element);
  if (isContentEditable(element)) return driveEditor(element, { text, marked });
  if (!isTextControl(element))
    throw new Error(`<${slots(element).tag}> is not editable`);
  if (native.type == null) emulateComposition(element, text, marked, settle);
  else native.type(slots(element).nodeId, text, marked);
  settle();
  return { value: element.value };
}

const BASE64 = new Map(
  Array.from(
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/",
    (char, index) => [char, index],
  ),
);

function fromBase64(text: string): Uint8Array {
  const out = new Uint8Array(
    Math.floor((text.replace(/=+$/, "").length * 3) / 4),
  );
  let bits = 0;
  let value = 0;
  let index = 0;
  for (const char of text) {
    const digit = BASE64.get(char);
    if (digit == null) continue;
    value = ((value << 6) | digit) & 0xff_ff_ff;
    bits += 6;
    if (bits < 8) continue;
    bits -= 8;
    out[index++] = (value >> bits) & 0xff;
  }
  return out;
}

function hasCompletedContacts(value: string): boolean {
  if (!Contacts.supported || !value.startsWith("[")) return false;
  const chosen = JSON.parse(value) as Array<{
    name?: string;
    email?: Array<string>;
    tel?: Array<string>;
  }>;
  return Contacts.complete(
    chosen.map((contact) => ({
      name: contact.name == null ? [] : [contact.name],
      email: contact.email ?? [],
      tel: contact.tel ?? [],
      address: [],
      icon: [],
    })),
  );
}

function choose(value: string): { chose: string } {
  if (!Forms.completePicker(value) && !hasCompletedContacts(value))
    throw new Error("no picker is open");
  settle();
  return { chose: value };
}

function pick(args: Array<string>): unknown {
  const files = args.map(
    (arg) => JSON.parse(arg) as { name: string; data: string },
  );
  const isPicked = Files.complete(
    files.map(
      (file) =>
        new File([fromBase64(file.data) as Uint8Array<ArrayBuffer>], file.name),
    ),
  );
  if (!isPicked) throw new Error("no file picker is open");
  settle();
  return { picked: files.map((file) => file.name) };
}

async function screenshot(args: Array<string>): Promise<unknown> {
  const native = host();
  if (native.screenshot == null)
    throw new Error("this host cannot take screenshots");
  if (args.length > 0) scroll(args);
  return { png: await native.screenshot() };
}

function scroll(args: Array<string>): unknown {
  const native = host();
  const [selector = "html", dx = "0", dy = "0"] = args;
  const element =
    selector === "html" || selector === "body" ? html : find(selector);
  const { x, y } = slots(element).scrollPosition;
  if (native.scrollBy == null) element.scrollTo(x + Number(dx), y + Number(dy));
  else native.scrollBy(slots(element).nodeId, Number(dx), Number(dy));
  settle();
  return slots(element).scrollPosition;
}

type Router = { goto: (url: string) => Promise<boolean> };

function router(): Router | null {
  return (
    (Reflect.get(globalThis, "__nativium_router") as Router | undefined) ?? null
  );
}

async function goto(args: Array<string>): Promise<unknown> {
  const url = new URL(args.join(" ") || "/", location.href);
  const isRouted = (await router()?.goto(url.href)) ?? false;
  if (!isRouted) {
    setTimeout(() => {
      location.assign(url.href);
    }, 0);
    return { url: url.href };
  }
  settle();
  return { url: location.href };
}

async function back(): Promise<unknown> {
  const native = host();
  if (native.back == null) history.back();
  else if (!native.back()) throw new Error("there is no page to go back to");
  if (!devState().clock.isPaused)
    await new Promise<void>((resolve) => {
      addEventListener("popstate", () => resolve(), { once: true });
    });
  settle();
  return { url: location.href };
}

async function forward(): Promise<unknown> {
  if (!hasHistoryEntry(1)) throw new Error("there is no page to go forward to");
  history.forward();
  if (!devState().clock.isPaused)
    await new Promise<void>((resolve) => {
      addEventListener("popstate", () => resolve(), { once: true });
    });
  settle();
  return { url: location.href };
}

function accessibility(): unknown {
  const native = host();
  if (native.a11y == null || native.a11yRoles == null)
    throw new Error("this host has no accessibility tree");
  settle();
  return axTree(decode(new Uint8Array(native.a11y()), native.a11yRoles()));
}

type ReaderEntry = { id: number; kind: string; contents?: unknown };
type ReaderTree = { containers: Array<{ elements: Array<ReaderEntry> }> };
type FrameContents = { elements?: Array<{ frame: Array<number> }> };

function contentOrigin(element: SNElement): { x: number; y: number } {
  const rect = rectOf(element);
  const side = (property: string): number =>
    Number(
      (host().computed?.(slots(element).nodeId, property) ?? "0").replace(
        /px$/,
        "",
      ),
    ) || 0;
  return {
    x: rect.x + side("border-left-width") + side("padding-left"),
    y: rect.y + side("border-top-width") + side("padding-top"),
  };
}

async function frameContents(entry: ReaderEntry): Promise<void> {
  const element = elementById(entry.id);
  if (element == null) return;
  const contents = (await loadedFrame(element)?.read()) as
    | FrameContents
    | null
    | undefined;
  if (contents == null) return;
  const { x, y } = contentOrigin(element);
  const items = contents.elements ?? [];
  for (const item of items) {
    const [left = 0, top = 0, width = 0, height = 0] = item.frame;
    item.frame = [left + x, top + y, width, height];
  }
  entry.contents = contents;
}

async function reader(): Promise<unknown> {
  const native = host();
  if (native.reader == null)
    throw new Error("this host has no screen reader tree");
  settle();
  const tree = JSON.parse(native.reader()) as ReaderTree;
  const embedded: Array<Promise<void>> = [];
  for (const container of tree.containers) {
    const { elements } = container;
    for (const entry of elements)
      if (entry.kind === "embedded") embedded.push(frameContents(entry));
  }
  await Promise.all(embedded);
  return tree;
}

export async function drive(op: Op, args: Array<string>): Promise<unknown> {
  const native = host();
  switch (op) {
    case "tree": {
      const root = args.length > 0 ? find(args.join(" ")) : html;
      return tree(root, rects());
    }
    case "a11y": {
      return accessibility();
    }
    case "reader": {
      return reader();
    }
    case "layout": {
      return rectOf(args.length > 0 ? find(args.join(" ")) : html);
    }
    case "styles": {
      const [selector = "body", ...properties] = args;
      const element = find(selector);
      const computed = native.computed;
      if (computed == null) throw new Error("this host has no computed styles");
      return Object.fromEntries(
        (properties.length > 0 ? properties : STYLES).map((property) => [
          property,
          computed(slots(element).nodeId, property),
        ]),
      );
    }
    case "screenshot": {
      return screenshot(args);
    }
    case "autoplay": {
      allowAutoplay(true);
      return true;
    }
    case "tap": {
      if (native.tap == null) throw new Error("this host cannot tap");
      const { x, y, surface } = point(args);
      native.tap(x, y, surface);
      settle();
      return { x, y, surface };
    }
    case "drag": {
      return drag(args);
    }
    case "type": {
      return type(args);
    }
    case "compose": {
      return compose(args);
    }
    case "key": {
      return press(args);
    }
    case "scroll": {
      return scroll(args);
    }
    case "pick": {
      return pick(args);
    }
    case "choose": {
      return choose(args.join(" "));
    }
    case "answer": {
      throw new Error("no dialog is open");
    }
    case "eval": {
      return serializable(
        await Promise.resolve(globalThis.eval(args.join(" "))),
      );
    }
    case "logs": {
      return devState().logs.slice(-Number(args[0] ?? 50));
    }
    case "clock": {
      return clock(args);
    }
    case "perf": {
      return perf();
    }
    case "frames": {
      return frames(args);
    }
    case "surfaces": {
      return surfaces();
    }
    case "dismiss": {
      return dismiss(args);
    }
    case "select": {
      userAction(topView("menu"), "user-select", { title: args.join(" ") });
      return { selected: args.join(" ") };
    }
    case "longpress": {
      return longpress(args);
    }
    case "prefer": {
      if (native.setEnv == null)
        throw new Error("this host cannot change preferences");
      const env = preferences(args);
      native.setEnv(env);
      settle();
      return env;
    }
    case "goto": {
      return goto(args);
    }
    case "back": {
      return back();
    }
    case "forward": {
      return forward();
    }
    case "url": {
      return { url: location.href };
    }
  }
}

export { inspect } from "./inspector/index.ts";
