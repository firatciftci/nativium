import type { Recorded, Routes } from "@nativium/core/internal/build";
import type { Build, Origin } from "@nativium/vite/integration";
import type { IncomingMessage } from "node:http";
import { PAGE_DATA, PAGE_POLICIES } from "@nativium/core/internal/build";
import { HeadlessHost } from "@nativium/core/internal/dev";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { performance } from "node:perf_hooks";

const BINARY = /^(?:image|audio|video|font)\/|octet-stream/;
const KEPT_FILE = /^(?:text\/css|font\/|application\/(?:x-)?font-)/;
const HOP = new Set([
  "connection",
  "content-encoding",
  "content-length",
  "date",
  "keep-alive",
  "set-cookie",
  "transfer-encoding",
]);
const RECORDED = new Set([200, 202]);
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const POLICY = /^content-security-policy(?:-report-only)?$/u;
const IDLE = 500;
const LIMIT = 30_000;
const TICK = 25;

function ownPath(address: string, { url }: Response): string | null {
  const next = URL.parse(address, url);
  if (next == null) return null;
  const { pathname, search, hash } = next;
  const own = pathname + search + hash;
  return URL.parse(own, url)?.href === next.href ? own : null;
}

function headersOf(
  answer: Response,
  readdress: (text: string) => string,
): Array<[string, string]> {
  const kept: Array<[string, string]> = [];
  for (const [name, value] of answer.headers) {
    if (HOP.has(name)) continue;
    if (name === "location") kept.push([name, ownPath(value, answer) ?? value]);
    else kept.push([name, POLICY.test(name) ? readdress(value) : value]);
  }
  return kept;
}

function recordOf(
  answer: Response,
  headers: Array<[string, string]>,
  body: Buffer,
): Recorded | null {
  const { status } = answer;
  if (REDIRECTS.has(status)) {
    const location = ownPath(answer.headers.get("location") ?? "", answer);
    return location == null
      ? null
      : { status, headers: [["location", location]], body: "" };
  }
  const type = answer.headers.get("content-type") ?? "";
  return RECORDED.has(status) && !BINARY.test(type)
    ? { status, headers, body: body.toString("utf8") }
    : null;
}

function shownFrom(
  answers: Routes["responses"],
  asked: Iterable<string>,
): Routes["responses"] {
  const shown: Routes["responses"] = {};
  for (const first of asked) {
    const chain: Routes["responses"] = {};
    let key = first;
    let answer = answers[key];
    while (answer != null && chain[key] == null) {
      chain[key] = answer;
      if (!REDIRECTS.has(answer.status)) break;
      key = (answer.headers[0]?.[1] ?? "").replace(/#.*$/u, "");
      answer = answers[key];
    }
    const isLoop = answer != null && REDIRECTS.has(answer.status);
    if (!isLoop) Object.assign(shown, chain);
  }
  return shown;
}

async function bodyOf(
  request: IncomingMessage,
): Promise<Uint8Array<ArrayBuffer> | null> {
  if (request.method === "GET" || request.method === "HEAD") return null;
  const chunks: Array<Buffer> = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return new Uint8Array(Buffer.concat(chunks));
}

function isBuiltFile({ headers }: Response): boolean {
  const cache = headers.get("cache-control") ?? "";
  return (
    KEPT_FILE.test(headers.get("content-type") ?? "") &&
    !/\b(?:no-store|private)\b/i.test(cache) &&
    (/\bimmutable\b/i.test(cache) || headers.has("last-modified"))
  );
}

function keepFile(folder: string, answer: Response, body: Buffer): void {
  const { pathname, search } = new URL(answer.url);
  const file = path.join(folder, decodeURIComponent(pathname));
  const isKept =
    isBuiltFile(answer) &&
    search === "" &&
    file.startsWith(folder + path.sep) &&
    !existsSync(file);
  if (!isKept) return;
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, body);
}

function readdressed(from: URL, to: URL): (text: string) => string {
  const host = from.host.replaceAll(/[.[\]]/gu, String.raw`\$&`);
  const address = new RegExp(
    String.raw`(?<![\w.-])(?:(http|ws)s?://)?${host}(?!\d)`,
    "giu",
  );
  return (text) =>
    text.replaceAll(address, (_, scheme: string | undefined) =>
      scheme == null
        ? to.host
        : `${to.protocol.replace("http", () => scheme.toLowerCase())}//${to.host}`,
    );
}

