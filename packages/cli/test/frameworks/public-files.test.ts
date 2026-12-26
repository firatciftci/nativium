import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { releaseBundle } from "./harness.ts";
import { root } from "./release.ts";

it.for([
  ["astro", "public/picture.svg"],
  ["astro-static", "public/picture.svg"],
  ["next", "public/hello.html"],
  ["next-pages", "public/hello.html"],
  ["nuxt", "public/picture.svg"],
  ["react-router", "public/picture.svg"],
  ["sveltekit", "static/picture.svg"],
  ["tanstack-start", "public/picture.svg"],
] as const)(
  "puts the files of the public folder in the app: %s",
  { timeout: 300_000 },
  async ([name, file]) => {
    const app = path.join(root, "frameworks", name);
    const out = mkdtempSync(path.join(tmpdir(), "nativium-public-"));
    try {
      const { bundle } = await releaseBundle(app, out);
      expect(readFileSync(path.join(bundle, path.basename(file)), "utf8")).toBe(
        readFileSync(path.join(app, file), "utf8"),
      );
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  },
);
