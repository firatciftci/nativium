import type { IncomingMessage, ServerResponse } from "node:http";
import { HeadlessHost } from "@nativium/core/internal/dev";
import path from "node:path";
import { env } from "node:process";
import { chromium } from "playwright-core";
import { expect, inject, it, vi } from "vitest";
import type { Front, Seen } from "./front.ts";
import { inFrontOf } from "./front.ts";
import { SETTLE, stop, tap, text } from "./harness.ts";
import { serveWebBuild } from "./web-builds.ts";

type Run = (code: string) => Promise<unknown>;
type Own = { status: number; heading: string; policy?: string };
type Mode = "up" | "hung" | "gone";

const APPS = ["next", "nuxt", "react-router", "sveltekit", "tanstack-start"];
const OWN: Record<string, Own> = {
  "GET /own": { status: 200, heading: "The server's page" },
  "GET /own-missing": { status: 404, heading: "The server has no such page" },
  "GET /own-broken": { status: 500, heading: "The server broke" },
  "GET /answer": { status: 200, heading: "Asked without a form" },
  "GET /strict": {
    status: 200,
    heading: "A strict page",
    policy: "default-src 'none'; form-action 'self'",
  },
  "GET /closed": {
    status: 200,
    heading: "A page whose form is closed",
    policy: "form-action 'none'",
  },
  "POST /answer": { status: 200, heading: "Hello from the server" },
};
const STATE = `location.pathname + " | " + [...document.querySelectorAll("h1, p")].map((element) => element.textContent.trim()).join(" / ")`;

function ownPage(heading: string): string {
  return `<!doctype html><title>${heading}</title><h1>${heading}</h1><p class="note"></p>
<div class="card"><template shadowrootmode="open">a shadow root</template></div>
<a class="app" href="/about">About</a>
<form method="post" action="/answer"><input name="name" value="Ada"><button class="send">Send</button></form>
<form method="post" action="/form"><input name="who" value="Eve"><button class="to-app">Send</button></form>
<script>document.querySelector(".note").textContent = "Its script ran at " + location.pathname + " and found " + document.querySelector(".card").shadowRoot?.textContent;</script>`;
}

const CLOSED = "script-src-attr 'none'";
const HELD = `(() => {
  globalThis.held = "";
  addEventListener("securitypolicyviolation", ({ originalPolicy }) => {
    held = originalPolicy;
  });
  document.body.insertAdjacentHTML("beforeend", '<button class="probe" onclick=""></button>');
  document.querySelector(".probe").click();
})()`;

function didAnswer(
  key: string,
  request: IncomingMessage,
  response: ServerResponse,
  mode: Mode,
): boolean {
  if (mode === "gone" && key === "GET /own") {
    response.setHeader("content-security-policy", CLOSED);
    return false;
  }
  if (mode === "hung" && request.headers["sec-fetch-dest"] === "document")
    return true;
  const own = OWN[key];
  if (own != null) {
    request.resume();
    response.writeHead(own.status, {
      "content-type": "text/html",
      ...(own.policy != null && { "content-security-policy": own.policy }),
    });
    response.end(ownPage(own.heading));
    return true;
  }
  if (key === "GET /gone") {
    response.writeHead(404);
    response.end();
    return true;
  }
  return false;
}

async function startApp(run: Run): Promise<void> {
  await vi.waitFor(async () => {
    if ((await run(text(".count"))) === "Count: 0") await run(tap(".count"));
    expect(await run(text(".count"))).toMatch(/^Count: [1-9]/);
  }, SETTLE);
}

async function shows(run: Run, heading: string): Promise<string> {
  await vi.waitFor(async () => {
    expect(await run(text("h1"))).toBe(heading);
  }, SETTLE);
  return String(await run(STATE));
}

const picked = env.NATIVIUM_WALK ?? "react-router";

