import type { AddressInfo } from "node:net";
import { HeadlessHost } from "@nativium/core/internal/dev";
import { nativium } from "@nativium/vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer as createHttpServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createBuilder, createLogger, createServer } from "vite";
import { afterAll, expect, it, vi } from "vitest";

const component = (width: string): string => `<p>Styled</p>

<style>
  @import "./look/look.css";

  p {
    width: ${width};
    background-image: url("./look/dot.svg");
  }

  @counter-style dots {
    system: cyclic;
    symbols: ".";
  }
</style>
`;
const look = (color: string): string => `p {
  color: ${color};
  border-image-source: url("./dot.svg");
}

@container scroll-state(stuck: top) {
  p {
    color: red;
  }
}
`;

const scratch = fileURLToPath(new URL(".scratch", import.meta.url));
mkdirSync(scratch, { recursive: true });
const root = mkdtempSync(path.join(scratch, "style-block-"));
const write = (file: string, content: string): void => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), content);
};
write("package.json", JSON.stringify({ name: "app" }));
write(
  "index.html",
  '<!doctype html><html><body><script type="module" src="/src/main.ts"></script></body></html>',
);
write(
  "src/main.ts",
  'import { mount } from "svelte";\nimport App from "./App.svelte";\nmount(App, { target: document.body });\n',
);
write("src/App.svelte", component("50px"));
write("src/look/look.css", look("rgb(0, 128, 0)"));
write("src/look/dot.svg", '<svg xmlns="http://www.w3.org/2000/svg"/>');

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

const PROBE = `(() => {
  const element = document.querySelector("p");
  if (element == null) return "{}";
  const { color, width, backgroundImage, borderImageSource } = getComputedStyle(element);
  return JSON.stringify({ color, width, backgroundImage, borderImageSource });
})()`;

async function expectStyle(
  host: HeadlessHost,
  expected: Record<string, unknown>,
): Promise<void> {
  await vi.waitFor(
    () => {
      expect(JSON.parse(String(host.evaluate(PROBE)))).toMatchObject(expected);
    },
    { timeout: 30_000, interval: 50 },
  );
}

it("applies a sheet that a style block imports, and the block's own files, in development", async () => {
  const server = await createServer({
    root,
    configFile: false,
    mode: "development",
    logLevel: "silent",
    plugins: [svelte(), nativium({ entry: "/src/main.ts" })],
    server: { port: 0 },
  });
  await server.listen();
  const host = new HeadlessHost(server.resolvedUrls?.local[0] ?? "");
  try {
    await host.start();
    const image = expect.stringContaining("data:image/svg+xml") as unknown;
    await expectStyle(host, {
      color: "rgb(0, 128, 0)",
      width: "50px",
      backgroundImage: image,
      borderImageSource: image,
    });
    write("src/look/look.css", look("rgb(0, 0, 255)"));
    await expectStyle(host, { color: "rgb(0, 0, 255)", width: "50px" });
    write("src/App.svelte", component("70px"));
    await expectStyle(host, { color: "rgb(0, 0, 255)", width: "70px" });
  } finally {
    host.close();
    await server.close();
  }
}, 120_000);

it("applies a sheet that a style block imports, and the block's own files, in a release build", async () => {
  write("src/App.svelte", component("50px"));
  write("src/look/look.css", look("rgb(0, 128, 0)"));
  const warnings: Array<string> = [];
  const logger = createLogger("warn");
  logger.warn = (message) => {
    warnings.push(message);
  };
  const builder = await createBuilder({
    root,
    configFile: false,
    mode: "production",
    customLogger: logger,
    plugins: [svelte(), nativium({ entry: "/src/main.ts" })],
  });
  const { native } = builder.environments;
  if (native == null) throw new Error("the project has no native environment");
  await builder.build(native);
  const about = (feature: string): number =>
    warnings.filter((message) => message.includes(feature)).length;
  expect([about("@counter-style"), about("@container (stuck)")]).toEqual([
    1, 1,
  ]);
  const bundle = path.resolve(root, native.config.build.outDir);
  const files = createHttpServer((request, response) => {
    const { pathname } = new URL(request.url ?? "/", "http://localhost");
    const file = path.join(bundle, pathname);
    response.statusCode =
      existsSync(file) && statSync(file).isFile() ? 200 : 404;
    response.end(response.statusCode === 200 ? readFileSync(file) : "");
  });
  await new Promise<void>((resolve) => files.listen(0, resolve));
  const { port } = files.address() as AddressInfo;
  const host = new HeadlessHost(`http://localhost:${port}/`, {
    script: path.join(bundle, "main.js"),
  });
  try {
    await host.start();
    const image = expect.stringContaining("data:image/svg+xml") as unknown;
    await expectStyle(host, {
      color: "rgb(0, 128, 0)",
      width: "50px",
      backgroundImage: image,
      borderImageSource: image,
    });
  } finally {
    host.close();
    files.close();
  }
}, 120_000);
