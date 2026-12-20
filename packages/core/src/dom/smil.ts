import type { SNElement, SNNode } from "#renderer";
import {
  descendants,
  SNElement as Element,
  nodeTree,
  slots,
  smilPresence,
  watchAttributes,
} from "#renderer";
import { smilAnimate, smilControl, timelineTime } from "./animation.ts";
import { SVG_NAMESPACE } from "./interfaces.ts";
import { treeHooks } from "./lists.ts";
import { clockValue, SMIL_TAGS, timeList } from "./smil-timing.ts";

type Keyframe = Record<string, string | number>;

const LENGTHS = new Set(
  "cx cy r rx ry x y width height stroke-width stroke-dashoffset stroke-dasharray font-size letter-spacing word-spacing baseline-shift".split(
    " ",
  ),
);
const SMOOTH = new Set([
  ...LENGTHS,
  ..."fill stroke stop-color color opacity fill-opacity stroke-opacity stop-opacity stroke-miterlimit d".split(
    " ",
  ),
]);
const ATTRIBUTES = new Set([
  ...SMOOTH,
  ..."fill-rule stroke-linecap stroke-linejoin vector-effect display visibility pointer-events clip-path clip-rule mask filter text-anchor dominant-baseline alignment-baseline font-family font-weight font-style writing-mode".split(
    " ",
  ),
]);
const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

type Container = { begin: number; paused: number | null };
type Running = { id: number; svg: SNElement };

const running = new Map<SNElement, Running>();
const containers = new WeakMap<SNElement, Container>();
const explicit = new WeakMap<
  SNElement,
  { begin: number | null; end: Array<number> }
>();
const dirty = new Set<SNElement>();
const queue = { isQueued: false };

function isSmil(element: SNElement): boolean {
  return (
    slots(element).namespaceURI === SVG_NAMESPACE &&
    SMIL_TAGS.has(slots(element).tag)
  );
}

function numbers(text: string): Array<number> {
  return text
    .trim()
    .split(/[\s,]+/)
    .filter((part) => part !== "")
    .map(Number);
}

function cssValue(property: string, text: string): string {
  const value = text.trim();
  if (property === "d") return `path(${JSON.stringify(value)})`;
  if (!LENGTHS.has(property)) return value;
  return value
    .split(/[\s,]+/)
    .map((part) => (NUMBER.test(part) ? `${part}px` : part))
    .join(" ");
}

function transformValue(type: string, text: string): string | null {
  const [a = NaN, b, c] = numbers(text);
  if (Number.isNaN(a) || [b, c].some((n) => n != null && Number.isNaN(n)))
    return null;
  switch (type) {
    case "translate": {
      return `translate(${a}px, ${b ?? 0}px)`;
    }
    case "scale": {
      return `scale(${a}, ${b ?? a})`;
    }
    case "rotate": {
      const x = b ?? 0;
      const y = c ?? 0;
      return `translate(${x}px, ${y}px) rotate(${a}deg) translate(${-x}px, ${-y}px)`;
    }
    case "skewX":
    case "skewY": {
      return `${type}(${a}deg)`;
    }
    default: {
      return null;
    }
  }
}

function list(text: string | null): Array<string> {
  if (text == null) return [];
  const parts = text.split(";").map((part) => part.trim());
  if (parts.at(-1) === "") parts.pop();
  return parts;
}

type Frames = { frames: Array<Keyframe>; easing: string };

function sourceTexts(element: SNElement): Array<string> {
  if (slots(element).tag === "set") return [element.getAttribute("to") ?? ""];
  const values = element.getAttribute("values");
  if (values != null) return list(values);
  return [element.getAttribute("from"), element.getAttribute("to")].filter(
    (text) => text != null,
  );
}

function calcMode(element: SNElement, property: string): string {
  if (slots(element).tag === "set") return "discrete";
  if (property !== "transform" && !SMOOTH.has(property)) return "discrete";
  return element.getAttribute("calcMode") ?? "linear";
}

function discreteFrames(
  values: Array<Keyframe>,
  times: Array<number>,
): Frames | null {
  const count = values.length;
  const offsets =
    times.length === count ? times : values.map((_, i) => i / count);
  if (offsets[0] !== 0) return null;
  return {
    frames: [
      ...values.map((value, i) => ({
        ...value,
        offset: offsets[i] ?? 0,
        easing: "step-end",
      })),
      { ...values.at(-1), offset: 1 },
    ],
    easing: "linear",
  };
}

