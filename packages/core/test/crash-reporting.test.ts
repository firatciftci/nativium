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
