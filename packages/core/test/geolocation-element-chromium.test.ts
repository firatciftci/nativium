import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { walk } from "#a11y";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

const { context: PHONE, meta: PHONE_META } = inject("phone");

const ORIGIN = "https://app.test/";
const PLACE = { latitude: 41.8919, longitude: -87.6051, accuracy: 15 };
const browser = await chromium.connect(inject("chromium"));

afterAll(async () => {
  await browser.close();
});

type Page = Awaited<ReturnType<typeof browser.newPage>>;

async function open(isGranted: boolean): Promise<Page> {
  const page = await browser.newPage({
    ...PHONE,
    geolocation: PLACE,
    permissions: isGranted ? ["geolocation"] : [],
  });
  await page.route(`${ORIGIN}**`, async (route) =>
    route.fulfill({
      body: `<!doctype html><html><head>${PHONE_META}</head><body></body></html>`,
      contentType: "text/html",
    }),
  );
  await page.goto(ORIGIN);
  return page;
}

const CASES = [
  "",
  "padding: 50px",
  "padding: 4px 30px 2px 10px",
  "padding: 0",
  "height: 100px",
  "height: 30px; padding: 20px",
  "width: 10px",
  "width: 300px",
  "width: 300px; border: none",
  "width: 1000px; border: none",
  "border-color: #eee",
  "min-height: 5px; max-height: 200px",
  "min-height: 30px",
  "max-width: 50px",
  "font-weight: 100",
  "font-weight: 900",
  "font-style: oblique 20deg",
  "font-style: italic",
  "letter-spacing: 10px",
  "letter-spacing: -5px",
  "word-spacing: 30px",
  "word-spacing: -3px",
  "border-width: 20px",
  "border-radius: 30px 10px",
  "border-radius: 50%",
  "cursor: text",
  "cursor: not-allowed",
  "outline-offset: -5px",
  "box-shadow: inset 0 0 3px red",
  "box-shadow: 0 0 3px red",
  "display: block",
  "display: flex",
  "font-size: 10px",
  "font-size: 60px",
  "box-sizing: border-box",
  "opacity: 0.5",
  "line-height: 50px",
  "text-decoration: underline",
  "--x: 7px; margin-left: var(--x)",
  "margin-left: 7px",
  "padding-inline-start: 30px",
];

const PROPERTIES = [
  "display",
  "box-sizing",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "border-top-width",
  "border-top-style",
  "border-top-left-radius",
  "border-top-right-radius",
  "background-color",
  "cursor",
  "font-weight",
  "font-style",
  "letter-spacing",
  "word-spacing",
  "min-height",
  "max-height",
  "min-width",
  "max-width",
  "vertical-align",
  "outline-offset",
  "box-shadow",
  "opacity",
  "text-decoration-line",
  "margin-left",
];

const ICON = ["display", "height", "width", "margin-right", "min-height"];

type Sample = {
  css: string;
  values: Array<string>;
  icon: Array<string>;
  width: number;
  height: number;
};

function sample(
  cases: Array<string>,
  properties: Array<string>,
  icon: Array<string>,
): Array<Sample> {
  const results: Array<Sample> = [];
  for (const css of cases) {
    const element = document.createElement("geolocation");
    element.setAttribute("style", css);
    element.textContent = "fallback";
    document.body.replaceChildren(element);
    const style = getComputedStyle(element);
    const part = getComputedStyle(element, "::permission-icon");
    const rect = element.getBoundingClientRect();
    results.push({
      css,
      values: properties.map((name) => style.getPropertyValue(name)),
      icon: icon.map((name) => part.getPropertyValue(name)),
      width: rect.width,
      height: rect.height,
    });
  }
  document.body.replaceChildren();
  return results;
}

const TEXT_METRICS = new Set([
  "letter-spacing: 10px",
  "letter-spacing: -5px",
  "word-spacing: 30px",
  "font-weight: 900",
]);

function px(value = "0"): number {
  return Number(/^-?[\d.]+(?:e-?\d+)?/.exec(value)?.[0] ?? 0);
}