function policiesIn(recorded: string): NonNullable<Routes["policies"]> {
  const { policies, unknown } = JSON.parse(recorded) as {
    policies: NonNullable<Routes["policies"]>;
    unknown: Array<string>;
  };
  if (unknown.length > 0)
    console.warn(
      `The build got no page from the server at ${unknown.map((page) => `'${page}'`).join(", ")}, so the app can't know the Content-Security-Policy there before it asks. Set the policy in the Vite config, which always applies.`,
    );
  return policies;
}

export async function prerender(
  build: Build,
  start: (build: Build) => Promise<Origin>,
  appOrigin?: string,
): Promise<Routes> {
  const main = path.join(build.outDir, "main.js");
  const id = createHash("sha256")
    .update(readFileSync(main))
    .digest("hex")
    .slice(0, 16);
  const answers: Routes["responses"] = {};
  const asked = new Set<string>();
  const folder = path.resolve(build.outDir);
  const record = (
    route: string,
    answer: Response,
    headers: Array<[string, string]>,
    body: Buffer,
  ): void => {
    if (answer.status === 200) keepFile(folder, answer, body);
    const recorded = recordOf(answer, headers, body);
    if (recorded != null) answers[route] = recorded;
  };
  const origin = await start(build);
  const target = new URL(origin.url).origin;
  const readdress = readdressed(new URL(target), new URL(appOrigin ?? target));
  const traffic = { pending: 0, last: 0, own: "" };
  const proxy = createServer((request, response) => {
    traffic.pending += 1;
    void (async () => {
      try {
        const headers = new Headers();
        for (const [name, value] of Object.entries(request.headers))
          if (name !== "host" && typeof value === "string")
            headers.set(
              name,
              value.startsWith(traffic.own)
                ? target + value.slice(traffic.own.length)
                : value,
            );
        const route = request.url ?? "/";
        if (!route.startsWith("/"))
          throw new Error(`${route} is not a path on this origin`);
        const answer = await fetch(new URL(target + route), {
          method: request.method ?? "GET",
          headers,
          body: await bodyOf(request),
          redirect: "manual",
        });
        const body = Buffer.from(await answer.arrayBuffer());
        const kept = headersOf(answer, readdress);
        if (request.method === "GET") record(route, answer, kept, body);
        response.writeHead(answer.status, kept);
        response.end(body);
      } catch {
        response.writeHead(502);
        response.end();
      } finally {
        traffic.pending -= 1;
        traffic.last = Date.now();
      }
    })();
  });
  await new Promise<void>((resolve) => {
    proxy.listen(0, "127.0.0.1", resolve);
  });
  const address = proxy.address();
  const port =
    address == null || typeof address === "string" ? 0 : address.port;
  traffic.own = `http://127.0.0.1:${port}`;
  const host = new HeadlessHost(`${traffic.own}/`, { script: main });
  let policies: Routes["policies"];
  try {
    await host.start();
    const begun = Date.now();
    let usage = performance.eventLoopUtilization();
    let quiet = 0;
    while (Date.now() - begun < LIMIT && quiet < IDLE) {
      const tick = Date.now();
      await new Promise((resolve) => setTimeout(resolve, TICK));
      const next = performance.eventLoopUtilization();
      const isBusy =
        traffic.pending > 0 || traffic.last >= tick || host.pendingRequests > 0;
      const keys = JSON.parse(
        String(host.evaluate(`JSON.stringify(globalThis.${PAGE_DATA} ?? [])`)),
      ) as Array<string>;
      for (const key of keys) asked.add(key);
      quiet = isBusy ? 0 : quiet + next.idle - usage.idle;
      usage = next;
    }
    const recorded = (await host.evaluate(
      `globalThis.${PAGE_POLICIES}?.()`,
    )) as string | undefined;
    if (recorded != null) policies = policiesIn(readdress(recorded));
  } finally {
    host.close();
    proxy.closeAllConnections();
    await new Promise((resolve) => proxy.close(resolve));
    await origin.close();
  }
  return {
    id,
    ...(policies != null && { policies }),
    responses: shownFrom(answers, asked),
  };
}
