import type { IncomingMessage, ServerResponse } from "node:http";
import { HeadlessHost } from "@nativium/core/internal/dev";
import path from "node:path";
import { env } from "node:process";
import { expect, it, vi } from "vitest";
import type { Front } from "./front.ts";
import { inFrontOf } from "./front.ts";
import { SETTLE, stop, text } from "./harness.ts";
import { serveWebBuild } from "./web-builds.ts";

type Case = {
  address: string;
  shows: string;
  at: string;
  asks: number;
  isServers?: boolean;
};

const OWN = "<!doctype html><h1>The server's page</h1>";
const CASES: Array<Case> = [
  { address: "/sign-in?code=1", shows: "Form", at: "/form", asks: 1 },
  {
    address: "/own?code=2",
    shows: "The server's page",
    at: "/own",
    asks: 1,
    isServers: true,
  },
];
const TITLES: Record<string, string> = {
  astro: "Astro",
  next: "Next.js",
  "next-pages": "Next.js",
  nuxt: "Nuxt",
  "react-router": "React Router",
  sveltekit: "SvelteKit",
  "tanstack-start": "TanStack Start",
};
const NEEDS_SERVER = new Set(["astro", "next", "next-pages"]);
const TEXT = "/notice?code=6";
const ANSWERS: Record<
  string,
  [status: number, headers: Record<string, string>, body: string]
> = {
  "/own": [200, { "content-type": "text/html" }, OWN],
  "/notice": [200, { "content-type": "text/plain" }, "You are unsubscribed"],
  "/used": [400, { "content-type": "application/json" }, '{"error":"used"}'],
  "/empty": [204, {}, ""],
  "/bill": [200, { "content-type": "application/pdf" }, "%PDF-1.4"],
  "/fault": [500, { "content-type": "application/pdf" }, "%PDF-1.4"],
  "/seed": [
    200,
    {
      "content-type": "text/plain",
      "set-cookie": "lax=1; Path=/; SameSite=Lax",
    },
    "",
  ],
  "/seed-strict": [
    200,
    {
      "content-type": "text/plain",
      "set-cookie": "strict=1; Path=/; SameSite=Strict",
    },
    "",
  ],
};
const SILENT = "/silent?code=3";
const EXPORT = "/files/export?code=4";
const FILE: Case = {
  address: "/files/a/b",
  shows: "File",
  at: "/files/a/b",
  asks: 1,
};
const SHARED: Record<string, Array<Case>> = {
  next: [FILE, { address: EXPORT, shows: "Form", at: "/form", asks: 1 }],
  sveltekit: [
    FILE,
    { address: EXPORT, shows: "Form", at: "/form", asks: 1 },
    { address: "/people/sign-out?code=5", shows: "Form", at: "/form", asks: 1 },
  ],
};
const READERS = new Set(["astro", "next-pages"]);
const APPS = Object.keys(TITLES);
const picked = env.NATIVIUM_WALK ?? "sveltekit";

function isDocument({ headers }: Front["log"][number]): boolean {
  return headers["sec-fetch-dest"] === "document";
}

function didAnswer(
  key: string,
  _: IncomingMessage,
  response: ServerResponse,
): boolean {
  if (key.startsWith("GET /silent")) return true;
  const answer = ANSWERS[/^GET ([^?]+)/u.exec(key)?.[1] ?? ""];
  if (answer == null) return false;
  const [status, headers, body] = answer;
  response.writeHead(status, headers);
  response.end(body);
  return true;
}

function answered(name: string): Array<Case> {
  const title = TITLES[name] ?? "";
  const canShow = NEEDS_SERVER.has(name);
  const first = { shows: title, at: "/", asks: 1 };
  const shown = { asks: 1, isServers: canShow };
  return [
    {
      ...shown,
      address: TEXT,
      shows: canShow ? "You are unsubscribed" : "Not found",
      at: "/notice",
    },
    {
      ...shown,
      address: "/used?code=7",
      shows: canShow ? '{"error":"used"}' : "Not found",
      at: "/used",
    },
    { ...first, address: "/empty?code=8" },
    { ...first, address: "/bill?code=9" },
    { ...first, address: "/fault?code=10" },
  ];
}