function geometry(samples: Array<Sample>): Array<Array<number>> {
  const sizes = samples.map(({ values, icon, width }) => {
    const content =
      width -
      px(values[3]) -
      px(values[5]) -
      2 * (values[7] === "none" ? 0 : px(values[6]));
    return [content, content - px(icon[2]) - px(icon[3])];
  });
  const [baseContent = 1, baseText = 1] = sizes[0] ?? [];
  return samples.map(({ css }, index) => {
    const [content = 0, text = 0] = sizes[index] ?? [];
    const scale = Number(/font-size: (\d+)px/.exec(css)?.[1] ?? 16) / 16;
    return [content, text / baseText / scale, content / baseContent];
  });
}

function mismatches(
  actual: Array<Sample>,
  expected: Array<Sample>,
): Array<unknown> {
  const ours = geometry(actual);
  const theirs = geometry(expected);
  const found: Array<unknown> = [];
  for (const [index, { css }] of actual.entries()) {
    if (TEXT_METRICS.has(css)) continue;
    const got = ours[index] ?? [];
    const want = theirs[index] ?? [];
    const tolerances = [0.05, 0.002, 0.002];
    const isClose = tolerances.some(
      (tolerance, slot) =>
        Math.abs((got[slot] ?? 0) - (want[slot] ?? 0)) <= tolerance,
    );
    if (!isClose) found.push([css, got, want]);
  }
  return found;
}

function styles(samples: Array<Sample>): Array<unknown> {
  return samples.map(({ css, values, icon, height }) => [
    css,
    values,
    icon,
    Math.round(height * 10) / 10,
  ]);
}

it("clamps the element's style like Chromium", async () => {
  const page = await open(false);
  const expected = await page.evaluate<Array<Sample>>(
    `(${String(sample)})(${JSON.stringify(CASES)}, ${JSON.stringify(PROPERTIES)}, ${JSON.stringify(ICON)})`,
  );
  await page.close();
  const app = launch(Counter);
  const actual = sample(CASES, PROPERTIES, ICON);
  await app.destroy();
  expect(styles(actual)).toEqual(styles(expected));
  expect(mismatches(actual, expected)).toEqual([]);
});

const VALIDITY = [
  "<geolocation></geolocation>",
  '<geolocation style="margin-left: -2px"></geolocation>',
  '<geolocation style="margin-left: -5px"></geolocation>',
  '<geolocation></geolocation><div style="position: absolute; left: 0; top: 0; width: 10px; height: 10px; background: red"></div>',
  '<div style="opacity: 0.5"><geolocation></geolocation></div>',
  '<div style="filter: blur(1px)"><geolocation></geolocation></div>',
  '<div style="transform: rotate(5deg)"><geolocation></geolocation></div>',
  '<div style="transform: scale(1.1); transform-origin: 0 0"><geolocation></geolocation></div>',
  '<div style="overflow: hidden; width: 50px"><geolocation></geolocation></div>',
  '<geolocation style="color: #777; background-color: #888"></geolocation>',
  '<geolocation style="color: white; background-color: black"></geolocation>',
  '<geolocation style="display: inline"></geolocation>',
  '<geolocation style="display: grid"></geolocation>',
  '<geolocation style="display: table-cell"></geolocation>',
  '<geolocation style="font-size: 12px"></geolocation>',
  '<geolocation style="font-size: 13px"></geolocation>',
  '<geolocation lang="ko" style="font-size: 48px"></geolocation>',
  '<geolocation lang="ko" style="font-size: 49px"></geolocation>',
  '<geolocation style="background-color: rgb(239 239 239 / 0.9)"></geolocation>',
  '<div style="mask-image: linear-gradient(black, black)"><geolocation></geolocation></div>',
  '<geolocation style="visibility: hidden"></geolocation>',
  '<geolocation style="display: none"></geolocation>',
  '<div style="position: absolute; top: 2000px"><geolocation></geolocation></div>',
  '<geolocation style="display: inline"></geolocation><div style="position: absolute; left: 0; top: 6px; width: 17px; height: 10.5px; background: red"></div>',
  '<geolocation style="color: #777; background-color: #888"></geolocation><div style="position: absolute; left: 0; top: 0; width: 300px; height: 80px; background: red"></div>',
];
const ROWS = 9;

