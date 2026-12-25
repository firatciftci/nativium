import type { Page } from "playwright-core";
import { parse } from "acorn";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { shell } from "#dom/frame-shell";

const { context: PHONE } = inject("phone");

type Sent = { type: string; key: string; data?: string; origin?: string };
type Contents = {
  url: string;
  isReadable?: boolean;
  elements?: Array<{
    role: string;
    label: string;
    frame: Array<number>;
    value?: string;
    checked?: boolean;
  }>;
};

const browser = await chromium.connect(inject("chromium"));

afterAll(async () => {
  await browser.close();
});

const APP = "https://app.test";

async function open(
  attributes: Array<[string, string]>,
  pages: Record<string, string> = {},
  policies: Array<string> = [],
): Promise<Page> {
  const page = await browser.newPage(PHONE);
  const url = `${APP}/`;
  const all: Record<string, string> = {
    ...pages,
    [url]: shell(attributes, "key", APP, policies),
  };
  await page.route("**/*", async (route) => {
    const body = all[route.request().url()];
    await route.fulfill(
      body == null
        ? { status: 404, body: "" }
        : { body, contentType: "text/html" },
    );
  });
  await page.addInitScript(() => {
    const sent: Array<string> = [];
    Object.assign(globalThis, {
      sent,
      nativium: {
        postMessage: (text: string) => {
          sent.push(text);
        },
      },
    });
  });
  await page.goto(url);
  return page;
}

async function loaded(page: Page): Promise<void> {
  await page.waitForFunction(() =>
    (Reflect.get(globalThis, "sent") as Array<string>).some(
      (text) => (JSON.parse(text) as Sent).type === "load",
    ),
  );
}

async function read(page: Page): Promise<Contents> {
  const text: string = await page.evaluate(() => {
    const relay = Reflect.get(globalThis, "__nativium") as {
      read: () => string;
    };
    return relay.read();
  });
  return JSON.parse(text) as Contents;
}

it("reads the controls of a same-origin frame with their boxes", async () => {
  const page = await open([
    [
      "srcdoc",
      "<style>body{margin:0}button{display:block;width:80px;height:30px}</style><h1>Title</h1><button>Press</button><label>Name <input value='Ada'></label><input type='checkbox' aria-label='Agree' checked><a href='/x'>Link</a><div aria-hidden='true'><button>Hidden</button></div>",
    ],
  ]);
  await loaded(page);
  const contents = await read(page);
  expect(contents.url).toBe("about:srcdoc");
  expect(
    contents.elements?.map(({ role, label, value, checked }) => ({
      role,
      label,
      ...(value != null && { value }),
      ...(checked != null && { checked }),
    })),
  ).toEqual([
    { role: "heading", label: "Title" },
    { role: "button", label: "Press" },
    { role: "textbox", label: "Name", value: "Ada" },
    { role: "checkbox", label: "Agree", checked: true },
    { role: "link", label: "Link" },
  ]);
  const button = contents.elements?.[1]?.frame ?? [];
  expect(button.slice(0, 1)).toEqual([0]);
  expect(button.slice(2)).toEqual([80, 30]);
  await page.close();
});

it("reports a cross-origin frame as unreadable", async () => {
  const page = await open([["src", "https://other.test/"]], {
    "https://other.test/": "<button>Inside</button>",
  });
  await loaded(page);
  expect(await read(page)).toEqual({
    url: "https://other.test/",
    isReadable: false,
  });
  await page.close();
});

it("keeps the app's content security policy on a srcdoc frame, and the frame's own sandbox", async () => {
  const markup =
    "<body><script>document.title += 'inline,'</script><script src='https://app.test/allowed.js'></script>";
  const pages = {
    "https://app.test/allowed.js": "document.title += 'external,' + origin",
  };
  const text = async (
    policies: Array<string>,
    sandbox: string,
  ): Promise<string> => {
    const page = await open(
      [
        ["sandbox", sandbox],
        ["srcdoc", markup],
      ],
      pages,
      policies,
    );
    await loaded(page);
    const found = await page.frames()[1]?.title();
    await page.close();
    return found ?? "";
  };
  expect(await text([], "allow-scripts")).toBe("inline,external,null");
  expect(await text(["script-src 'self'"], "allow-scripts")).toBe(
    "external,null",
  );
  expect(
    await text(
      [
        "script-src 'self'; require-trusted-types-for 'script'; trusted-types x",
      ],
      "allow-scripts allow-same-origin",
    ),
  ).toBe(`external,${APP}`);
  expect(await text([], "")).toBe("");
});

it("holds a data: page to the shell's policies, so the page that sent it there can pass its own on", async () => {
  const data =
    "data:text/html,<title>none</title><script>document.title = 'ran'</script>";
  const title = async (policies: Array<string>): Promise<string> => {
    const page = await open([["src", data]], {}, policies);
    await loaded(page);
    const found = await page.frames()[1]?.title();
    await page.close();
    return found ?? "";
  };
  expect(await title([])).toBe("ran");
  expect(await title(["script-src 'nonce-page'"])).toBe("none");
});

it("holds a frame to a policy the app adds later, also when the frame's own page navigates", async () => {
  const pages = {
    "https://other.test/": "<p>first</p>",
    "https://other.test/next": "<p>next</p>",
    "https://third.test/": "<p>third</p>",
  };
  const go = async (
    policy: string | null,
    url: string,
  ): Promise<Array<string | undefined>> => {
    const page = await open([["src", "https://other.test/"]], pages);
    await loaded(page);
    if (policy != null)
      await page.evaluate((text) => {
        const relay = Reflect.get(globalThis, "__nativium") as {
          restrict: (policy: string) => void;
        };
        relay.restrict(text);
      }, policy);
    await page.frames()[1]?.evaluate((to) => {
      location.assign(to);
    }, url);
    await page.waitForTimeout(300);
    const text = await page
      .frames()[1]
      ?.evaluate(() => document.querySelector("p")?.textContent ?? "");
    const sent: Array<string> = await page.evaluate(
      () => Reflect.get(globalThis, "sent") as Array<string>,
    );
    await page.close();
    const blocked = sent
      .map((message) => JSON.parse(message) as Sent & { url?: string })
      .filter(({ type }) => type === "blocked")
      .map((message) => message.url);
    return [text ?? "", ...blocked];
  };
  const policy = "frame-src https://other.test";
  expect(await go(null, "https://third.test/")).toEqual(["third"]);
  expect(await go(policy, "https://other.test/next")).toEqual(["next"]);
  expect(await go(policy, "https://third.test/")).toEqual([
    "",
    "https://third.test",
  ]);
  expect(await go(policy, "data:text/html,x")).toEqual(["", ""]);
});

it("builds a shell script that Android 9's stock WebView (Chromium 66) can parse", () => {
  const html = shell([["src", "https://app.test/"]], "key", APP, []);
  const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(
    ([, source = ""]) => source,
  );
  expect(scripts).toHaveLength(1);
  for (const source of scripts) {
    expect(() => parse(source, { ecmaVersion: 2019 })).not.toThrow();
    expect(source).not.toMatch(/\bglobalThis\b/);
  }
});