it.for(picked === "all" ? APPS : [picked])(
  "shows a page that only the server has in frameworks/%s as Chromium does",
  { timeout: 600_000 },
  async (name) => {
    const { build, child, origin, output } = await serveWebBuild(name);
    const browser = await chromium.connect(inject("chromium"));
    const hosts: Array<HeadlessHost> = [];
    const fronts: Array<Front> = [];
    const server: { mode: Mode } = { mode: "up" };
    const serve = async (): Promise<Front> => {
      const front = await inFrontOf(origin, (key, request, response) =>
        didAnswer(key, request, response, server.mode),
      );
      fronts.push(front);
      return front;
    };
    const openApp = async (): Promise<{
      run: Run;
      log: Array<Seen>;
      relaunch: () => Promise<void>;
    }> => {
      const front = await serve();
      const host = new HeadlessHost(front.origin, {
        script: path.join(build, "native/main.js"),
      });
      hosts.push(host);
      await host.start();
      const run: Run = async (code) => {
        try {
          return host.evaluate(code);
        } catch {
          return null;
        }
      };
      await startApp(run);
      return { run, log: front.log, relaunch: async () => host.discard() };
    };
    const openChromium = async (): Promise<Run> => {
      const front = await serve();
      const context = await browser.newContext(inject("phone").context);
      const page = await context.newPage();
      await vi.waitFor(async () => page.goto(front.origin), SETTLE);
      const run: Run = async (code) => {
        try {
          return await page.evaluate(code);
        } catch {
          return null;
        }
      };
      await startApp(run);
      return run;
    };
    try {
      for (const address of ["/own", "/own-missing", "/own-broken"]) {
        const { status = 0, heading = "" } = OWN[`GET ${address}`] ?? {};
        const visit = `location.href = "${address}"`;
        const [{ run: app }, web] = await Promise.all([
          openApp(),
          openChromium(),
        ]);
        await Promise.all([app(visit), web(visit)]);
        const theirs = await shows(web, heading);
        expect(await shows(app, heading), `a ${status} in the app`).toBe(
          theirs,
        );
      }

      const { run, log } = await openApp();
      const count = (key: string): number =>
        log.filter((seen) => seen.key === key).length;
      await run('location.href = "/own"');
      await shows(run, "The server's page");
      expect(count("GET /own")).toBe(1);
      await run("location.reload()");
      await vi.waitFor(() => {
        expect(count("GET /own")).toBe(2);
      }, SETTLE);
      await shows(run, "The server's page");
      await run(tap(".send"));
      await shows(run, "Hello from the server");
      expect(count("POST /answer")).toBe(1);
      await run("location.reload()");
      await shows(run, "Asked without a form");
      expect(count("POST /answer")).toBe(1);
      await run(tap(".app"));
      await shows(run, "About");
      await run("history.back()");
      await shows(run, "Asked without a form");
      await run("history.go(-2)");
      await startApp(run);

      const [unknown, web] = await Promise.all([openApp(), openChromium()]);
      const leave = 'location.href = "/unknown"';
      await Promise.all([unknown.run(leave), web(leave)]);
      const theirs = await shows(web, "Not found");
      expect(await shows(unknown.run, "Not found")).toBe(theirs);

      const gone = await openApp();
      await gone.run('location.href = "/gone"');
      expect(await shows(gone.run, "Not found")).toContain("/gone | ");
      await web('location.href = "/gone"');
      await vi.waitFor(async () => {
        expect(await web(STATE)).toBe("/gone | ");
      }, SETTLE);

      const strict = await openApp();
      const compare = async (code: string, heading: string): Promise<void> => {
        await Promise.all([strict.run(code), web(code)]);
        const wanted = await shows(web, heading);
        expect(await shows(strict.run, heading), code).toBe(wanted);
      };
      const goTo = (address: string): string => `location.href = "${address}"`;
      await compare(goTo("/strict"), "A strict page");
      await compare(tap(".send"), "Hello from the server");
      await compare(goTo("/answer"), "Asked without a form");
      await compare(tap(".send"), "Hello from the server");
      await compare("history.back()", "Asked without a form");
      await compare("history.back()", "A strict page");
      await compare(tap(".app"), "About");
      await compare(goTo("/closed"), "A page whose form is closed");
      await compare(tap(".send"), "A page whose form is closed");
      expect(
        strict.log.filter(({ key }) => key === "POST /answer"),
      ).toHaveLength(2);
      if (name === "react-router") {
        await compare(goTo("/own"), "The server's page");
        await Promise.all([strict.run(tap(".to-app")), web(tap(".to-app"))]);
        for (const run of [strict.run, web])
          await vi.waitFor(async () => {
            expect(await run(text(".sent"))).toBe("Hello from the action, Eve");
          }, SETTLE);
      }

      const relaunched = await openApp();
      await relaunched.run(goTo("/own"));
      await shows(relaunched.run, "The server's page");
      server.mode = "gone";
      await relaunched.relaunch();
      await shows(relaunched.run, "Not found");
      await relaunched.run(HELD);
      await vi.waitFor(async () => {
        expect(await relaunched.run("held")).toBe(CLOSED);
      }, SETTLE);
      server.mode = "up";
      await relaunched.run(goTo("/own"));
      await shows(relaunched.run, "The server's page");
      server.mode = "hung";
      await relaunched.relaunch();
      expect(await shows(relaunched.run, "Not found")).toContain("/own | ");
      await relaunched.run('history.pushState(null, "", "/about")');
      const begun = Date.now();
      await relaunched.relaunch();
      await shows(relaunched.run, "About");
      expect(Date.now() - begun).toBeLessThan(5000);
    } catch (error) {
      const states = hosts.map((host) => {
        try {
          return String(host.evaluate(STATE));
        } catch (error_) {
          return String(error_);
        }
      });
      throw new Error([String(error), ...states, output.join("")].join("\n"), {
        cause: error,
      });
    } finally {
      for (const host of hosts) host.close();
      for (const front of fronts) front.close();
      await browser.close();
      await stop(child);
    }
  },
);
