import { afterEach, beforeEach, expect, it } from "vitest";
import type { Headless, HeadlessViewport } from "@nativium/core/headless";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

const session: { app: Headless | null } = { app: null };

beforeEach(() => {
  session.app = launch(Counter);
});

afterEach(async () => {
  await session.app?.destroy();
});

type Change = [
  name: string,
  query: string,
  on: Partial<HeadlessViewport>,
  off: Partial<HeadlessViewport>,
];

const CHANGES: Array<Change> = [
  [
    "dark mode",
    "(prefers-color-scheme: dark)",
    { dark: true },
    { dark: false },
  ],
  [
    "reduced motion",
    "(prefers-reduced-motion: reduce)",
    { reducedMotion: true },
    { reducedMotion: false },
  ],
  [
    "contrast",
    "(prefers-contrast: more)",
    { moreContrast: true },
    { moreContrast: false },
  ],
  ["text size", "(max-width: 20em)", { fontScale: 2 }, { fontScale: 1 }],
  [
    "orientation",
    "(orientation: landscape)",
    { width: 844, height: 390 },
    { width: 390, height: 844 },
  ],
  [
    "a mouse's pointer",
    "(any-pointer: fine)",
    { anyFinePointer: true },
    { anyFinePointer: false },
  ],
  [
    "a mouse's hover",
    "(any-hover: hover)",
    { anyHover: true },
    { anyHover: false },
  ],
];

it.each(CHANGES)(
  "tells an idle page about a change of %s once and repaints it",
  (_name, query, on, off) => {
    const style = document.createElement("style");
    style.textContent = `p { opacity: 1 } @media ${query} { p { opacity: 0.5 } }`;
    document.head.append(style);
    const text = document.createElement("p");
    document.body.append(text);
    const heard: Array<string> = [];
    matchMedia(query).addEventListener("change", ({ matches }) => {
      heard.push(`${matches} ${getComputedStyle(text).opacity}`);
    });
    session.app?.settle();
    session.app?.prefer(on);
    expect(heard).toEqual(["true 0.5"]);
    session.app?.prefer(on);
    expect(heard).toEqual(["true 0.5"]);
    session.app?.prefer(off);
    expect(heard).toEqual(["true 0.5", "false 1"]);
  },
);

it.each(CHANGES)(
  "tells the page about a change of %s once when the DOM changes with it",
  async (_name, query, on) => {
    const heard: Array<boolean> = [];
    matchMedia(query).addEventListener("change", ({ matches }) => {
      heard.push(matches);
      document.body.append(document.createElement("p"));
    });
    document.body.append(document.createElement("p"));
    session.app?.prefer(on);
    await Promise.resolve();
    session.app?.settle();
    expect(heard).toEqual([true]);
  },
);

it("tells a frame's lists about a change and repaints the frame", () => {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const inner = frame.contentDocument;
  const view = frame.contentWindow;
  if (inner == null || view == null) throw new Error("no frame document");
  const style = inner.createElement("style");
  style.textContent =
    "@media (prefers-color-scheme: dark) { body { opacity: 0.5 } }";
  inner.head.append(style);
  const heard: Array<string> = [];
  view
    .matchMedia("(prefers-color-scheme: dark)")
    .addEventListener("change", ({ matches }) => {
      heard.push(`${matches} ${view.getComputedStyle(inner.body).opacity}`);
    });
  session.app?.settle();
  session.app?.prefer({ dark: true });
  expect(heard).toEqual(["true 0.5"]);
  session.app?.prefer({ dark: false });
  expect(heard).toEqual(["true 0.5", "false 1"]);
});
