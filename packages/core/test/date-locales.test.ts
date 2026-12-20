import type { Buffer } from "node:buffer";
import type { Browser, CDPSession, Page } from "playwright-core";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { chromium } from "playwright-core";
import { expect, inject, it } from "vitest";
import type { DateFormats, DateLocale } from "#date-locale";
import { dateLocale, EN_US_LOCALE } from "#date-locale";
import { chooserLabel } from "#temporal";
import { chromiumTmp } from "./fixtures/chromium-tmp.ts";

const { context: PHONE, args: PHONE_ARGS, meta: PHONE_META } = inject("phone");

type Case = {
  type: string;
  value?: string;
  attributes?: Record<string, string>;
};

type Child = { pseudo: string; text: string; now: string };

type Shown = { pattern: string; children: Array<Child>; isRtl: boolean };

type DomNode = {
  nodeId: number;
  nodeName: string;
  attributes?: Array<string>;
  children?: Array<DomNode>;
  shadowRoots?: Array<DomNode>;
};

const CASES: Array<Case> = [
  { type: "date", value: "2026-12-10" },
  { type: "date" },
  {
    type: "date",
    value: "2026-01-02",
    attributes: { min: "2026-01-01", max: "2026-01-31" },
  },
  { type: "date", attributes: { max: "2030-12-31" } },
  { type: "time", value: "09:30" },
  { type: "time", value: "21:05:07" },
  { type: "time" },
  { type: "time", value: "00:30:15.250", attributes: { step: "0.001" } },
  { type: "time", attributes: { step: "0.5" } },
  { type: "time", value: "13:45", attributes: { min: "13:00", max: "13:59" } },
  { type: "datetime-local", value: "2026-12-10T21:30" },
  { type: "datetime-local" },
  { type: "datetime-local", value: "2026-12-10T09:30:45" },
  { type: "month", value: "2026-05" },
  { type: "month" },
  { type: "week", value: "2026-W05" },
  { type: "week" },
];

const SAMPLES: Array<Case> = [
  ...Array.from({ length: 12 }, (_, month) => ({
    type: "month",
    value: `2026-${String(month + 1).padStart(2, "0")}`,
  })),
  { type: "time", value: "01:23:45.678", attributes: { step: "0.001" } },
  { type: "time", value: "08:59" },
];

const SEGMENTED_UI_DROPS = /\u{60C}/gu;

const EARLIEST: Record<string, string> = {
  date: "0001-01-01",
  time: "00:00",
  "datetime-local": "0001-01-01T00:00",
  month: "0001-01",
  week: "0001-W01",
};

function markup(cases: Array<Case>): string {
  return cases
    .map(({ type, value = "", attributes }) => {
      const pairs = Object.entries({ ...attributes, type, value });
      return `<input ${pairs.map(([name, text]) => `${name}="${text}"`).join(" ")}>`;
    })
    .join("");
}

async function launch(
  language: string,
): Promise<{ browser: Browser; close: () => Promise<void> }> {
  const profile = mkdtempSync(path.join(tmpdir(), "sn-date-locale-"));
  const args = [
    "--headless=new",
    "--remote-debugging-port=0",
    "--no-sandbox",
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--no-startup-window",
    "--use-mock-keychain",
    "--password-store=basic",
    "--disable-background-networking",
    "--disable-component-update",
    `--lang=${language}`,
    ...PHONE_ARGS,
  ];
  if (process.platform === "darwin")
    args.push("-AppleLanguages", `(${language})`);
  const tmp = chromiumTmp(process.env);
  const child = spawn(chromium.executablePath(), args, {
    stdio: ["ignore", "ignore", "pipe"],
    env: { ...tmp.env, LANGUAGE: language.replace("-", "_") },
  });
  const exited = new Promise<void>((resolve) => {
    child.once("exit", () => {
      tmp.remove();
      resolve();
    });
  });
  const endpoint = await new Promise<string>((resolve, reject) => {
    let output = "";
    child.stderr.on("data", (chunk: Buffer) => {
      output += chunk.toString();
      const match = /ws:\/\/\S+/.exec(output);
      if (match != null) resolve(match[0]);
    });
    child.once("exit", () => {
      reject(new Error(output));
    });
  });
  const browser = await chromium.connectOverCDP(endpoint);
  return {
    browser,
    close: async () => {
      const session = await browser.newBrowserCDPSession();
      await session.send("Browser.close");
      await exited;
      rmSync(profile, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 100,
      });
    },
  };
}

