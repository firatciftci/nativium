import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, expect, it } from "vitest";
import { stage } from "#hosts";

const root = mkdtempSync(path.join(tmpdir(), "nativium-stage-"));

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

it("ships the bytecode of a compiled script without its source", () => {
  const bundle = path.join(root, "bundle");
  for (const file of [
    "main.js",
    "main.hbc",
    "main.hbc.map",
    "intl/ios.gaps",
    "intl/android.gaps",
    "__nativium/webgl.js",
    "__nativium/webgl.hbc",
    "__nativium/plain.js",
    "assets/data.json",
  ]) {
    mkdirSync(path.dirname(path.join(bundle, file)), { recursive: true });
    writeFileSync(path.join(bundle, file), file);
  }
  const target = path.join(root, "app");
  stage(bundle, target, "ios");
  const shipped = readdirSync(target, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      path
        .relative(target, path.join(entry.parentPath, entry.name))
        .replaceAll("\\", "/"),
    )
    .toSorted((a, b) => a.localeCompare(b));
  expect(shipped).toEqual([
    "__nativium/plain.js",
    "__nativium/webgl.hbc",
    "assets/data.json",
    "intl/ios.gaps",
    "main.hbc",
  ]);
});
