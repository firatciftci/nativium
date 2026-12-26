import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createLogger, resolveConfig } from "vite";
import { expect, it } from "vitest";
import { transformPlugins } from "#plugins";

async function started(page: string, entry?: string) {
  const root = mkdtempSync(path.join(tmpdir(), "nativium-entry-"));
  mkdirSync(path.join(root, "src"));
  for (const name of ["main", "other", "more"])
    writeFileSync(path.join(root, `src/${name}.ts`), "");
  writeFileSync(path.join(root, "index.html"), page);
  const warnings: Array<string> = [];
  const customLogger = createLogger();
  customLogger.warn = (text) => {
    warnings.push(text);
  };
  const config = await resolveConfig(
    {
      root,
      configFile: false,
      customLogger,
      plugins: [transformPlugins({ ...(entry != null && { entry }) })],
    },
    "build",
  );
  return {
    input: config.environments.native?.build.rolldownOptions.input,
    warnings,
  };
}

it.each([
  ['<script type="module" src="/src/other.ts"></script>', "src/other.ts"],
  ['<script src="./src/other.ts?v=2" type="module"></script>', "src/other.ts"],
  [
    `<head><script type="module" src="https://example.com/a.js"></script>
     <script src="/src/more.ts"></script></head>
     <body><div id="app"></div><script type="module" src="src/other.ts"></script></body>`,
    "src/other.ts",
  ],
  ['<script type="module" src="/src/missing.ts"></script>', "src/main.ts"],
  ["<app-root></app-root>", "src/main.ts"],
])("starts the module that index.html starts: %s", async (page, input) => {
  expect(await started(page)).toEqual({ input, warnings: [] });
});

it("says which module it starts when index.html starts more than one", async () => {
  const page =
    '<script type="module" src="/src/other.ts"></script><script type="module" src="/src/more.ts"></script>';
  expect(await started(page)).toEqual({
    input: "src/other.ts",
    warnings: [
      "index.html starts more than one module, and a native app starts only the first, /src/other.ts. Import /src/more.ts from it, or set entry in the nativium() options.",
    ],
  });
  expect(await started(page, "/src/more.ts")).toEqual({
    input: "src/more.ts",
    warnings: [],
  });
});

it.each([
  ["width=device-width, initial-scale=1", null],
  ["WIDTH=Device-Width; initial-scale=1.0, viewport-fit=cover", null],
  ["width=1024", "width=1024"],
  [
    "width = 320 initial-scale=0.5, maximum-scale=1",
    "width=320 and initial-scale=0.5",
  ],
])(
  "warns about the viewport settings that a native app ignores: %s",
  async (content, ignored) => {
    const { warnings } = await started(
      `<meta name="viewport" content="${content}"><script type="module" src="/src/main.ts"></script>`,
    );
    expect(warnings).toEqual(
      ignored == null
        ? []
        : [
            `The native app ignores ${ignored} in index.html's viewport meta tag and lays the page out at the width of its view, while a browser follows the tag. Set width=device-width and initial-scale=1 to get the same layout in both.`,
          ],
    );
  },
);
