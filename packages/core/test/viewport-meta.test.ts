import { expect, it } from "vitest";
import { launch } from "@nativium/core/headless";

type Measured = {
  innerHeight: number;
  screenHeight: number;
  clientHeight: number;
  visualHeight: number;
  units: Record<string, number>;
  keyboardRect: Array<number>;
  overlaysContent: boolean;
  events: Array<string>;
};

const UNITS = ["vh", "dvh", "svh", "lvh", "kb", "kbt", "kbb", "safe"];
const STYLES: Record<string, string> = {
  vh: "height: 100vh",
  dvh: "height: 100dvh",
  svh: "height: 100svh",
  lvh: "height: 100lvh",
  kb: "height: env(keyboard-inset-height, 7px)",
  kbt: "height: env(keyboard-inset-top, 7px)",
  kbb: "height: env(keyboard-inset-bottom, 7px)",
  safe: "height: env(safe-area-inset-top, 7px)",
};

const measured: { read: () => Measured } = {
  read: () => {
    throw new Error("the page isn't running");
  },
};

function page(content: string, isOverlay = false) {
  return (body: HTMLElement): (() => void) => {
    const document = body.ownerDocument;
    const view = document.defaultView;
    if (view == null) throw new Error("no window");
    const meta = document.createElement("meta");
    meta.name = "viewport";
    meta.content = content;
    document.head.append(meta);
    for (const id of UNITS) {
      const probe = document.createElement("div");
      probe.id = id;
      probe.setAttribute(
        "style",
        `position: absolute; width: 1px; ${STYLES[id]}`,
      );
      body.append(probe);
    }
    const events: Array<string> = [];
    const { virtualKeyboard: keyboard } = view.navigator as Navigator & {
      virtualKeyboard: EventTarget & {
        overlaysContent: boolean;
        readonly boundingRect: DOMRect;
      };
    };
    if (isOverlay) keyboard.overlaysContent = true;
    view.addEventListener("resize", () => {
      events.push("window");
    });
    view.visualViewport?.addEventListener("resize", () => {
      events.push("visual");
    });
    keyboard.addEventListener("geometrychange", () => {
      events.push("geometry");
    });
    measured.read = () => {
      const { x, y, width, height } = keyboard.boundingRect;
      return {
        innerHeight: view.innerHeight,
        screenHeight: view.screen.height,
        clientHeight: document.documentElement.clientHeight,
        visualHeight: view.visualViewport?.height ?? -1,
        units: Object.fromEntries(
          UNITS.map((id) => [
            id,
            document.querySelector(`#${id}`)?.getBoundingClientRect().height ??
              -1,
          ]),
        ),
        keyboardRect: [x, y, width, height],
        overlaysContent: keyboard.overlaysContent,
        events: events.splice(0),
      };
    };
    return () => {
      meta.remove();
    };
  };
}

const VIEWPORT = { width: 390, height: 719, safeArea: [47, 0, 34, 0] } as const;
const KEYBOARD = 327;

function full(kb = 0, top = 0): Record<string, number> {
  return {
    vh: 719,
    dvh: 719,
    svh: 719,
    lvh: 719,
    kb,
    kbt: top,
    kbb: kb === 0 ? 0 : 719,
    safe: 0,
  };
}

it("keeps the layout viewport and shrinks the visual viewport by default", async () => {
  for (const content of [
    "width=device-width",
    "width=device-width, interactive-widget=resizes-visual",
    "width=device-width, interactive-widget=bogus",
  ]) {
    const app = launch(page(content), {
      viewport: { ...VIEWPORT, safeArea: [...VIEWPORT.safeArea] },
    });
    measured.read();
    app.keyboard(KEYBOARD);
    expect(measured.read()).toEqual({
      innerHeight: 719,
      screenHeight: 719,
      clientHeight: 719,
      visualHeight: 392,
      units: full(),
      keyboardRect: [0, 0, 0, 0],
      overlaysContent: false,
      events: ["visual"],
    });
    await app.destroy();
  }
});

it("resizes the layout viewport with interactive-widget=resizes-content", async () => {
  const app = launch(
    page("width=device-width, interactive-widget=resizes-content"),
    { viewport: { ...VIEWPORT, safeArea: [...VIEWPORT.safeArea] } },
  );
  measured.read();
  app.keyboard(KEYBOARD);
  expect(measured.read()).toEqual({
    innerHeight: 392,
    screenHeight: 719,
    clientHeight: 392,
    visualHeight: 392,
    units: {
      vh: 392,
      dvh: 392,
      svh: 392,
      lvh: 392,
      kb: 0,
      kbt: 0,
      kbb: 0,
      safe: 0,
    },
    keyboardRect: [0, 0, 0, 0],
    overlaysContent: false,
    events: ["window", "visual"],
  });
  app.keyboard(0);
  expect(measured.read()).toMatchObject({
    innerHeight: 719,
    visualHeight: 719,
    units: full(),
  });
  await app.destroy();
});

it("overlays the keyboard with overlays-content or virtualKeyboard.overlaysContent", async () => {
  for (const [content, isOverlay] of [
    ["width=device-width, interactive-widget=overlays-content", false],
    ["width=device-width", true],
  ] as const) {
    const app = launch(page(content, isOverlay), {
      viewport: { ...VIEWPORT, safeArea: [...VIEWPORT.safeArea] },
    });
    measured.read();
    app.keyboard(KEYBOARD);
    expect(measured.read()).toEqual({
      innerHeight: 719,
      screenHeight: 719,
      clientHeight: 719,
      visualHeight: 719,
      units: full(KEYBOARD, 392),
      keyboardRect: [0, 392, 390, KEYBOARD],
      overlaysContent: isOverlay,
      events: ["geometry"],
    });
    app.keyboard(KEYBOARD + 0.6);
    expect(measured.read()).toMatchObject({
      keyboardRect: [0, 392, 390, KEYBOARD],
    });
    app.keyboard(0);
    expect(measured.read()).toMatchObject({
      units: full(),
      keyboardRect: [0, 0, 0, 0],
      events: ["geometry"],
    });
    await app.destroy();
  }
});

it("reports safe-area insets only with viewport-fit=cover", async () => {
  for (const [content, top] of [
    ["width=device-width", 0],
    ["width=device-width, viewport-fit=contain", 0],
    ["width=device-width, viewport-fit=cover", 47],
  ] as const) {
    const app = launch(page(content), {
      viewport: { ...VIEWPORT, safeArea: [...VIEWPORT.safeArea] },
    });
    expect(measured.read().units.safe).toBe(top);
    await app.destroy();
  }
});
