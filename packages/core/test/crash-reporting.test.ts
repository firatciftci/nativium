import type { Buffer } from "node:buffer";
import type { IncomingMessage } from "node:http";
import { createServer } from "node:http";
import { afterEach, expect, it } from "vitest";
import type { Headless } from "@nativium/core/headless";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

const session: { app: Headless | null } = { app: null };

afterEach(async () => {
  await session.app?.destroy();
  session.app = null;
});

type Received = { path: string; type: string; body: unknown };

async function receiver(): Promise<{
  url: string;
  next: () => Promise<Received>;
  close: () => void;
}> {
  const waiting: Array<(received: Received) => void> = [];
  const server = createServer((request: IncomingMessage, response) => {
    let text = "";
    request.on("data", (chunk: Buffer) => {
      text += chunk.toString();
    });
    request.on("end", () => {
      response
        .writeHead(204, {
          "access-control-allow-origin": "*",
          "access-control-allow-headers": "content-type",
        })
        .end();
      if (request.method !== "POST") return;
      waiting.shift()?.({
        path: request.url ?? "",
        type: request.headers["content-type"] ?? "",
        body: JSON.parse(text) as unknown,
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port =
    typeof address === "object" && address != null ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    next: async () =>
      new Promise((resolve) => {
        waiting.push(resolve);
      }),
    close: () => server.close(),
  };
}

it("sends a crash from the last run to the crash-reporting endpoint on the next launch", async () => {
  const endpoint = await receiver();
  const app = launch(Counter, {
    url: "https://app.test/home#top",
    reportingEndpoints: `default="${endpoint.url}/default", crash-reporting="${endpoint.url}/crashes"`,
  });
  session.app = app;
  const context = Reflect.get(globalThis, "crashReport") as {
    initialize: (length: number) => Promise<void>;
    set: (key: string, value: string) => void;
  };
  await context.initialize(1024);
  context.set("step", "checkout");
  expect(app.crashReports.url).toBe("https://app.test/home#top");
  expect(app.crashReports.data).toBe('{"step":"checkout"}');
  app.crashReports.crash({ reason: "oom" });
  await app.destroy();
  session.app = null;
  const received = endpoint.next();
  const next = launch(Counter, {
    url: "https://app.test/home",
    reportingEndpoints: `default="${endpoint.url}/default", crash-reporting="${endpoint.url}/crashes"`,
  });
  session.app = next;
  next.crashReports.crashes.push(...app.crashReports.crashes);
  next.advance(10);
  const report = await received;
  endpoint.close();
  expect(report.path).toBe("/crashes");
  expect(report.type).toBe("application/reports+json");
  expect(report.body).toEqual([
    {
      age: expect.any(Number) as number,
      type: "crash",
      url: "https://app.test/home",
      user_agent: navigator.userAgent,
      body: {
        reason: "oom",
        is_top_level: true,
        visibility_state: "visible",
        crash_report_api: { step: "checkout" },
      },
    },
  ]);
});

it("falls back to the default endpoint and leaves out what it doesn't know", async () => {
  const endpoint = await receiver();
  const received = endpoint.next();
  const app = launch(Counter, {
    url: "https://app.test/",
    reportingEndpoints: `insecure="http://reports.example/", default="${endpoint.url}/default"`,
  });
  session.app = app;
  app.crashReports.crash({ visible: false });
  app.advance(10);
  await expect(received).resolves.toMatchObject({
    path: "/default",
    body: [
      {
        type: "crash",
        url: "https://app.test/",
        body: { is_top_level: true, visibility_state: "hidden" },
      },
    ],
  });
  endpoint.close();
});

it("parses Reporting-Endpoints and keeps only potentially trustworthy URLs", async () => {
  const { reportingEndpoints, setReportingEndpoints } =
    await import("../src/web/crash-reporting.ts");
  setReportingEndpoints(
    'default="/reports";x, crash-reporting="https://r.example/c", plain="http://r.example/", local="http://localhost:9/r"',
  );
  expect([...reportingEndpoints("https://app.test/a/")]).toEqual([
    ["default", "https://app.test/reports"],
    ["crash-reporting", "https://r.example/c"],
    ["local", "http://localhost:9/r"],
  ]);
  setReportingEndpoints("");
});

it("keeps the crashes when the app declares no endpoint for them", () => {
  const app = launch(Counter, {
    reportingEndpoints: 'main="https://r.example/"',
  });
  session.app = app;
  app.crashReports.crash();
  app.advance(10);
  expect(app.crashReports.crashes).toHaveLength(1);
});

const HANG_TRACE = JSON.stringify({
  traceEvents: [],
  samples: [{ sf: 2 }, { sf: 6 }],
  stackFrames: {
    1: { name: "[root]", category: "root" },
    2: {
      name: "main",
      category: "JavaScript",
      parent: 1,
      funcVirtAddr: "100",
      offset: "5",
      url: "main.hbc",
    },
    3: {
      name: "?anon_0_",
      category: "JavaScript",
      parent: 2,
      funcVirtAddr: "200",
      offset: "7",
      url: "https://app.test/chunk.hbc",
    },
    4: { name: "[Native] map", category: "Native", parent: 3 },
    5: {
      name: "spin(src/spin.ts:3:9)",
      category: "JavaScript",
      parent: 4,
      line: "3",
      column: "9",
    },
    6: { name: "[GC]", category: "Metadata", parent: 5 },
  },
});

async function unresponsiveReport(
  documentPolicy: string,
  reason: "oom" | "unresponsive" = "unresponsive",
): Promise<unknown> {
  const endpoint = await receiver();
  const received = endpoint.next();
  const app = launch(Counter, {
    url: "https://app.test/",
    reportingEndpoints: `default="${endpoint.url}/default"`,
    documentPolicy,
  });
  session.app = app;
  app.crashReports.crash({ reason, trace: HANG_TRACE });
  app.advance(10);
  const report = await received;
  endpoint.close();
  return report.body;
}

it("sends the JavaScript stack of an unresponsive page that opted in, as Chromium writes it", async () => {
  await expect(
    unresponsiveReport("include-js-call-stacks-in-crash-reports"),
  ).resolves.toMatchObject([
    {
      body: {
        reason: "unresponsive",
        stack:
          "\n    at spin (src/spin.ts:3:9)\n    at map (native)\n    at address at https://app.test/chunk.hbc:1:207\n    at main (address at main.hbc:1:105)",
        is_top_level: true,
        visibility_state: "visible",
      },
    },
  ]);
});

it("leaves the stack out unless the document policy includes it for an unresponsive page", async () => {
  for (const [policy, reason] of [
    ["", "unresponsive"],
    ["include-js-call-stacks-in-crash-reports=?0", "unresponsive"],
    ["include-js-call-stacks-in-crash-reports", "oom"],
  ] as const) {
    const [report] = (await unresponsiveReport(policy, reason)) as Array<{
      body: Record<string, unknown>;
    }>;
    expect(report?.body.reason).toBe(reason);
    expect(report?.body).not.toHaveProperty("stack");
    await session.app?.destroy();
    session.app = null;
  }
});

it("keeps the newest sample's ten innermost frames", async () => {
  const { traceStack } = await import("../src/web/crash-reporting.ts");
  const stackFrames: Record<string, unknown> = {
    1: { name: "[root]", category: "root" },
  };
  for (let id = 2; id <= 13; id += 1)
    stackFrames[id] = {
      name: `f${id}`,
      category: "JavaScript",
      parent: id - 1,
      funcVirtAddr: String(id),
      offset: "0",
      url: "main.hbc",
    };
  const stack = traceStack(
    JSON.stringify({ samples: [{ sf: 3 }, { sf: 13 }], stackFrames }),
  );
  expect(stack?.split("\n    at ").slice(1)).toEqual(
    Array.from(
      { length: 10 },
      (_, index) => `f${13 - index} (address at main.hbc:1:${13 - index})`,
    ),
  );
  expect(traceStack("")).toBeUndefined();
  expect(traceStack(JSON.stringify({ samples: [] }))).toBeUndefined();
});
