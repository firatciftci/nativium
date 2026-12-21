import type { AddressInfo } from "node:net";
import { execFile } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { describe, it } from "vitest";
import { here } from "./scheduler-fixture.ts";

const REAL = [/^IoTimeout$/, /^ioTimeout\(/, /^[\d_]+$/, /^init\.timeout$/];

function scaled(source: string): Array<string> {
  const found: Array<string> = [];
  for (const pattern of [
    /timeout: ([^,;}\n]+)/g,
    /AbortSignal\.timeout\(([^)]*)\)/g,
  ])
    for (const [line, value = ""] of source.matchAll(pattern))
      if (REAL.every((real) => !real.test(value.trim()))) found.push(line);
  return found;
}

async function converged(
  plant: string,
): Promise<{ code: number; output: string }> {
  const server = createServer((request, response) => {
    void (async () => {
      for await (const _ of request);
      await delay(1000);
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ workers: [], jobs: [] }));
    })();
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  const code = `const { converge } = await import(${JSON.stringify(path.join(here, "install.ts"))});
    let value = "old";
    await converge([{ name: "coordinator", wanted: "new", read: () => value, stage: () => {}, save: () => {}, apply: () => { value = "new"; }, restore: () => { value = "old"; } }], "new");`;
  try {
    const { stderr } = await promisify(execFile)(
      process.execPath,
      ["--input-type=module", "-e", code],
      {
        env: {
          ...process.env,
          NATIVIUM_SCHEDULER_SCALE: "0.05",
          NATIVIUM_SCHEDULER_URL: `http://127.0.0.1:${port}`,
          NATIVIUM_SCHEDULER_TOKEN: "token",
          NATIVIUM_SCHEDULER_TEST_RUN: "io-timeout",
          NATIVIUM_SCHEDULER_GATE_CREDENTIAL: "credential",
          NATIVIUM_SCHEDULER_PLANT: plant,
        },
        timeout: 60_000,
      },
    );
    return { code: 0, output: stderr };
  } catch (error) {
    const failed = error as { code?: number; stderr?: string };
    return { code: failed.code ?? 1, output: failed.stderr ?? String(error) };
  } finally {
    server.close();
  }
}

describe("the scheduler's I/O timeouts", () => {
  it("bound a hang in real milliseconds, never scaled protocol time, in every scheduler source, and a scan of a planted scaled timeout finds it", ({
    expect,
  }) => {
    const sources = readdirSync(here).filter((name) => name.endsWith(".ts"));
    expect(sources).toContain("worker.ts");
    const found = sources.flatMap((name) =>
      scaled(readFileSync(path.join(here, name), "utf8")).map(
        (line) => `${name}: ${line}`,
      ),
    );
    expect(found).toEqual([]);
    expect(
      scaled(
        "await call(route, { timeout: seconds(10) });\nAbortSignal.timeout(HEARTBEAT)",
      ),
    ).toHaveLength(2);
  });

  it("let a deploy converge at test scale while its coordinator answers each call a second late, and the control that scales them aborts the deploy", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      converged(""),
      converged("scaled-io"),
    ]);
    expect(kept.code, kept.output).toBe(0);
    expect(kept.output).toContain("scheduler deployed new");
    expect(planted.code).not.toBe(0);
    expect(planted.output).toMatch(/aborted due to timeout/);
  }, 90_000);
});
