import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it, vi } from "vitest";
import { shell } from "#dom/frame-shell";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";
import { installLoadFrame } from "./fixtures/frame-load.ts";

const PAGE =
  "<!doctype html><body><script>parent.postMessage('inline', '*')</script><script nonce='page'>parent.postMessage('nonce', '*')</script></body>";

const shells: Array<string> = [];
const servers = [0, 1].map(() =>
  createServer((request, response) => {
    const { pathname, searchParams } = new URL(
      request.url ?? "/",
      "http://host",
    );
    const policy = searchParams.get("policy");
    if (policy != null) response.setHeader("content-security-policy", policy);
    response.setHeader("content-type", "text/html");
    const bodies: Record<string, string | undefined> = {
      "/shown": PAGE,
      "/shell": shells.at(-1),
    };
    response.end(bodies[pathname] ?? "<!doctype html><body></body>");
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

type Way = "created" | "sent on" | "left" | "restarted";
type Case = {
  way: Way;
  target: string;
  sender: string | null;
  sandbox: string | null;
  tightened: string | null;
  page: string;
  origins: [string, string];
};

async function start({
  way,
  target,
  sender,
  sandbox,
  tightened,
  page,
  origins,
}: Case): Promise<Array<unknown>> {
  const [own, foreign] = origins;
  const heard: Array<unknown> = [];
  const url =
    target === "blob:"
      ? URL.createObjectURL(new Blob([page], { type: "text/html" }))
      : target;
  const framed = `${own}/empty${sender == null ? "" : `?policy=${encodeURIComponent(sender)}`}`;
  const frame = document.createElement("iframe");
  frame.id = "view";
  if (sandbox != null) frame.setAttribute("sandbox", sandbox);
  const listen = (event: MessageEvent): void => {
    if (event.source === frame.contentWindow) heard.push(event.data);
  };
  addEventListener("message", listen);
  const run = async (host: HTMLIFrameElement, text: string): Promise<void> =>
    loadFrame(frame, () => {
      const script = host.contentDocument?.createElement("script");
      if (script == null) return;
      script.nonce = "page";
      script.textContent = `void Promise.resolve().then(() => { ${text}; })`;
      host.contentDocument?.body.append(script);
    });
  frame.src =
    way === "created" ? url : way === "left" ? framed : `${foreign}/empty`;
  await loadFrame(frame, () => {
    document.body.append(frame);
  });
  if (way === "left")
    await run(frame, `location.href = ${JSON.stringify(url)}`);
  else if (way === "sent on" || way === "restarted") {
    const page = document.createElement("iframe");
    page.src = framed;
    await loadFrame(page, () => {
      document.body.append(page);
    });
    if (tightened != null) frame.setAttribute("sandbox", tightened);
    await run(
      page,
      `parent.document.querySelector("#view").contentWindow.location.href = ${JSON.stringify(url)}`,
    );
  }
  await until(() => heard.length === 2, 200);
  removeEventListener("message", listen);
  return heard;
}

function addressOf(container: string | null): string {
  return `${origin}/app${container == null ? "" : `?policy=${encodeURIComponent(container)}`}`;
}

async function inChromium(
  container: string | null,
  given: Case,
): Promise<Array<unknown>> {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(addressOf(container));
    await page.evaluate(installLoadFrame);
    return await page.evaluate(start, given);
  } finally {
    await context.close();
  }
}

async function inShell(
  attributes: Array<[string, string]>,
  policies: Array<string>,
): Promise<Array<unknown>> {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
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
    shells.push(shell(attributes, "key", origin, policies));
    await page.goto(`${origin}/shell`);
    await page.waitForTimeout(200);
    const sent: Array<string> = await page.evaluate(
      () => Reflect.get(globalThis, "sent") as Array<string>,
    );
    return sent
      .map((text) => JSON.parse(text) as { type: string; data?: string })
      .filter(({ type }) => type === "message")
      .map(({ data = "null" }) => JSON.parse(data) as unknown);
  } finally {
    await context.close();
  }
}

async function restart(
  app: ReturnType<typeof launch>,
  frame: HTMLIFrameElement,
): Promise<void> {
  const ended = app.natives.frame(frame);
  const relay = Reflect.get(ended, "shell") as (detail: object) => void;
  await loadFrame(frame, () => {
    Reflect.apply(relay, ended, [{ type: "ready" }]);
  });
  expect(app.natives.frame(frame)).not.toBe(ended);
}

async function inNativium(
  container: string | null,
  given: Case,
): Promise<Array<unknown>> {
  const url = addressOf(container);
  const app = launch(Counter, {
    url,
    ...(container != null && { contentSecurityPolicy: container }),
  });
  const errors = vi.spyOn(console, "error").mockReturnValue();
  const warnings = vi.spyOn(console, "warn").mockReturnValue();
  try {
    const heard = await start(given);
    const frame = document.querySelector<HTMLIFrameElement>("#view");
    if (frame == null) throw new Error("no frame");
    if (frame.contentDocument != null) return heard;
    if (given.way === "restarted") await restart(app, frame);
    const { attributes, policies } = app.natives.frame(frame);
    return await inShell([...attributes], [...policies]);
  } finally {
    errors.mockRestore();
    warnings.mockRestore();
    await app.destroy();
  }
}

const SCRIPTED = "script-src 'nonce-page'";
const FRAMED = "default-src 'self' 'unsafe-inline'";
const TARGETS: Record<string, string> = {
  "a data: page": `data:text/html,${encodeURIComponent(PAGE)}`,
  "a blob: page": "blob:",
  "about:blank": "about:blank",
  "the app's page": `${origin}/shown`,
  "another origin's page": `${other}/shown`,
};
const WAYS: Array<Way> = ["created", "sent on", "restarted", "left"];

const CONTAINERS = [null, "script-src 'nonce-app'; frame-src * data: blob:"];
const SENDERS = [null, SCRIPTED, FRAMED];
const SANDBOXES: Array<[string | null, string | null]> = [
  [null, null],
  ["allow-scripts", null],
  ["allow-scripts allow-forms", ""],
];

function* casesOf(way: Way): Generator<[string | null, Case]> {
  const senders = way === "created" ? [null] : SENDERS;
  const counts = { created: 2, "sent on": 3, restarted: 3, left: 1 };
  const sandboxes = SANDBOXES.slice(0, counts[way]);
  for (const container of CONTAINERS)
    for (const sender of senders)
      for (const [sandbox, tightened] of sandboxes)
        yield [
          container,
          {
            way,
            target: "",
            sender,
            sandbox,
            tightened,
            page: PAGE,
            origins: [origin, other],
          },
        ];
}

it.each(
  WAYS.flatMap((way) =>
    Object.entries(TARGETS).map(
      ([name, target]) => [way, name, target] as const,
    ),
  ),
)(
  "starts a frame that is %s with %s under the policies and sandbox that Chromium gives it",
  async (way, _name, target) => {
    const differences: Array<object> = [];
    for (const [container, unaimed] of casesOf(way)) {
      const given = { ...unaimed, target };
      const expected = await inChromium(container, given);
      const found = await inNativium(container, given);
      if (expected.join(" ") !== found.join(" "))
        differences.push({
          container,
          ...given,
          page: "",
          target: "",
          expected,
          found,
        });
    }
    expect(differences).toEqual([]);
  },
);

it("starts a page with the sandbox its load started with, and gives the frame a changed one after the page has loaded", async () => {
  const app = launch(Counter, { url: `${origin}/app` });
  try {
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts");
    frame.srcdoc = PAGE;
    await loadFrame(frame, () => {
      document.body.append(frame);
      frame.removeAttribute("sandbox");
    });
    const added = app.natives.frame(frame);
    expect([added.sandbox, added.origin]).toEqual(["allow-scripts", "null"]);
    expect(added.attributes.has("sandbox")).toBe(false);
    await restart(app, frame);
    const restarted = app.natives.frame(frame);
    expect([restarted.sandbox, restarted.origin]).toEqual([
      "allow-scripts",
      "null",
    ]);
    expect(restarted.attributes.has("sandbox")).toBe(false);
  } finally {
    await app.destroy();
  }
});

it("keeps the sandbox that a page's own policy set for a data: page it goes to", async () => {
  const policy = "sandbox allow-scripts allow-same-origin";
  const app = launch(Counter, { url: `${origin}/app` });
  try {
    const frame = document.createElement("iframe");
    frame.src = `${origin}/empty?policy=${encodeURIComponent(policy)}`;
    await loadFrame(frame, () => {
      document.body.append(frame);
    });
    await loadFrame(frame, () => {
      const script = frame.contentDocument?.createElement("script");
      if (script == null) return;
      script.textContent = `location.href = "data:text/html,x"`;
      frame.contentDocument?.body.append(script);
    });
    const left = app.natives.frame(frame);
    expect(left.sandbox).toBe("allow-scripts allow-same-origin");
    expect(left.attributes.has("sandbox")).toBe(false);
  } finally {
    await app.destroy();
  }
});
