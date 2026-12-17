import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { transformWithOxc } from "vite";
import { expect, it } from "vitest";
import { compile } from "nativium/internal/build";
import { symbolicate } from "nativium/internal/symbolicate";
import { hasVm, runOnVm } from "./frameworks/vm.ts";

const SOURCE = `type Item = { name: string };

function check(item: Item): void {
  if (item.name === "") throw new Error("empty name");
}

try {
  check({ name: "" });
} catch (error) {
  print((error as Error).stack);
}
`;

(hasVm ? it : it.skip)(
  "maps a release app's stack back to the source through the build's source maps",
  async () => {
    const root = mkdtempSync(path.join(tmpdir(), "nativium-symbolicate-"));
    try {
      const bundle = path.join(root, "dist/native");
      mkdirSync(path.join(root, "src"), { recursive: true });
      mkdirSync(bundle, { recursive: true });
      const file = path.join(root, "src/check.ts");
      writeFileSync(file, SOURCE);
      const { code, map } = await transformWithOxc(SOURCE, file, {
        sourcemap: true,
      });
      writeFileSync(
        path.join(bundle, "main.js"),
        `${code}\n//# sourceMappingURL=main.js.map\n`,
      );
      writeFileSync(
        path.join(bundle, "main.js.map"),
        JSON.stringify({ ...map, sources: ["../../src/check.ts"] }),
      );
      compile(bundle);
      const lines = await runOnVm(path.join(bundle, "main.hbc"));
      const stack = lines.join("\n");
      expect(stack).toMatch(/at check \(address at \S+\/main\.hbc:1:\d+\)/);
      const frame = /address at \S+\/main\.hbc(:1:\d+)/.exec(stack)?.[1];
      for (const reported of [
        stack,
        `    at check (address at main.js${frame})`,
      ])
        expect(symbolicate(reported, root)).toContain(
          "at check (src/check.ts:4:31)",
        );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
  60_000,
);