function smoothFrames(
  values: Array<Keyframe>,
  times: Array<number>,
  splines: Array<Array<number>> | null,
): Frames | null {
  const count = values.length;
  if (count === 1)
    return {
      frames: [
        { ...values[0], offset: 0 },
        { ...values[0], offset: 1 },
      ],
      easing: "linear",
    };
  const offsets =
    times.length === count ? times : values.map((_, i) => i / (count - 1));
  if (offsets[0] !== 0 || offsets.at(-1) !== 1) return null;
  if (splines != null && splines.length !== count - 1) return null;
  return {
    frames: values.map((value, i) => {
      const spline = splines?.[i];
      return {
        ...value,
        offset: offsets[i] ?? 0,
        easing:
          spline?.length === 4
            ? `cubic-bezier(${spline.join(", ")})`
            : "linear",
      };
    }),
    easing: "linear",
  };
}

function keyframes(
  element: SNElement,
  property: string,
  convert: (text: string) => string | null,
): Frames | null {
  const mode = calcMode(element, property);
  const converted = sourceTexts(element).map((text) => convert(text));
  if (converted.length === 0 || converted.includes(null)) return null;
  const name = property.replaceAll(/-([a-z])/g, (_, letter: string) =>
    letter.toUpperCase(),
  );
  const values = converted.map((value): Keyframe => ({ [name]: value ?? "" }));
  const isToOnly =
    slots(element).tag !== "set" &&
    element.getAttribute("values") == null &&
    element.getAttribute("from") == null;
  if (isToOnly)
    return {
      frames: [{ ...values[0], offset: 1 }],
      easing: mode === "discrete" ? "steps(2, jump-none)" : "linear",
    };
  const times = list(element.getAttribute("keyTimes")).map(Number);
  if (mode === "discrete") return discreteFrames(values, times);
  const splines =
    mode === "spline"
      ? list(element.getAttribute("keySplines")).map((text) => numbers(text))
      : null;
  return smoothFrames(values, times, splines);
}

function timing(
  element: SNElement,
): {
  delay: number;
  duration: number;
  iterations: number;
  fill: FillMode;
} | null {
  const read = (name: string): string | null => element.getAttribute(name);
  const begin = timeList(read("begin") ?? "0s").offsets;
  const delay = explicit.get(element)?.begin ?? Math.min(...begin) * 1000;
  if (!Number.isFinite(delay)) return null;
  const duration = (clockValue(read("dur") ?? "") ?? Infinity) * 1000;
  const count = read("repeatCount");
  const repeat = read("repeatDur");
  let iterations = 1;
  if (count === "indefinite" || (count == null && repeat != null))
    iterations = Infinity;
  else if (count != null && Number(count) > 0) iterations = Number(count);
  const limit = repeat == null ? null : clockValue(repeat);
  if (limit != null)
    iterations = Math.min(iterations, (limit * 1000) / duration);
  const end = [
    ...timeList(read("end") ?? "").offsets.map((offset) => offset * 1000),
    ...(explicit.get(element)?.end ?? []),
  ].filter((offset) => offset >= delay);
  if (end.length > 0)
    iterations = Math.min(iterations, (Math.min(...end) - delay) / duration);
  if (Number.isNaN(iterations)) iterations = 1;
  if (Number.isFinite(iterations) && !Number.isSafeInteger(iterations))
    iterations -= 0.001 / duration;
  return {
    delay,
    duration,
    iterations,
    fill: read("fill") === "freeze" ? "forwards" : "none",
  };
}

function targetOf(element: SNElement): SNElement | null {
  const href =
    element.getAttribute("href") ?? element.getAttribute("xlink:href");
  if (href == null) {
    const parent = nodeTree.element(element);
    return parent instanceof Element &&
      slots(parent).namespaceURI === SVG_NAMESPACE
      ? parent
      : null;
  }
  if (!href.startsWith("#")) return null;
  const root = element.getRootNode() as {
    getElementById?: (id: string) => SNElement | null;
  };
  return root.getElementById?.(href.slice(1)) ?? null;
}

