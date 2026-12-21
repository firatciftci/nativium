import { mkdtempSync, readdirSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { devEngine, useBuiltEngine } from "nativium/internal/engine";

it("takes an engine that another process compiled into a folder without bundling it again", async () => {
  const folder = realpathSync(
    mkdtempSync(path.join(tmpdir(), "sn-dev-engine-built-")),
  );
  useBuiltEngine(folder, "0123456789abcdef");
  await expect(devEngine(folder)).resolves.toBe("0123456789abcdef");
  expect(readdirSync(folder)).toEqual([]);
});
