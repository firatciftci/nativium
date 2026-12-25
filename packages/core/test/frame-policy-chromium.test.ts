import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it, vi } from "vitest";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";
import { installLoadFrame } from "./fixtures/frame-load.ts";

const CSP = "content-security-policy";
const urls: Array<string> = [];
const requests: Array<string> = [];

function location(pathname: string): string | undefined {
  const targets: Record<string, string> = {
    "/to": "/other",
    "/in": "/inner",
    "/away": `${urls[1] ?? ""}/plain`,
    "/mail": "mailto:a@b.c",
    "/unsafe": "data:text/html,unsafe",
  };
  return targets[pathname];
}

const servers = [0, 1].map((index) =>
  createServer((request, response) => {
    const { pathname, searchParams } = new URL(
      request.url ?? "/",
      "http://host",
    );
    requests.push(`${index} ${pathname}`);
    if (pathname === "/fail") {
      request.socket.destroy();
      return;
    }
    const policy = searchParams.get("policy");
    if (policy != null) response.setHeader(CSP, policy);
    const report = searchParams.get("report");
    if (report != null) response.setHeader(`${CSP}-report-only`, report);
    response.setHeader("content-type", "text/html");
    if (pathname === "/deny") response.setHeader("x-frame-options", "DENY");
    const target = location(pathname);
    if (target != null) response.writeHead(302, { location: target });
    response.end(
      `<!doctype html><body><p>${pathname}</p><script nonce="page">try { top.ran.push(location.pathname) } catch {}</script></body>`,
    );
  }),
);
for (const server of servers) {
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  urls.push(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
}
const [origin = "", other = ""] = urls;
const browser = await chromium.connect(inject("chromium"));
installLoadFrame();

afterAll(async () => {
  await browser.close();
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
});

type Seen = [
  shown: string | null,
  loads: number,
  added: number,
  back: string | null,
  forward: string | null,
  ran: Array<string>,
  violations: Array<string>,
];

async function visit([names, ways, other]: [
  Array<string>,
  Array<string>,
  string,
]): Promise<Record<string, Seen>> {
  const addresses: Record<string, string> = {
    inner: "/inner",
    other: "/other",
    redirected: "/to",
    "redirected in": "/in",
    "redirected away": "/away",
    "redirected to mail": "/mail",
    "redirected to data": "/unsafe",
    "other origin": `${other}/plain`,
    mail: "mailto:a@b.c",
    file: "file:///etc/hosts",
    failed: "/fail",
    denied: "/deny",
    blank: "about:blank",
    data: "data:text/html,<p>data</p>",
    blob: URL.createObjectURL(
      new Blob(["<!doctype html><p>blob</p>"], { type: "text/html" }),
    ),
  };
  const wait = async (time: number): Promise<void> =>
    new Promise((resolve) => {
      setTimeout(resolve, time);
    });
  const show = ({ contentDocument }: HTMLIFrameElement): string | null =>
    contentDocument == null
      ? null
      : `${contentDocument.URL.split(":", 1)[0] ?? ""} ${contentDocument.querySelector("p")?.textContent ?? ""}`;
  const violations: Array<string> = [];
  const listen = (event: SecurityPolicyViolationEvent): void => {
    const text = `${event.disposition} ${event.effectiveDirective} ${event.blockedURI} ${event.target === document ? "document" : "element"}`;
    violations.push(text);
  };
  document.addEventListener("securitypolicyviolation", listen);
  const ran: Array<string> = [];
  Object.assign(globalThis, { ran });
  const travel = async (
    frame: HTMLIFrameElement,
  ): Promise<[string | null, string | null]> => {
    await loadFrame(frame, () => {
      history.back();
    });
    const back = show(frame);
    await loadFrame(frame, () => {
      history.forward();
    });
    return [back, show(frame)];
  };
  const run = async (
    address: string,
    isFirst: boolean,
    limit: number,
  ): Promise<Seen> => {
    const frame = document.createElement("iframe");
    let loads = 0;
    const count = (): void => {
      loads += 1;
    };
    const append = (): void => {
      document.body.append(frame);
    };
    if (isFirst) frame.src = address;
    else {
      frame.srcdoc = "<p>first</p>";
      await loadFrame(frame, append);
    }
    frame.addEventListener("load", count);
    const { length } = history;
    ran.length = 0;
    violations.length = 0;
    await loadFrame(
      frame,
      isFirst
        ? append
        : () => {
            if (frame.contentWindow != null)
              frame.contentWindow.location.href = address;
          },
      limit,
    );
    const shown = show(frame);
    const added = history.length - length;
    const [back, forward] = added > 0 ? await travel(frame) : ["", ""];
    frame.remove();
    await wait(20);
    return [shown, loads, added, back, forward, [...ran], [...violations]];
  };
  const out: Record<string, Seen> = {};
  for (const name of names)
    for (const way of ways)
      out[`${name}, ${way}`] = await run(
        addresses[name] ?? "",
        way === "src",
        /mail|file/u.test(name) ? 1000 : 5000,
      );
  document.removeEventListener("securitypolicyviolation", listen);
  return out;
}

function withoutID(text: string): string {
  return text.trim().replace(/(blob:[^']+\/)[^']+/u, "$1");
}

const BOTH = ["src", "location"];
const CASES: Array<[string, string, Array<string>, Array<string>, number]> = [
  ["", "", ["inner", "redirected", "blank", "blob", "mail", "file"], BOTH, 0],
  ["", "", ["failed", "denied", "redirected to data"], BOTH, 0],
  [
    "",
    "",
    ["redirected away", "redirected to mail", "other origin"],
    ["src"],
    0,
  ],
  ["frame-src 'none'", "", ["inner", "redirected", "blob", "data"], BOTH, 8],
  ["frame-src 'none'", "", ["other origin", "mail", "blank", "file"], BOTH, 4],
  ["child-src 'none'", "", ["inner", "blank"], BOTH, 2],
  [
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'",
    "",
    ["inner", "blank"],
    BOTH,
    2,
  ],
  ["frame-src ORIGIN/inner", "", ["inner", "other", "redirected in"], BOTH, 4],
  ["frame-src ORIGIN/to", "", ["other", "redirected"], BOTH, 3],
  ["frame-src 'self'", "", ["inner", "redirected away", "blob"], BOTH, 4],
  ["frame-src blob:", "", ["inner", "blob"], BOTH, 2],
  ["frame-src OTHER", "", ["inner", "redirected away"], BOTH, 4],
  ["", "frame-src 'none'", ["inner", "redirected", "blob"], BOTH, 6],
];

it.each(CASES)(
  "checks each frame, its redirects, and its history against the page's policy, as Chromium does: %s %s %s",
  { timeout: 60_000 },
  async (policy, report, names, ways, violationCount) => {
    const named = (text: string): string =>
      text.replaceAll("ORIGIN", () => origin).replaceAll("OTHER", () => other);
    const query = new URLSearchParams();
    if (policy !== "") query.set("policy", named(policy));
    if (report !== "") query.set("report", named(report));
    const url = `${origin}/app?${query.toString()}`;
    const given: [Array<string>, Array<string>, string] = [names, ways, other];
    const page = await browser.newPage();
    const logged = new Set<string>();
    page.on("console", (message) => {
      const text = message.text();
      if (text.startsWith("Framing")) logged.add(withoutID(text));
    });
    await page.goto(url);
    await page.evaluate(installLoadFrame);
    requests.length = 0;
    const expected = await page.evaluate(visit, given);
    const expectedRequests = new Set(requests);
    expectedRequests.delete("0 /favicon.ico");
    await page.close();
    const app = launch(Counter, {
      url,
      ...(policy !== "" && { contentSecurityPolicy: named(policy) }),
      ...(report !== "" && { contentSecurityPolicyReportOnly: named(report) }),
    });
    const errors = vi.spyOn(console, "error").mockReturnValue();
    const reports = vi.spyOn(console, "info").mockReturnValue();
    try {
      requests.length = 0;
      const found = await visit(given);
      expect(found).toEqual(expected);
      expect(new Set(requests)).toEqual(
        new Set([...expectedRequests].filter((path) => path.startsWith("0"))),
      );
      expect(
        Object.values(expected).filter((seen) => seen[6].length > 0),
      ).toHaveLength(violationCount);
      const texts = [...errors.mock.calls, ...reports.mock.calls]
        .map(([text]) => withoutID(String(text)))
        .filter((text) => text.startsWith("Framing"));
      expect(new Set(texts)).toEqual(logged);
      expect(texts.join("")).not.toContain(`${other}/plain`);
    } finally {
      errors.mockRestore();
      reports.mockRestore();
      await app.destroy();
    }
  },
);

async function navigateFromInside(
  policies: Array<string>,
): Promise<Array<unknown>> {
  const out: Array<unknown> = [];
  const ran: Array<string> = [];
  Object.assign(globalThis, { ran });
  const body = ["", "app", "page"]
    .map(
      (nonce) => `<script nonce="${nonce}">top.ran.push("${nonce}")</script>`,
    )
    .join("");
  for (const policy of policies)
    for (const by of ["app", "frame"]) {
      const frame = document.createElement("iframe");
      frame.src = `/inner?policy=${encodeURIComponent(policy)}`;
      await loadFrame(frame, () => {
        document.body.append(frame);
      });
      const inner = frame.contentWindow;
      const url = URL.createObjectURL(new Blob([body], { type: "text/html" }));
      ran.length = 0;
      const from = by === "app" ? document : inner?.document;
      const script = from?.createElement("script");
      if (from == null || script == null) continue;
      script.nonce = by === "app" ? "app" : "page";
      const target = by === "app" ? "frames[0].location" : "location";
      script.textContent = `setTimeout(() => { ${target}.href = ${JSON.stringify(url)}; }, 0)`;
      await loadFrame(frame, () => {
        from.body.append(script);
      });
      out.push([policy, by, [...ran]]);
      ran.length = 0;
      await loadFrame(frame, () => {
        frame.contentWindow?.location.reload();
      });
      out.push(["reload", by, [...ran]]);
      ran.length = 0;
      await loadFrame(frame, () => {
        history.back();
      });
      out.push([
        "back",
        by,
        frame.contentDocument?.querySelector("p")?.textContent,
      ]);
      ran.length = 0;
      await loadFrame(frame, () => {
        history.forward();
      });
      out.push(["forward", by, [...ran]]);
      frame.remove();
    }
  return out;
}

it("gives a blob: page the policies of whoever navigated to it, also after a reload, back, and forward, as Chromium does", async () => {
  const policy = "script-src 'nonce-app' 'nonce-page'";
  const url = `${origin}/app?policy=${encodeURIComponent(policy)}`;
  const inner = ["script-src 'nonce-page'"];
  const page = await browser.newPage();
  await page.goto(url);
  await page.evaluate(installLoadFrame);
  const expected = await page.evaluate(navigateFromInside, inner);
  await page.close();
  expect(expected).toEqual([
    [inner[0], "app", ["app", "page"]],
    ["reload", "app", ["app", "page"]],
    ["back", "app", "/inner"],
    ["forward", "app", ["app", "page"]],
    [inner[0], "frame", ["page"]],
    ["reload", "frame", ["page"]],
    ["back", "frame", "/inner"],
    ["forward", "frame", ["page"]],
  ]);
  const app = launch(Counter, { url, contentSecurityPolicy: policy });
  try {
    expect(await navigateFromInside(inner)).toEqual(expected);
  } finally {
    await app.destroy();
  }
});

async function sendOn([other, isLazy]: [string, boolean]): Promise<
  Array<unknown>
> {
  const out: Array<unknown> = [];
  const violations: Array<string> = [];
  const listen = (event: SecurityPolicyViolationEvent): void => {
    violations.push(event.blockedURI);
  };
  document.addEventListener("securitypolicyviolation", listen);
  const frame = document.createElement("iframe");
  if (isLazy) frame.loading = "lazy";
  frame.src = "data:text/html,refused";
  await loadFrame(frame, () => {
    document.body.append(frame);
  });
  for (const url of ["/inner", `${other}/refused`, `${other}/plain`]) {
    out.push(frame.contentDocument?.URL ?? null, [...violations]);
    await loadFrame(frame, () => {
      if (frame.contentWindow != null) frame.contentWindow.location.href = url;
    });
  }
  document.removeEventListener("securitypolicyviolation", listen);
  return out;
}

it("loads an allowed page in a frame that was refused one, as Chromium does", async () => {
  const policy = `frame-src 'self' ${other}/plain`;
  const url = `${origin}/app?policy=${encodeURIComponent(policy)}`;
  for (const isLazy of [false, true]) {
    const page = await browser.newPage();
    await page.goto(url);
    await page.evaluate(installLoadFrame);
    const expected = await page.evaluate(sendOn, [other, isLazy] as [
      string,
      boolean,
    ]);
    expect(page.frames()[1]?.url()).toBe(`${other}/plain`);
    await page.close();
    expect(expected).toEqual([
      null,
      [""],
      `${origin}/inner`,
      [""],
      null,
      ["", other],
    ]);
    const app = launch(Counter, { url, contentSecurityPolicy: policy });
    const errors = vi.spyOn(console, "error").mockReturnValue();
    try {
      expect(await sendOn([other, isLazy])).toEqual(expected);
      const frame = document.querySelector("iframe");
      if (frame == null) throw new Error("the frame is gone");
      expect(app.natives.frame(frame).attributes.get("src")).toBe(
        `${other}/plain`,
      );
    } finally {
      errors.mockRestore();
      await app.destroy();
    }
  }
});

it("checks a lazy sandboxed blob: frame once it's near the viewport", async () => {
  const app = launch(Counter, {
    url: `${origin}/app`,
    contentSecurityPolicy: "frame-src 'none'",
  });
  const errors = vi.spyOn(console, "error").mockReturnValue();
  try {
    const frame = document.createElement("iframe");
    frame.loading = "lazy";
    frame.setAttribute("sandbox", "allow-scripts");
    frame.src = URL.createObjectURL(
      new Blob(["<p>refused</p>"], { type: "text/html" }),
    );
    document.body.append(frame);
    await vi.waitFor(() => {
      expect(errors).toHaveBeenCalledTimes(1);
    }, 5000);
    expect(() => app.natives.frame(frame)).toThrow();
    expect(frame.contentDocument).toBeNull();
  } finally {
    errors.mockRestore();
    await app.destroy();
  }
});

async function reachIn(): Promise<Array<string>> {
  const frame = document.createElement("iframe");
  frame.srcdoc = "<p>first</p>";
  await loadFrame(frame, () => {
    document.body.append(frame);
  });
  const held = frame.contentWindow;
  if (held == null) return [];
  await loadFrame(frame, () => {
    held.location.href = "/inner";
  });
  const attempts = [
    (): unknown => held.document,
    (): unknown => held.location.href,
    (): unknown => held.localStorage,
    (): unknown => held === frame.contentWindow,
    (): unknown => held.length,
    (): unknown => held.closed,
  ];
  const out = attempts.map((attempt) => {
    try {
      return String(attempt());
    } catch (error) {
      return error instanceof Error || error instanceof DOMException
        ? error.name
        : "unknown";
    }
  });
  frame.remove();
  return out;
}

it("closes a refused frame's window to the page that held it, as Chromium does", async () => {
  const policy = "frame-src 'none'";
  const url = `${origin}/app?policy=${encodeURIComponent(policy)}`;
  const page = await browser.newPage();
  await page.goto(url);
  await page.evaluate(installLoadFrame);
  const expected = await page.evaluate(reachIn);
  await page.close();
  expect(expected[0]).toBe("SecurityError");
  const app = launch(Counter, { url, contentSecurityPolicy: policy });
  try {
    expect(await reachIn()).toEqual(expected);
  } finally {
    await app.destroy();
  }
});

async function hearBlocked(
  target: string,
  relay: ((frame: HTMLIFrameElement) => void) | null,
): Promise<Array<unknown>> {
  const heard: Array<unknown> = [];
  document.addEventListener("securitypolicyviolation", (event) => {
    heard.push(
      event.blockedURI,
      event.effectiveDirective,
      event.violatedDirective,
      event.originalPolicy,
      event.disposition,
      event.target === document,
    );
  });
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.srcdoc = `<script>onload = () => { location.href = ${JSON.stringify(target)}; }</script>`;
  await loadFrame(frame, () => {
    document.body.append(frame);
  });
  relay?.(frame);
  await until(() => heard.length > 0);
  frame.remove();
  return heard;
}

it("tells the page when an isolated frame's own navigation is blocked, as Chromium does", async () => {
  const policy = "frame-src 'self'";
  const url = `${origin}/app?policy=${encodeURIComponent(policy)}`;
  for (const [target, blocked] of [
    [`${other}/plain?secret`, other],
    ["data:text/html,next", ""],
  ] as const) {
    const page = await browser.newPage();
    await page.goto(url);
    await page.evaluate(installLoadFrame);
    const expected = await page.evaluate(
      `(${hearBlocked.toString()})(${JSON.stringify(target)}, null)`,
    );
    await page.close();
    expect(expected).toEqual([
      blocked,
      "frame-src",
      "frame-src",
      policy,
      "enforce",
      true,
    ]);
    const app = launch(Counter, { url, contentSecurityPolicy: policy });
    const errors = vi.spyOn(console, "error").mockReturnValue();
    try {
      const found = await hearBlocked(target, (frame) => {
        const native = app.natives.frame(frame);
        const relay = Reflect.get(native, "shell") as (detail: object) => void;
        Reflect.apply(relay, native, [{ type: "blocked", url: blocked }]);
      });
      expect(found).toEqual(expected);
    } finally {
      errors.mockRestore();
      await app.destroy();
    }
  }
});
