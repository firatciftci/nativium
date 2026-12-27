import { HeadlessHost } from "@nativium/core/internal/dev";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { SETTLE, text, UNREACHABLE } from "./harness.ts";
import { bundle, copyApp, root } from "./release.ts";

const MOVED = '{ source: "/", destination: "/about", permanent: false }';

it.for<
  [name: string, by: string, file: string, change: (code: string) => string]
>([
  [
    "astro",
    "its page",
    "src/pages/index.astro",
    (code) =>
      code.replace(
        "export const prerender = true;",
        'export const prerender = false;\nif (Astro.url.pathname === "/") return Astro.redirect("/about");',
      ),
  ],
  [
    "next",
    "its config",
    "next.config.mjs",
    () => `export default { redirects: async () => [${MOVED}] };\n`,
  ],
  [
    "next",
    "its page",
    "app/page.tsx",
    () =>
      'import { redirect } from "next/navigation";\n\nexport const dynamic = "force-dynamic";\n\nexport default function Home() {\n  redirect("/about");\n}\n',
  ],
  [
    "next-pages",
    "its config",
    "next.config.mjs",
    (code) => code.replace("async () => [", () => `async () => [${MOVED},`),
  ],
  [
    "next-pages",
    "its page",
    "pages/index.tsx",
    () =>
      'export const getServerSideProps = async () => ({\n  redirect: { destination: "/about", permanent: false },\n});\n\nexport default function Home() {\n  return null;\n}\n',
  ],
  [
    "react-router",
    "its loader",
    "app/routes/home.tsx",
    () =>
      'import { redirect } from "react-router";\n\nexport function loader() {\n  throw redirect("/about");\n}\n\nexport default function Home() {\n  return null;\n}\n',
  ],
  [
    "sveltekit",
    "its load function",
    "src/routes/+page.server.ts",
    () =>
      'import { redirect } from "@sveltejs/kit";\n\nexport const load = () => redirect(307, "/about");\n',
  ],
  [
    "tanstack-start",
    "a server function",
    "src/routes/index.tsx",
    (code) =>
      code
        .replace("Link }", "Link, redirect }")
        .replace(
          /\.handler\(\(\) => \[[^\]]*\]\)/u,
          '.handler((): Array<string> => {\n  throw redirect({ to: "/about" });\n})',
        ),
  ],
])(
  "starts frameworks/%s without a connection on the page that / redirects to in %s",
  { timeout: 300_000 },
  async ([name, , file, change]) => {
    const scratch = path.join(import.meta.dirname, "../.scratch");
    mkdirSync(scratch, { recursive: true });
    const folder = mkdtempSync(path.join(scratch, "redirect-"));
    const app = path.join(folder, name);
    copyApp(path.join(root, "frameworks", name), app);
    const changed = path.join(app, file);
    const code = existsSync(changed) ? readFileSync(changed, "utf8") : "";
    expect(change(code)).not.toBe(code);
    writeFileSync(changed, change(code));
    let host: HeadlessHost | null = null;
    try {
      await bundle(app, path.join(folder, "out"));
      const started = new HeadlessHost(UNREACHABLE, {
        script: path.join(folder, "out/native/main.js"),
      });
      host = started;
      await started.start();
      await vi.waitFor(() => {
        expect(
          started.evaluate(`[location.pathname, ${text("h1")}].join(" ")`),
        ).toBe("/about About");
      }, SETTLE);
    } finally {
      host?.close();
      rmSync(folder, { recursive: true, force: true });
    }
  },
);
