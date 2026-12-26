import type { Buffer } from "node:buffer";
import type { BrowserContextOptions, LaunchOptions } from "playwright-core";
import type { TestProject } from "vitest/node";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import process from "node:process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { chromiumTmp } from "#core-test/fixtures/chromium-tmp";
import { phone, PHONE_ARGS, PHONE_META } from "#oracle/phone";
import { withoutApps } from "./test-sandbox.ts";

if (import.meta.main) {
  const server = await chromium.launchServer(
    JSON.parse(process.argv[2] ?? "{}") as LaunchOptions,
  );
  process.stdout.write(`${server.wsEndpoint()}\n`);
  process.stdin.resume();
  process.stdin.on("close", () => {
    void server.close();
  });
}

type Served = { endpoint: Promise<string>; close: () => Promise<void> };

function serve(options: LaunchOptions): Served {
  const tmp = chromiumTmp(process.env);
  const { command, args } = withoutApps(process.execPath, [
    fileURLToPath(import.meta.url),
    JSON.stringify(options),
  ]);
  const server = spawn(command, args, {
    stdio: ["pipe", "pipe", "pipe"],
    env: tmp.env,
  });
  const said: Array<string> = [];
  server.stderr.on("data", (chunk: Buffer) => {
    process.stderr.write(chunk);
    said.push(chunk.toString("utf8"));
  });
  const exited = new Promise<number | null>((resolve) => {
    server.once("exit", (code) => {
      tmp.remove();
      resolve(code);
    });
  });
  const endpoint = (async () => {
    const lines: Array<unknown> = await Promise.race([
      once(createInterface({ input: server.stdout }), "line"),
      (async () => {
        const code = await exited;
        throw new Error(
          `a shared Chromium server exited with ${String(code)}: ${said.join("").trim()}`,
        );
      })(),
    ]);
    return String(lines[0]);
  })();
  return {
    endpoint,
    close: async () => {
      server.stdin.end();
      await exited;
    },
  };
}

export default async function setup({
  provide,
}: TestProject): Promise<() => Promise<void>> {
  const servers = new Map<string, Served>();
  const endpoint = async (options: LaunchOptions): Promise<string> => {
    const key = JSON.stringify(options);
    const served = servers.get(key) ?? serve(options);
    servers.set(key, served);
    return served.endpoint;
  };
  const launcher = createServer((request, response) => {
    void (async () => {
      let body = "";
      for await (const chunk of request) body += String(chunk);
      try {
        response.end(await endpoint(JSON.parse(body) as LaunchOptions));
      } catch (error) {
        response.statusCode = 500;
        response.end(String(error));
      }
    })();
  });
  const teardown = async (): Promise<void> => {
    launcher.close();
    await Promise.all(
      [...servers.values()].map(async (served) => served.close()),
    );
  };
  try {
    launcher.listen(0, "127.0.0.1");
    await once(launcher, "listening");
    const address = launcher.address();
    if (address == null || typeof address === "string")
      throw new Error("the Chromium launcher has no port");
    provide("chromium", await endpoint({ args: PHONE_ARGS }));
    provide("chromiumLauncher", `http://127.0.0.1:${address.port}`);
    provide("phone", { args: PHONE_ARGS, meta: PHONE_META, context: phone() });
  } catch (error) {
    await teardown();
    throw error;
  }
  return teardown;
}

declare module "vitest" {
  export interface ProvidedContext {
    chromium: string;
    chromiumLauncher: string;
    phone: {
      args: Array<string>;
      meta: string;
      context: BrowserContextOptions;
    };
  }
}
