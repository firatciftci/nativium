import { binding } from "#binding";
import type { AXUpdate } from "./a11y.ts";
import type { HeadlessNatives } from "./headless-natives.ts";
import type { HeadlessWeb } from "./headless-web.ts";
import type { HeadlessWorkers } from "./headless-workers.ts";
import type { CoreStats, HostEnv } from "./host.ts";
import type { Profile } from "./profile.ts";
import { decode } from "./a11y.ts";
import { activate, slots, SNElement } from "./renderer.ts";

export {
  importedStyles,
  removeStyle as removeImportedStyle,
  updateStyle as updateImportedStyle,
} from "./dom/imported-styles.ts";

export type SvgCommand = {
  kind:
    | "fill"
    | "stroke"
    | "push"
    | "pop"
    | "image"
    | "shape"
    | "picture"
    | "text";
  node: number | null;
  transform: Array<number>;
  bounds: Array<number> | null;
  verbs: Array<number>;
  points: Array<number>;
  paint: string | null;
  width: number | null;
  dashes: Array<number>;
  opacity: number | null;
  clips: number;
};
export type SvgDrawing = { key: string; commands: Array<SvgCommand> };

export type NativeCore = {
  apply: (words: Uint32Array, strings: Array<string>) => boolean;
  setViewport: (
    viewport: HostEnv & { width: number; height: number; profile?: Profile },
  ) => void;
  render: () => Array<{
    id: number;
    parent: number | null;
    text: string | null;
  }>;
  attribute: (id: number, name: string) => string | null;
  layout: () => Array<number>;
  press: (id: number | null) => void;
  tick: (now: number) => number;
  animating: () => boolean;
  computed: (id: number, property: string) => string | null;
  rect: (id: number) => Array<number> | null;
  scrollSize: (id: number) => Array<number> | null;
  svgQuery: (
    id: number,
    op: number,
    text: string | null,
    args: Array<number>,
  ) => Array<number> | null;
  pseudo: (id: number, tag: string) => number | null;
  fragments: (id: number) => Array<number>;
  hitTest: (x: number, y: number) => number | null;
  hitTestSurface: (surface: number, x: number, y: number) => number | null;
  tapHighlight: (id: number) => Array<number>;
  resizeBegin: (x: number, y: number, surface?: number) => number | null;
  resizeMove: (x: number, y: number) => Array<number>;
  paintLayers: () => Array<number>;
  setSurface: (
    id: number,
    width?: number | null,
    insets?: Array<number> | null,
  ) => void;
  setViewMeasure: (
    measure:
      | ((
          node: number,
          knownWidth: number,
          knownHeight: number,
          availableWidth: number,
          availableHeight: number,
          fontSize: number,
        ) => Array<number> | null)
      | null,
  ) => void;
  setScroll: (id: number, x: number, y: number) => void;
  scroll: (id: number) => Array<number> | null;
  snap: (
    id: number,
    x: number,
    y: number,
    dx: number,
    dy: number,
  ) => Array<number> | null;
  query: (scope: number, selector: string) => Array<number> | null;
  matches: (id: number, selector: string, scope: number) => boolean | null;
  mediaMatches: (query: string, scope: number) => boolean;
  themeColor: () => string | null;
  beginPrint: (
    width: number,
    height: number,
    margins: Array<number>,
    scope: number | null,
  ) => void;
  pageGeometry: () => Array<number>;
  printRoot: () => Array<number> | null;
  pageRepeats: () => Array<number>;
  pageMargins: () => Array<PageMargin>;
  endPrint: () => void;
  svg: (id: number) => SvgDrawing | null;
  paint: (
    id: number,
    rect: Array<number>,
    scale: number,
  ) => { pixels: Uint8Array; glyphEdges: Uint8Array } | null;
  a11yTree: () => Uint8Array<ArrayBuffer>;
  a11yChanges: () => Uint8Array;
  a11yFocusOrder: () => Array<number>;
  animations: (request: string) => string;
  text: (request: string) => string;
  fonts: () => string;
  fontFaces: () => Array<{ sources: Array<{ url: string; local: boolean }> }>;
  setFontStatus: (index: number, status: number) => void;
  wantedFonts: () => Array<number>;
  wantedImages: () => Array<string>;
  requeuePendingImages: () => void;
  replacedImages: () => Array<{ node: number; url: string }>;
  setImageData: (url: string, data: Uint8Array | null) => void;
  frame: () => number;
  stats: () => CoreStats;
};