it.for(picked === "all" ? APPS : [picked])(
  "asks the server once for a link that the build of frameworks/%s has no page for",
  { timeout: 600_000 },
  async (name) => {
    const { build, child, origin, output } = await serveWebBuild(name);
    const front = await inFrontOf(origin, didAnswer);
    const seen: Array<string> = [];
    try {
      for (const { address, shows, at, asks, isServers = false } of [
        ...CASES,
        ...answered(name),
        {
          address: "/about",
          shows: "About",
          at: "/about",
          asks: READERS.has(name) ? 1 : 0,
        },
        {
          address: SILENT,
          shows: NEEDS_SERVER.has(name) ? (TITLES[name] ?? "") : "Not found",
          at: NEEDS_SERVER.has(name) ? "/" : "/silent",
          asks: 1,
        },
        ...(SHARED[name] ?? []),
      ]) {
        front.log.length = 0;
        const host = new HeadlessHost(front.origin, {
          script: path.join(build, "native/main.js"),
        });
        const state = (): string => {
          try {
            return `${String(host.evaluate("location.pathname"))} | ${String(host.evaluate(text("h1, pre")))}`;
          } catch (error) {
            return String(error);
          }
        };
        const asked = (): Front["log"] =>
          front.log.filter(({ key }) => key.startsWith(`GET ${address}`));
        try {
          await host.start();
          await vi.waitFor(() => {
            expect(state()).toBe(`/ | ${TITLES[name]}`);
          }, SETTLE);
          for (const cookie of ["/seed", "/seed-strict"])
            await host.evaluate(`fetch("${cookie}").then(() => null)`);
          front.log.length = 0;
          await host.open(front.origin + address);
          await vi.waitFor(() => {
            seen.push(`${address}: ${state()}`);
            expect(state()).toBe(`${at} | ${shows}`);
          }, SETTLE);
          const sent = asked().filter((request) => isDocument(request));
          expect(sent.length, address).toBe(asks);
          for (const { headers } of sent) {
            expect(headers["sec-fetch-site"], address).toBe("cross-site");
            expect(headers.cookie, address).toBe("lax=1");
          }
          if (address.includes("code="))
            expect(asked().length, address).toBe(1);
          await host.discard();
          await vi.waitFor(() => {
            expect(state()).toContain(` | ${shows}`);
          }, SETTLE);
          const again = isServers
            ? asked()
            : asked().filter((request) => isDocument(request));
          expect(
            again.length,
            `${address} after the system ended the app`,
          ).toBe(isServers ? 2 : asks);
        } finally {
          host.close();
        }
      }
    } catch (error) {
      throw new Error(
        [String(error), ...new Set(seen), output.join("")].join("\n"),
        { cause: error },
      );
    } finally {
      front.close();
      await stop(child);
    }
  },
);

it.for(picked === "all" ? APPS : [picked])(
  "opens frameworks/%s on its own start address with its cookies, and drops the password in a link",
  { timeout: 600_000 },
  async (name) => {
    const { build, child, origin } = await serveWebBuild(name);
    const front = await inFrontOf(origin, didAnswer);
    const host = new HeadlessHost(front.origin, {
      script: path.join(build, "native/main.js"),
    });
    const shows = async (at: string, title: string): Promise<void> => {
      await vi.waitFor(() => {
        const code = `[location.href, ${text("h1")}].join(" ")`;
        expect(host.evaluate(code)).toBe(`${front.origin}${at} ${title}`);
      }, SETTLE);
    };
    try {
      await host.start();
      await shows("/", TITLES[name] ?? "");
      await host.evaluate('fetch("/seed-strict").then(() => null)');
      front.log.length = 0;
      await host.open(`${front.origin}/about`, { isLink: false });
      await shows("/about", "About");
      for (const { key, headers } of front.log)
        if (key.startsWith("GET /about"))
          expect(headers.cookie, key).toBe("strict=1");
      const own = front.origin.replace("//", "//ada:secret@");
      await host.open(`${own}/about`);
      await shows("/about", "About");
      expect(
        await host.evaluate(
          'fetch("/seed-strict").then(({ status }) => status)',
        ),
      ).toBe(200);
    } finally {
      host.close();
      front.close();
      await stop(child);
    }
  },
);