function outermost(element: SNElement): SNElement {
  let found = element;
  for (
    let parent = nodeTree.element(element);
    parent != null && slots(parent).namespaceURI === SVG_NAMESPACE;
    parent = nodeTree.element(parent)
  )
    if (slots(parent).tag === "svg") found = parent;
  return found;
}

function containerOf(svg: SNElement): Container {
  const found = containers.get(svg);
  if (found != null) return found;
  const created = { begin: timelineTime(), paused: null };
  containers.set(svg, created);
  return created;
}

function place(id: number, container: Container): void {
  if (container.paused == null) smilControl(id, "startTime", container.begin);
  else smilControl(id, "currentTime", container.paused);
}

function start(element: SNElement): Running | null {
  const target = targetOf(element);
  if (target == null) return null;
  const isTransform = slots(element).tag === "animateTransform";
  const name = element.getAttribute("attributeName") ?? "";
  if (isTransform ? name !== "transform" : !ATTRIBUTES.has(name)) return null;
  const type = element.getAttribute("type") ?? "translate";
  const effect = keyframes(element, name, (text) =>
    isTransform ? transformValue(type, text) : cssValue(name, text),
  );
  const options = timing(element);
  if (effect == null || options == null) return null;
  const composite =
    element.getAttribute("additive") === "sum" ? "add" : "replace";
  const id = smilAnimate(target, effect.frames, {
    ...options,
    easing: effect.easing,
    composite,
  });
  if (id == null) return null;
  const svg = outermost(element);
  place(id, containerOf(svg));
  return { id, svg };
}

function sync(): void {
  queue.isQueued = false;
  for (const element of dirty) {
    const found = running.get(element);
    if (found != null) smilControl(found.id, "cancel");
    running.delete(element);
    const started = element.isConnected ? start(element) : null;
    if (started != null) running.set(element, started);
  }
  dirty.clear();
}

function mark(element: SNElement): void {
  dirty.add(element);
  if (queue.isQueued) return;
  queue.isQueued = true;
  queueMicrotask(sync);
}

function walk(node: SNNode): void {
  if (!smilPresence.isPresent || !(node instanceof Element)) return;
  if (isSmil(node)) mark(node);
  for (const element of descendants(node)) if (isSmil(element)) mark(element);
}

function each(svg: SNElement, act: (id: number) => void): void {
  sync();
  for (const found of running.values()) if (found.svg === svg) act(found.id);
}

export function containerTime(svg: SNElement): number {
  const container = containerOf(svg);
  return container.paused ?? timelineTime() - container.begin;
}

export function isPaused(svg: SNElement): boolean {
  return containerOf(svg).paused != null;
}

export function pauseContainer(svg: SNElement): void {
  const container = containerOf(svg);
  if (container.paused != null) return;
  container.paused = containerTime(svg);
  each(svg, (id) => smilControl(id, "pause"));
}

export function unpauseContainer(svg: SNElement): void {
  const container = containerOf(svg);
  if (container.paused == null) return;
  container.begin = timelineTime() - container.paused;
  container.paused = null;
  each(svg, (id) => place(id, container));
}

export function seekContainer(svg: SNElement, time: number): void {
  const container = containerOf(svg);
  if (container.paused == null) container.begin = timelineTime() - time;
  else container.paused = time;
  each(svg, (id) => place(id, container));
}

export function beginAt(element: SNElement, offset: number): void {
  if (!isSmil(element) || !element.isConnected) return;
  const time = containerTime(outermost(element)) + offset;
  explicit.set(element, { begin: time, end: [] });
  mark(element);
}

export function endAt(element: SNElement, offset: number): void {
  const found = explicit.get(element);
  if (!isSmil(element) || !element.isConnected) return;
  const time = containerTime(outermost(element)) + offset;
  explicit.set(element, {
    begin: found?.begin ?? null,
    end: [...(found?.end ?? []), time],
  });
  mark(element);
}

export function installSmil(): void {
  treeHooks.attached.push(walk);
  treeHooks.detaching.push(walk);
  for (const tag of SMIL_TAGS)
    watchAttributes(tag, (element) => {
      if (isSmil(element)) mark(element);
    });
}