async function validity(
  cases: Array<[number, string]>,
): Promise<Array<unknown>> {
  type Capability = HTMLElement & { isValid: boolean; invalidReason: string };
  const watched: Array<[number, Capability, Array<string>]> = [];
  let changed = performance.now();
  for (const [index, markup] of cases) {
    const row = document.createElement("div");
    row.setAttribute(
      "style",
      `position: absolute; left: 0; top: ${(index % 9) * 90}px`,
    );
    row.innerHTML = markup;
    const element = row.querySelector<Capability>("geolocation")!;
    const seen: Array<string> = [];
    watched.push([index, element, seen]);
    element.addEventListener("validationstatuschange", () => {
      seen.push(element.invalidReason);
      changed = performance.now();
    });
    document.body.append(row);
  }
  const started = performance.now();
  do await new Promise((resolve) => setTimeout(resolve, 200));
  while (
    performance.now() - changed < 800 &&
    performance.now() - started < 5000
  );
  document.body.replaceChildren();
  return watched.map(([index, element, seen]) => [
    index,
    element.isValid,
    element.invalidReason,
    seen.length > 0,
    seen.at(-1),
  ]);
}

async function chromiumValidity(
  indexed: Array<[number, string]>,
): Promise<Array<unknown>> {
  return Promise.all(
    indexed.map(async (entry) => {
      const page = await open(false);
      const [result] = await page.evaluate<Array<unknown>>(
        `(${String(validity)})(${JSON.stringify([entry])})`,
      );
      await page.close();
      return result;
    }),
  );
}

it("validates the element's visibility and style like Chromium", async () => {
  const indexed = VALIDITY.map((markup, index): [number, string] => [
    index,
    markup,
  ]);
  const expected = chromiumValidity(indexed);
  const app = launch(Counter);
  const actual: Array<unknown> = [];
  for (let start = 0; start < indexed.length; start += ROWS)
    actual.push(...(await validity(indexed.slice(start, start + ROWS))));
  await app.destroy();
  expect(actual).toEqual(await expected);
}, 40_000);

const COVER =
  '<div style="position: absolute; left: 0; top: 0; width: 300px; height: 80px; background: red"></div>';
const RESTYLED: Array<[string, Array<string>]> = [
  [
    `<geolocation style="color: #777; background-color: #888"></geolocation>${COVER}`,
    [""],
  ],
  [`<geolocation style="display: inline"></geolocation>${COVER}`, [""]],
  [
    `<geolocation></geolocation>${COVER}`,
    ["color: #777; background-color: #888", ""],
  ],
  [
    '<geolocation style="color: #777; background-color: #888"></geolocation>',
    [""],
  ],
];

async function restyle([markup, styles]: [string, Array<string>]): Promise<
  Array<string>
