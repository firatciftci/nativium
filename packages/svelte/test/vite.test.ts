import { nativium } from "@nativium/vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { expect, it } from "vitest";

it.each([
  [
    "inline options",
    "fixtures/inline",
    {
      preprocess: {
        markup: ({ content }: { content: string }) => ({
          code: content.replaceAll("%greeting%", "preprocessed"),
        }),
      },
      compilerOptions: { discloseVersion: false },
    },
  ],
  ["svelte.config.js", "fixtures/configured", undefined],
])(
  "compiles web and native components with the preprocessors and compiler options of %s",
  async (_, root, options) => {
    const server = await createServer({
      root: fileURLToPath(new URL(root, import.meta.url)),
      configFile: false,
      logLevel: "silent",
      plugins: [svelte(options), nativium()],
      server: { middlewareMode: true, hmr: false, ws: false },
    });
    try {
      const compile = async (environment: string): Promise<string> => {
        const result =
          await server.environments[environment]?.transformRequest(
            "/src/App.svelte",
          );
        return result?.code ?? "";
      };
      for (const code of [await compile("client"), await compile("native")]) {
        expect(code).toContain("preprocessed");
        expect(code).not.toContain("%greeting%");
        expect(code).not.toContain("disclose-version");
      }
    } finally {
      await server.close();
    }
  },
);

it("compiles the platform custom media of a style block, on an import too", async () => {
  const server = await createServer({
    root: fileURLToPath(new URL("fixtures/platform", import.meta.url)),
    configFile: false,
    logLevel: "silent",
    plugins: [svelte(), nativium()],
    server: { middlewareMode: true, hmr: false, ws: false },
  });
  try {
    const compile = async (
      environment: string,
      url: string,
    ): Promise<string> => {
      const result =
        await server.environments[environment]?.transformRequest(url);
      return result?.code ?? "";
    };
    const block = "/src/App.svelte?svelte&type=style&lang.css";
    await compile("native", "/src/App.svelte");
    const native = await compile("native", block);
    expect(native).toContain("(-nativium-platform: ios)");
    expect(native).toContain("(-nativium-platform: android)");
    expect(native).not.toContain("(--");
    await compile("client", "/src/App.svelte");
    const web = await compile("client", block);
    expect(web.match(/@media \(width < 0\)/g)).toHaveLength(2);
    expect(web).not.toContain("(--");
  } finally {
    await server.close();
  }
});