function attribute(node: DomNode, name: string): string | null {
  const attributes = node.attributes ?? [];
  const index = attributes.indexOf(name);
  return index % 2 === 0 ? (attributes[index + 1] ?? null) : null;
}

function find(
  node: DomNode,
  isMatch: (node: DomNode) => boolean,
): Array<DomNode> {
  const out: Array<DomNode> = isMatch(node) ? [node] : [];
  for (const child of [...(node.shadowRoots ?? []), ...(node.children ?? [])])
    out.push(...find(child, isMatch));
  return out;
}

async function read(cdp: CDPSession): Promise<Array<Shown>> {
  const { root } = (await cdp.send("DOM.getDocument", {
    depth: -1,
    pierce: true,
  })) as { root: DomNode };
  const shown: Array<Shown> = [];
  const inputs = find(root, (node) => node.nodeName === "INPUT");
  for (const input of inputs) {
    const [edit] = find(
      input,
      (node) => attribute(node, "id") === "date-time-edit",
    );
    const [wrapper] = find(
      input,
      (node) =>
        attribute(node, "pseudo") === "-webkit-datetime-edit-fields-wrapper",
    );
    if (edit == null || wrapper == null) throw new Error("no date-time edit");
    const resolved = (await cdp.send("DOM.resolveNode", {
      nodeId: wrapper.nodeId,
    })) as { object: { objectId: string } };
    const { result } = (await cdp.send("Runtime.callFunctionOn", {
      objectId: resolved.object.objectId,
      functionDeclaration: `function () {
        const input = this.getRootNode().host;
        return {
          isRtl: getComputedStyle(input).direction === "rtl",
          children: [...this.children].map((child) => ({
            pseudo: child.getAttribute("pseudo") ?? "",
            text: child.textContent,
            now: child.getAttribute("aria-valuenow") ?? "",
          })),
        };
      }`,
      returnByValue: true,
    })) as { result: { value: Omit<Shown, "pattern"> } };
    shown.push({
      ...result.value,
      pattern: attribute(edit, "datetimeformat") ?? "",
    });
  }
  return shown;
}

function field(shown: Shown, pseudo: string): string {
  return shown.children.find((child) => child.pseudo === pseudo)?.text ?? "";
}

function chromiumLocale(
  language: string,
  shown: Array<Shown>,
  samples: Array<Shown>,
): DateLocale {
  const at = (index: number): Shown => shown[index] ?? samples[0]!;
  const months = samples
    .slice(0, 12)
    .map((sample) => field(sample, "-webkit-datetime-edit-month-field"));
  const periods = [at(4), at(5)].map((sample) =>
    field(sample, "-webkit-datetime-edit-ampm-field"),
  );
  const digits = [..."0123456789"];
  for (const sample of [...shown, ...samples])
    for (const child of sample.children) {
      if (child.now === "" || child.pseudo.endsWith("ampm-field")) continue;
      const ascii = child.now.padStart(child.text.length, "0");
      for (const [index, digit] of [...ascii].entries())
        digits[Number(digit)] = child.text[index] ?? digit;
    }
  const milliseconds = samples[12]?.children ?? [];
  const separator = milliseconds.findIndex((child) =>
    child.pseudo.endsWith("millisecond-field"),
  );
  const formats: DateFormats = {
    ...EN_US_LOCALE,
    date: at(1).pattern,
    time: at(4).pattern,
    timeWithSeconds: at(5).pattern,
    dateTime: at(10).pattern,
    dateTimeWithSeconds: at(12).pattern,
    month: at(13).pattern,
    months,
    shortMonths: months,
    standaloneMonths: months,
    shortStandaloneMonths: months,
    periods: periods.every((period) => period !== "") ? periods : ["AM", "PM"],
    digits,
    decimal: milliseconds[separator - 1]?.text ?? ".",
    isRtl: at(0).isRtl,
  };
  return dateLocale(formats, language);
}