> {
  type Capability = HTMLElement & { isValid: boolean; invalidReason: string };
  const row = document.createElement("div");
  row.setAttribute("style", "position: absolute; left: 0; top: 90px");
  row.innerHTML = markup;
  const element = row.querySelector<Capability>("geolocation")!;
  const states: Array<string> = [];
  const record = () => {
    const state = `${element.isValid} ${element.invalidReason}`;
    if (states.at(-1) !== state) states.push(state);
  };
  element.addEventListener("validationstatuschange", record);
  document.body.append(row);
  await new Promise((resolve) => setTimeout(resolve, 1500));
  states.length = 0;
  record();
  const poll = setInterval(record, 10);
  for (const style of styles) {
    element.setAttribute("style", style);
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  clearInterval(poll);
  row.remove();
  return states;
}

it("keeps a covered element invalid while its style turns valid, like Chromium", async () => {
  const expected = Promise.all(
    RESTYLED.map(async (entry) => {
      const page = await open(false);
      const states = await page.evaluate<Array<string>>(
        `(${String(restyle)})(${JSON.stringify(entry)})`,
      );
      await page.close();
      return states;
    }),
  );
  const app = launch(Counter);
  const actual: Array<Array<string>> = [];
  for (const entry of RESTYLED) actual.push(await restyle(entry));
  await app.destroy();
  expect(actual).toEqual(await expected);
  expect(actual.slice(0, 3).flat()).not.toContain("true ");
}, 40_000);

const COLUMNS =
  '<div style="columns: 2; column-gap: 10px; width: 280px; height: 25px"><geolocation style="display: block; font-size: 13px; width: 100px; height: 30px"></geolocation></div>';
const SPLIT = [
  COLUMNS,
  `${COLUMNS}<div style="position: absolute; left: 210px; top: 0; width: 130px; height: 40px; background: red"></div>`,
];

function boxes(markup: string): number {
  document.body.innerHTML = markup;
  const { length } = document.querySelector("geolocation")!.getClientRects();
  document.body.replaceChildren();
  return length;
}

it("checks each box of an element split over columns", async () => {
  const indexed = SPLIT.map((markup, index): [number, string] => [
    index,
    markup,
  ]);
  const expected = chromiumValidity(indexed);
  const app = launch(Counter);
  const count = boxes(COLUMNS);
  const actual = await validity(indexed);
  await app.destroy();
  expect(count).toBe(2);
  const [uncovered, covered] = await expected;
  expect(actual[0]).toEqual(uncovered);
  expect(covered).toEqual([1, true, "", true, ""]);
  expect(actual[1]).toEqual([
    1,
    false,
    "intersection_occluded_or_distorted",
    true,
    "intersection_occluded_or_distorted",
  ]);
}, 40_000);

const MOVED = { latitude: 1, longitude: 2, accuracy: 20 };

function arm(markup: string): void {
  document.body.innerHTML = markup;
  const element = document.querySelector<
    Element & {
      position: GeolocationPosition | null;
      error: GeolocationPositionError | null;
      permissionStatus: string;
    }
  >("geolocation")!;
  const log: Array<unknown> = [];
  Reflect.set(globalThis, "geolocationLog", log);
  for (const type of ["click", "location", "promptaction", "promptdismiss"])
    element.addEventListener(type, (event) => {
      log.push([
        type,
        event.isTrusted,
        element.position?.coords.latitude ?? null,
        element.error?.code ?? null,
        element.permissionStatus,
      ]);
    });
}

function drain(): Array<unknown> {
  const log = Reflect.get(globalThis, "geolocationLog") as Array<unknown>;
  return log.splice(0);
}

async function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

type Steps = {
  arm: (markup: string) => Promise<void>;
  click: () => Promise<void>;
  tap: () => Promise<void>;
  move: () => Promise<void>;
  drain: () => Promise<Array<unknown>>;
};

const SCENARIOS: Array<{
  markup: string;
  isGranted: boolean;
  run: (steps: Steps) => Promise<Array<unknown>>;
}> = [
  {
    markup: "<geolocation></geolocation>",
    isGranted: true,
    run: async (steps) => {
      await wait(50);
      await steps.tap();
      await wait(700);
      const early = await steps.drain();
      await steps.click();
      await wait(100);
      await steps.tap();
      await wait(300);
      return [early, await steps.drain()];
    },
  },
  {
    markup: "<geolocation></geolocation>",
    isGranted: false,
    run: async (steps) => {
      await wait(700);
      await steps.tap();
      await wait(300);
      return [await steps.drain()];
    },
  },
  {
    markup: "<geolocation autolocate></geolocation>",
    isGranted: true,
    run: async (steps) => {
      await wait(700);
      return [await steps.drain()];
    },
  },
  {
    markup: '<geolocation watch accuracymode="precise"></geolocation>',
    isGranted: true,
    run: async (steps) => {
      await wait(700);
      await steps.tap();
      await wait(300);
      await steps.move();
      await wait(300);
      return [await steps.drain()];
    },
  },
];

function comparable(results: Array<unknown>): Array<unknown> {
  return results.map((steps, index) =>
    (steps as Array<Array<Array<unknown>>>).map((entries) =>
      entries
        .filter((entry) => entry[3] !== 2)
        .map((entry) =>
          SCENARIOS[index]?.isGranted === true ? entry : entry.slice(0, 4),
        ),
    ),
  );
}

it("activates the element like Chromium", async () => {
  const expected = Promise.all(
    SCENARIOS.map(async (scenario) => {
      const page = await open(scenario.isGranted);
      await page.evaluate(
        `(${String(arm)})(${JSON.stringify(scenario.markup)})`,
      );
      const result = await scenario.run({
        arm: async () => {},
        click: async () => {
          await page.evaluate(() => {
            document.querySelector<HTMLElement>("geolocation")!.click();
          });
        },
        tap: async () => {
          await page.tap("geolocation");
        },
        move: async () => {
          await page.context().setGeolocation(MOVED);
        },
        drain: async () =>
          page.evaluate<Array<unknown>>(`(${String(drain)})()`),
      });
      await page.close();
      return result;
    }),
  );
  const actual: Array<unknown> = [];
  for (const scenario of SCENARIOS) {
    const app = launch(Counter);
    app.permissions.set(
      "geolocation",
      scenario.isGranted ? "granted" : "prompt",
    );
    app.geolocation.position = PLACE;
    arm(scenario.markup);
    const element = (): HTMLElement =>
      document.querySelector<HTMLElement>("geolocation")!;
    actual.push(
      await scenario.run({
        arm: async () => {},
        click: async () => {
          element().click();
        },
        tap: async () => {
          app.tap(element());
        },
        move: async () => {
          app.geolocation.move(MOVED);
        },
        drain: async () => drain(),
      }),
    );
    await app.destroy();
  }
  expect(comparable(actual)).toEqual(comparable(await expected));
}, 20_000);

function shape(): Array<unknown> {
  const type = Reflect.get(globalThis, "HTMLGeolocationElement") as {
    prototype: object;
  };
  const element = document.createElement("geolocation") as HTMLElement &
    Record<string, unknown>;
  const reflected: Array<unknown> = [];
  element.accuracymode = "Precise";
  element.autolocate = 1;
  element.watch = "";
  reflected.push(
    element.getAttribute("accuracymode"),
    element.getAttribute("autolocate"),
    element.hasAttribute("watch"),
    element.accuracymode,
    element.autolocate,
    element.watch,
  );
  document.body.replaceChildren(element);
  const state = [
    element.position,
    element.error,
    element.isValid,
    element.invalidReason,
  ];
  return [
    state,
    Object.getOwnPropertyNames(type.prototype).toSorted(),
    Object.prototype.toString.call(element),
    element instanceof HTMLElement,
    reflected,
    element.tabIndex,
    element.textContent,
    element.shadowRoot,
    typeof element.onlocation,
  ];
}

it("shapes the element like Chromium", async () => {
  const page = await open(true);
  const expected = await page.evaluate(`(${String(shape)})()`);
  await page.close();
  const app = launch(Counter);
  const actual = shape();
  await app.destroy();
  expect(actual).toEqual(expected);
});

const LANGUAGES = ["", "fr", "de", "pt-BR", "zh-TW", "he", "iw", "xx-YY"];

it("labels the element like Chromium", async () => {
  const markup = LANGUAGES.flatMap((lang) => [
    `<geolocation lang="${lang}"></geolocation>`,
    `<geolocation lang="${lang}" accuracymode="precise"></geolocation>`,
  ]).join("");
  const page = await open(true);
  await page.evaluate(`document.body.innerHTML = ${JSON.stringify(markup)}`);
  const cdp = await page.context().newCDPSession(page);
  const { nodes } = (await cdp.send("Accessibility.getFullAXTree")) as {
    nodes: Array<{
      ignored: boolean;
      role?: { value: string };
      name?: { value: string };
    }>;
  };
  const expected = nodes
    .filter((node) => !node.ignored && node.role?.value === "button")
    .map((node) => node.name?.value);
  await page.close();
  const app = launch(Counter);
  document.body.innerHTML = markup;
  const actual = [...walk(app.a11y())]
    .filter((node) => node.role === "button")
    .map((node) => node.name);
  await app.destroy();
  expect(actual).toEqual(expected);
});
