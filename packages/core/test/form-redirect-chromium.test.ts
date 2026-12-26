import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it, vi } from "vitest";
import { nativeHost } from "#connection";
import { handleFormPosts } from "#renderer";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";
import { installLoadFrame } from "./fixtures/frame-load.ts";

const requests: Array<string> = [];
const servers = [0, 1].map((index) =>
  createServer((request, response) => {
    const { pathname, searchParams } = new URL(
      request.url ?? "/",
      "http://host",
    );
    if (pathname !== "/favicon.ico")
      requests.push(
        `${index === 0 ? "" : "other "}${request.method ?? ""} ${pathname}`,
      );
    const policy = searchParams.get("policy");
    if (policy != null) response.setHeader("content-security-policy", policy);
    response.setHeader("content-type", "text/html");
    const to = searchParams.get("to");
    if (to != null)
      response.writeHead(Number(searchParams.get("status") ?? 302), {
        location: to,
      });
    response.end(
      `<!doctype html><body><p>${pathname}</p>${searchParams.get("body") ?? ""}</body>`,
    );
  }),
);
for (const server of servers)
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
const [origin = "", other = ""] = servers.map(
  (server) => `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
);
const browser = await chromium.connect(inject("chromium"));
installLoadFrame();

afterAll(async () => {
  await browser.close();
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
});

type Case = [
  policy: string,
  method: string,
  action: string,
  fields: Record<string, string>,
];

async function submitFramed(cases: Array<Case>): Promise<Array<unknown>> {
  const out: Array<unknown> = [];
  for (const [policy, method, action, fields] of cases) {
    const frame = document.createElement("iframe");
    const inputs = Object.entries(fields)
      .map(([name, value]) => `<input name="${name}" value="${value}">`)
      .join("");
    const body = `<form method="${method}" action="${action}">${inputs}</form>`;
    frame.src = `/inner?policy=${encodeURIComponent(policy)}&body=${encodeURIComponent(body)}`;
    await loadFrame(frame, () => {
      document.body.append(frame);
    });
    const inner = frame.contentDocument;
    const violations: Array<string> = [];
    inner?.addEventListener("securitypolicyviolation", (event) => {
      violations.push(event.violatedDirective, event.blockedURI);
    });
    let loads = 0;
    frame.addEventListener("load", () => {
      loads += 1;
    });
    inner?.forms[0]?.submit();
    await until(() => loads + violations.length > 0);
    out.push([
      frame.contentDocument?.querySelector("p")?.textContent ?? null,
      loads,
      violations,
    ]);
    frame.remove();
  }
  return out;
}

it("holds a framed form's redirects to its page's form-action, as Chromium does", async () => {
  const policy = "form-action 'self'";
  const cases: Array<Case> = [
    [policy, "get", "/hop", { to: "/end" }],
    [policy, "post", "/hop?to=/end", { a: "1" }],
    [policy, "get", "/hop", { to: `${other}/end` }],
    [policy, "post", `/hop?to=${other}/end`, { a: "1" }],
    [policy, "post", `/hop?status=307&to=${other}/end`, { a: "1" }],
    [`form-action ${origin}/hop`, "post", "/hop?to=/end", { a: "1" }],
    ["form-action 'none'", "post", "/end", { a: "1" }],
  ];
  const page = await browser.newPage();
  await page.goto(`${origin}/app`);
  await page.evaluate(installLoadFrame);
  requests.length = 0;
  const expected = await page.evaluate(submitFramed, cases);
  const sent = [...requests];
  await page.close();
  expect(expected.map((result) => (result as [string])[0])).toEqual([
    "/end",
    "/end",
    "/inner",
    "/inner",
    "/inner",
    "/end",
    "/inner",
  ]);
  const app = launch(Counter, { url: `${origin}/app` });
  const errors = vi.spyOn(console, "error").mockReturnValue();
  try {
    requests.length = 0;
    expect(await submitFramed(cases)).toEqual(expected);
    expect(requests).toEqual(sent);
  } finally {
    errors.mockRestore();
    await app.destroy();
  }
});

const POSTS: Array<
  [name: string, policy: string, action: string, isLeft: boolean]
> = [
  ["its own page", "form-action 'self'", "/hop?to=/end", false],
  ["a page its policy refuses", "form-action 'self'", "/hop?to=OTHER", false],
  [
    "a page its policy refuses, with its data",
    "form-action 'self'",
    "/hop?status=307&to=OTHER",
    false,
  ],
  ["another origin", "img-src *", "/hop?to=OTHER", true],
];

function recordAnswers(answers: Array<string>): void {
  handleFormPosts(({ send }) => ({
    done: (async () => {
      const sent = await send(async (href, init) => fetch(href, init));
      const state = sent?.response == null ? "left" : "answered";
      answers.push(
        sent == null ? "refused" : `${new URL(sent.url).pathname} ${state}`,
      );
    })(),
  }));
}

it.each(POSTS)(
  "follows the app's own form to %s only where Chromium does",
  async (_, policy, address, isLeft) => {
    const action = address.replace("OTHER", () => `${other}/end`);
    const url = `${origin}/app?policy=${encodeURIComponent(policy)}`;
    const markup = `<form method="post" action="${action}"><input name="a" value="1"></form>`;
    const page = await browser.newPage();
    await page.goto(`${url}&body=${encodeURIComponent(markup)}`);
    requests.length = 0;
    await page.evaluate(() => {
      document.addEventListener("securitypolicyviolation", () => {
        document.title = "refused";
      });
      document.forms[0]?.submit();
    });
    await vi.waitFor(async () => {
      const title = await page.title();
      expect([title, new URL(page.url()).pathname]).toContain(
        title === "refused" ? "refused" : "/end",
      );
    }, 5000);
    const { pathname } = new URL(page.url());
    expect(page.url().startsWith(other)).toBe(isLeft);
    const expected = requests.filter((request) => !request.startsWith("other"));
    await page.close();
    const answered = [pathname === "/end" ? "/end answered" : "refused"];
    for (const isHandled of [false, true]) {
      const app = launch(Counter, { url, contentSecurityPolicy: policy });
      const errors = vi.spyOn(console, "error").mockReturnValue();
      const outside: Array<string> = [];
      const answers: Array<string> = [];
      const host = nativeHost();
      Object.assign(host ?? {}, {
        openURL: (href: string) => {
          outside.push(href);
        },
      });
      if (isHandled) recordAnswers(answers);
      try {
        document.body.insertAdjacentHTML("beforeend", markup);
        requests.length = 0;
        document.forms[0]?.submit();
        await vi.waitFor(() => {
          expect(requests).toEqual(expected);
          expect(answers).toEqual(
            isHandled ? (isLeft ? ["/end left"] : answered) : [],
          );
          expect(outside).toEqual(isLeft && !isHandled ? [`${other}/end`] : []);
          expect(location.pathname).toBe(
            isLeft || isHandled ? "/app" : pathname,
          );
        }, 5000);
      } finally {
        handleFormPosts(() => null);
        errors.mockRestore();
        await app.destroy();
      }
    }
  },
);

it.each([
  ["", `${other}/end`, []],
  [
    " when a redirect keeps its data",
    `/hop?status=307&to=${other}/end`,
    ["POST /hop"],
  ],
])(
  "doesn't send the app's own form to another origin%s, whose answer it can't show",
  async (_, action, sent) => {
    const markup = `<form method="post" action="${action}"><input name="a" value="1"></form>`;
    for (const isHandled of [false, true]) {
      const app = launch(Counter, { url: `${origin}/app` });
      const warnings = vi.spyOn(console, "warn").mockReturnValue();
      const outside: Array<string> = [];
      const answers: Array<string> = [];
      Object.assign(nativeHost() ?? {}, {
        openURL: (href: string) => {
          outside.push(href);
        },
      });
      if (isHandled) recordAnswers(answers);
      try {
        document.body.insertAdjacentHTML("beforeend", markup);
        requests.length = 0;
        document.forms[0]?.submit();
        await vi.waitFor(() => {
          expect(warnings).toHaveBeenCalledExactlyOnceWith(
            expect.stringContaining(`A form wasn't sent to '${other}/end'`),
          );
          expect(answers).toEqual(isHandled ? ["refused"] : []);
        }, 5000);
        expect([requests, outside, location.pathname]).toEqual([
          sent,
          [],
          "/app",
        ]);
      } finally {
        handleFormPosts(() => null);
        warnings.mockRestore();
        await app.destroy();
      }
    }
  },
);

it("never sends a share's data to another origin", async () => {
  const app = launch(Counter, { url: `${origin}/` });
  const outside: Array<string> = [];
  const warnings = vi.spyOn(console, "warn").mockReturnValue();
  const host = nativeHost();
  if (host != null)
    host.openURL = (href) => {
      outside.push(href);
    };
  try {
    for (const status of [302, 307]) {
      requests.length = 0;
      app.launches.focus(
        app.launches.record(`${origin}/hop`, {
          share: {
            text: "hello",
            target: {
              action: `${origin}/hop?status=${status}&to=${other}/end`,
              method: "POST",
              enctype: "application/x-www-form-urlencoded",
              params: { text: "x" },
              files: [],
            },
          },
        }),
      );
      await vi.waitFor(() => {
        expect(requests).toEqual(["POST /hop"]);
        expect(outside).toEqual([`${other}/end`]);
      }, 5000);
    }
    expect(outside).toEqual([`${other}/end`]);
  } finally {
    warnings.mockRestore();
    await app.destroy();
  }
});