export const native = binding as {
  Core: new () => NativeCore;
  a11yRoles: () => Array<string>;
  svgSize: (data: Uint8Array) => Array<number> | null;
};
export const roles = native.a11yRoles();

export type HeadlessInternals = {
  core: NativeCore;
  natives: HeadlessNatives;
  web: HeadlessWeb;
  workers: HeadlessWorkers;
};

type App = { settle: () => void };

const registry = new WeakMap<App, HeadlessInternals>();

export function expose(app: App, state: HeadlessInternals): void {
  registry.set(app, state);
}

export function internals(app: App): HeadlessInternals {
  const state = registry.get(app);
  if (state == null) throw new Error("this is not a headless app");
  return state;
}

export function isElement(value: unknown): value is Element {
  return value instanceof SNElement;
}

export function nodeIdOf(element: Element | SNElement): number {
  return slots(own(element)).nodeId;
}

export function own(element: Element | SNElement): SNElement {
  if (element instanceof SNElement) return element;
  throw new TypeError("the element doesn't belong to this app");
}

function isDom(value: unknown): value is HTMLElement {
  return value instanceof SNElement;
}

export function dom(element: SNElement): HTMLElement {
  if (isDom(element)) return element;
  throw new TypeError("the element doesn't belong to this app");
}

export function stats(app: App): CoreStats {
  const { core } = internals(app);
  core.frame();
  return core.stats();
}

export function pseudo(
  app: App,
  element: Element | SNElement,
  tag: string,
): number | null {
  app.settle();
  return internals(app).core.pseudo(slots(own(element)).nodeId, tag) ?? null;
}

export function pointer(
  app: App,
  element: Element | SNElement,
  type: string,
): void {
  activate(own(element), type);
  app.settle();
}

export function scrollState(
  app: App,
  element: Element | SNElement,
): {
  axes: number;
  contentWidth: number;
  contentHeight: number;
  x: number;
  y: number;
} {
  app.settle();
  const state = internals(app).core.scroll(slots(own(element)).nodeId) ?? [];
  return {
    axes: state[0] ?? 0,
    contentWidth: state[1] ?? 0,
    contentHeight: state[2] ?? 0,
    x: state[3] ?? 0,
    y: state[4] ?? 0,
  };
}

export function a11yChanges(app: App): AXUpdate {
  app.settle();
  return decode(internals(app).core.a11yChanges(), roles);
}

export function finishShare(app: App, isDone: boolean): void {
  internals(app).web.finishShare(isDone);
}
export type { DeviceSystem } from "./web/user-agent.ts";

const CENTIMETER = 96 / 2.54;

export type PageMargin = {
  page: number;
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  baseline: number;
  size: number;
};

export const dialogAnswers: {
  answer:
    | ((
        kind: "alert" | "confirm" | "prompt",
        message: string,
        value: string,
      ) => string | null)
    | null;
} = { answer: null };

export const printing: {
  paper: { width: number; height: number; margins: Array<number> };
  title: string;
  inspect:
    | ((
        pages: Array<number>,
        repeats: Array<number>,
        root: Array<number> | null,
        margins: Array<PageMargin>,
      ) => void)
    | null;
} = {
  paper: {
    width: 816,
    height: 1056,
    margins: [CENTIMETER, CENTIMETER, CENTIMETER, CENTIMETER],
  },
  title: "",
  inspect: null,
};
