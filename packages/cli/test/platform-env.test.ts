import { HeadlessHost } from "@nativium/core/internal/dev";
import { nativium } from "@nativium/vite";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { env } from "node:process";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { createServer } from "vite";
import { afterAll, expect, it, vi } from "vitest";
import { bundleApp } from "nativium/internal/build";

const root = fileURLToPath(new URL("fixtures/platform-env", import.meta.url));
const out = mkdtempSync(path.join(tmpdir(), "sn-platform-env-"));

afterAll(() => {
  rmSync(out, { recursive: true, force: true });
});

const SHOWN =
  '[document.body.textContent, ...["color", "scale", "transform", "letterSpacing", "wordSpacing", "quotes"].map((name) => getComputedStyle(document.body)[name])].join(" ")';

function webCode(directory: string, extension = ".js"): string {
  const assets = path.join(directory, "web", "assets");
  return readdirSync(assets)
    .filter((name) => name.endsWith(extension))
    .map((name) => readFileSync(path.join(assets, name), "utf8"))
    .join("\n");
}

async function shown(bundle: string): Promise<string> {
  const server = createHttpServer((request, response) => {
    const file = path.join(
      bundle,
      new URL(request.url ?? "/", "http://localhost").pathname,
    );
    if (existsSync(file) && statSync(file).isFile())
      response.end(readFileSync(file));
    else {
      response.statusCode = 404;
      response.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as { port: number };
  const host = new HeadlessHost(`http://localhost:${port}/`, {
    script: path.join(bundle, "main.js"),
  });
  try {
    await host.start();
    let text = "";
    await vi.waitFor(
      () => {
        text = String(host.evaluate(SHOWN));
        expect(text).toMatch(/^\S+ \S+ rgb/);
      },
      { timeout: 30_000, interval: 25 },
    );
    return text;
  } finally {
    host.close();
    server.close();
  }
}

it("replaces the platform with literals in a platform's release and on the web, dropping the other branches", async () => {
  const directory = path.join(out, "ios");
  const app = await bundleApp(root, {
    outDir: directory,
    hasBytecode: false,
    platform: "ios",
  });
  const native = readFileSync(path.join(app.bundle, "main.js"), "utf8");
  expect(native).toContain("only on iOS");
  expect(native).not.toContain("only on Android");
  expect(native).not.toContain("only on the web");
  expect(native).toContain("textContent=`ios true`");
  expect(native).toContain("Kept license");
  expect(native).not.toContain("remark");
  expect(native).not.toContain("Only on Android; ");
  const web = webCode(directory);
  expect(web).toContain("only on the web");
  expect(web).not.toContain("only on iOS");
  expect(web).not.toContain("only on Android");
  expect(web).not.toContain("nativium.platform");
  const css = webCode(directory, ".css");
  expect(css).toContain("(width>=0)");
  expect(css).not.toContain("--");
  expect(css).not.toContain("nativium-platform");
  expect(await shown(app.bundle)).toBe(
    `ios true rgb(0, 128, 0) 2 matrix(1, 0, 0, 1, 10, 0) 1px 0px "/* a string */" "'"`,
  );
}, 120_000);

it("reads the platform from the host in a release built for no one platform", async () => {
  const app = await bundleApp(root, {
    outDir: path.join(out, "shared"),
    hasBytecode: false,
  });
  const native = readFileSync(path.join(app.bundle, "main.js"), "utf8");
  expect(native).toContain("only on iOS");
  expect(native).toContain("only on Android");
  expect(await shown(app.bundle)).toBe(
    `android true rgb(0, 128, 0) 2 matrix(1, 0, 0, 1, 10, 0) 1px 0px "/* a string */" "'"`,
  );
}, 120_000);

it("leaves NODE_ENV as it found it, so a dev server started after a release bundles its dependencies for development", async () => {
  const nodeEnv = env.NODE_ENV;
  delete env.NODE_ENV;
  try {
    await bundleApp(root, {
      outDir: path.join(out, "unset"),
      hasBytecode: false,
      platform: "android",
    });
    expect(env.NODE_ENV).toBeUndefined();
  } finally {
    env.NODE_ENV = nodeEnv;
  }
});

it("reads the platform from the connected host in dev, and serves the web its own", async () => {
  const server = await createServer({
    root,
    configFile: false,
    mode: "development",
    logLevel: "error",
    plugins: [nativium({ entry: "/src/main.ts" })],
    server: { port: 0 },
  });
  await server.listen();
  const host = new HeadlessHost(server.resolvedUrls?.local[0] ?? "");
  try {
    const web =
      await server.environments.client.transformRequest("/src/main.ts");
    const env = /import\.meta\.env = (\{.*?\});/.exec(web?.code ?? "")?.[1];
    expect(
      vm.runInNewContext(`(${env ?? "{}"})`) as Record<string, unknown>,
    ).toMatchObject({ NATIVIUM_PLATFORM: "web", NATIVIUM_NATIVE: false });
    const style =
      await server.environments.client.transformRequest("/src/style.css");
    expect(style?.code).toContain("(width >= 0)");
    expect(style?.code).not.toContain("(--");
    await host.start();
    await vi.waitFor(
      () => {
        expect(host.evaluate(SHOWN)).toBe(
          `android true rgb(0, 128, 0) 2 matrix(1, 0, 0, 1, 10, 0) 1px 0px "/* a string */" "'"`,
        );
      },
      { timeout: 60_000, interval: 25 },
    );
  } finally {
    host.close();
    await server.close();
  }
}, 120_000);
