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
