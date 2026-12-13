import type { Page } from "playwright-core";
import { parse } from "acorn";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { shell } from "#dom/frame-shell";
import { decode, encode } from "#dom/frame-wire";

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
  url: string,
  attributes: Array<[string, string]>,
  pages: Record<string, string> = {},
): Promise<Page> {
  const page = await browser.newPage(PHONE);
  const all: Record<string, string> = {
    ...pages,
    [url]: shell(attributes, "key", APP),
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

async function sent(page: Page, type: string): Promise<Array<Sent>> {
  await page.waitForFunction(
    (kind) =>
      (Reflect.get(globalThis, "sent") as Array<string>).some(
        (text) => (JSON.parse(text) as Sent).type === kind,
      ),
    type,
  );
  const texts: Array<string> = await page.evaluate(
    () => Reflect.get(globalThis, "sent") as Array<string>,
  );
  return texts
    .map((text) => JSON.parse(text) as Sent)
    .filter((item) => item.type === type);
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

it("maps a mirrored app origin both ways in the shell", async () => {
  const page = await open(
    "https://mirror.test/page/",
    [["src", "https://app.test/widget.html"]],
    {
      "https://mirror.test/widget.html":
        "<script>addEventListener('message', (event) => parent.postMessage({ echo: event.data, seen: event.origin }, '*')); parent.postMessage({ from: location.origin }, '*')</script>",
    },
  );
  const [first] = await sent(page, "message");
  expect(first?.origin).toBe("https://app.test");
  expect(decode(first?.data ?? "null")).toEqual({
    from: "https://mirror.test",
  });
  await page.evaluate((data) => {
    const relay = Reflect.get(globalThis, "__nativium") as {
      post: (data: string, origin: string) => void;
    };
    relay.post(data, "https://app.test");
  }, encode("hello"));
  await page.waitForFunction(
    () => (Reflect.get(globalThis, "sent") as Array<string>).length > 3,
  );
  const messages = await sent(page, "message");
  expect(decode(messages.at(-1)?.data ?? "null")).toEqual({
    echo: "hello",
    seen: "https://mirror.test",
  });
  const contents = await read(page);
  expect(contents.url).toBe("https://app.test/widget.html");
  await page.close();
});

it("reads the controls of a same-origin frame with their boxes", async () => {
  const page = await open("https://app.test/", [
    [
      "srcdoc",
      "<style>body{margin:0}button{display:block;width:80px;height:30px}</style><h1>Title</h1><button>Press</button><label>Name <input value='Ada'></label><input type='checkbox' aria-label='Agree' checked><a href='/x'>Link</a><div aria-hidden='true'><button>Hidden</button></div>",
    ],
  ]);
  await sent(page, "load");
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
  const page = await open(
    "https://app.test/",
    [["src", "https://other.test/"]],
    { "https://other.test/": "<button>Inside</button>" },
  );
  await sent(page, "load");
  expect(await read(page)).toEqual({
    url: "https://other.test/",
    isReadable: false,
  });
  await page.close();
});

it("builds a shell script that Android 9's stock WebView (Chromium 66) can parse", () => {
  const html = shell([["src", "https://app.test/"]], "key", APP);
  const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(
    ([, source = ""]) => source,
  );
  expect(scripts).toHaveLength(1);
  for (const source of scripts) {
    expect(() => parse(source, { ecmaVersion: 2019 })).not.toThrow();
    expect(source).not.toMatch(/\bglobalThis\b/);
  }
});