async function messages(
  page: Page,
  cases: Array<Case>,
): Promise<Array<string>> {
  await page.setContent(
    PHONE_META +
      cases
        .map(
          ({ type, value = "" }) =>
            `<input type="${type}" min="${value}" value="${EARLIEST[type] ?? ""}">`,
        )
        .join(""),
  );
  return page.evaluate(() =>
    [...document.querySelectorAll("input")].map(
      (input) => input.validationMessage,
    ),
  );
}

async function render(language: string): Promise<Array<string>> {
  const { browser, close } = await launch(language);
  try {
    const context = await browser.newContext(PHONE);
    const page = await context.newPage();
    await page.setContent(PHONE_META + markup([...CASES, ...SAMPLES]));
    const cdp = await context.newCDPSession(page);
    const everything = await read(cdp);
    const locale = chromiumLocale(
      language,
      everything.slice(0, CASES.length),
      everything.slice(CASES.length),
    );
    const valued = CASES.filter(({ value }) => value != null);
    const shown = await messages(page, valued);
    return valued.map(({ type, value = "" }, index) => {
      const label = chooserLabel(type, value, "android", locale);
      const message = shown[index] ?? "";
      const comparable = (text: string): string =>
        locale.isRtl ? text.replaceAll(SEGMENTED_UI_DROPS, "") : text;
      return comparable(message).includes(comparable(label))
        ? `${type} ${value}: ${label}`
        : `${type} ${value}: ${label} not in ${message}`;
    });
  } finally {
    await close();
  }
}

it.each(["en-US", "de-DE", "fr-FR", "ja-JP", "ar-EG"])(
  "formats chooser text as Chromium does in %s",
  async (language) => {
    const out = await render(language);
    expect(out.filter((line) => line.includes(" not in "))).toEqual([]);
    expect(out).toHaveLength(CASES.filter(({ value }) => value != null).length);
  },
  30_000,
);

it("formats chooser text with British and 24-hour patterns", () => {
  const british = dateLocale(
    {
      ...EN_US_LOCALE,
      date: "dd/MM/y",
      time: "HH:mm",
      timeWithSeconds: "HH:mm:ss",
      dateTime: "dd/MM/y, HH:mm",
      dateTimeWithSeconds: "dd/MM/y, HH:mm:ss",
    },
    "en-GB",
  );
  expect(chooserLabel("date", "2026-01-02", "android", british)).toBe(
    "02/01/2026",
  );
  expect(chooserLabel("time", "09:05", "android", british)).toBe("09:05");
  expect(chooserLabel("time", "21:05:07", "android", british)).toBe("21:05:07");
  expect(
    chooserLabel("datetime-local", "2026-01-02T00:30", "android", british),
  ).toBe("02/01/2026, 00:30");
});

it("formats chooser text as Safari on iOS does in en-US", () => {
  const cases: Array<[string, string, string]> = [
    ["date", "2026-12-10", "Dec 10, 2026"],
    ["date", "2026-01-02", "Jan 2, 2026"],
    ["time", "09:30", "9:30\u{202F}AM"],
    ["time", "21:05:07", "9:05\u{202F}PM"],
    ["time", "00:30:15.250", "12:30\u{202F}AM"],
    ["datetime-local", "2026-12-10T21:30", "Dec 10, 2026 at 9:30\u{202F}PM"],
    ["month", "2026-05", "May 2026"],
    ["week", "2026-W05", "Week 5, 2026"],
    ["date", "", ""],
  ];
  for (const [type, value, text] of cases)
    expect(chooserLabel(type, value, "ios").split("\u{1E}", 1)[0]).toBe(text);
});

it("sends iOS width samples with the widest month and period", () => {
  const [, digits, ...samples] = chooserLabel("date", "", "ios").split(
    "\u{1E}",
  );
  expect(digits).toBe([..."0123456789"].join("\u{1F}"));
  expect(samples).toContain("Sep 19, 2025");
  expect(samples).toHaveLength(12);
  expect(
    chooserLabel("datetime-local", "", "ios").split("\u{1E}").slice(2),
  ).toContain("May 19, 2025 at 10:55\u{202F}PM");
});

it("falls back to en-US without host formats", () => {
  expect(dateLocale(null, "de-DE")).toEqual(EN_US_LOCALE);
});
