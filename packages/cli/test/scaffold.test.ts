import { create, createModule } from "create-nativium";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import process from "node:process";
import { afterAll, expect, it } from "vitest";
import { kotlinSpecs, link, swiftSpecs } from "#link";

mkdirSync(path.join(import.meta.dirname, ".scratch"), { recursive: true });
const root = mkdtempSync(
  path.join(import.meta.dirname, ".scratch", "scaffold-"),
);
const module = path.join(root, "my-greeter");
createModule(module);

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

const vitest = path.resolve(
  import.meta.dirname,
  "../../../node_modules/vitest/vitest.mjs",
);

function run(args: Array<string>): string {
  const result = spawnSync(process.execPath, [vitest, ...args], {
    cwd: module,
    encoding: "utf8",
  });
  expect(result.status, `${result.stdout}${result.stderr}`).toBe(0);
  return result.stdout;
}

it("writes the spec, both native sides, the web version, a fake, and a test", () => {
  const written = path.join(
    mkdtempSync(path.join(root, "written-")),
    "my-greeter",
  );
  createModule(written);
  const files = readdirSync(written, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      path
        .relative(written, path.join(entry.parentPath, entry.name))
        .split(path.sep)
        .join("/"),
    )
    .toSorted((a, b) => a.localeCompare(b));
  expect(files).toEqual([
    ".gitignore",
    "android/mygreeter/MyGreeterModule.kt",
    "ios/MyGreeterModule.swift",
    "package.json",
    "src/my-greeter.native.ts",
    "src/my-greeter.web.ts",
    "test/my-greeter.fake.ts",
    "test/my-greeter.test.ts",
    "tsconfig.json",
    "vite.config.ts",
  ]);
  expect(() => createModule(written)).toThrow("is not empty");
  expect(() => createModule(path.join(root, "1up"))).toThrow(
    "start it with a letter",
  );
});

it("passes its own test on the web version and the fake", () => {
  expect(run(["run", "--root", "."])).toContain("4 passed");
});

it("links into a new app that depends on it", () => {
  const app = path.join(root, "app");
  create(app, {
    template: "svelte",
    tailwind: false,
    preflight: false,
    ui: false,
  });
  const manifest = JSON.parse(
    readFileSync(path.join(app, "package.json"), "utf8"),
  ) as { dependencies: Record<string, string> };
  manifest.dependencies["my-greeter"] = "^0.1.0";
  writeFileSync(path.join(app, "package.json"), JSON.stringify(manifest));
  mkdirSync(path.join(app, "node_modules"));
  symlinkSync(module, path.join(app, "node_modules", "my-greeter"), "dir");
  const linked = link(app);
  expect(
    linked.specs.map((entry) => [entry.spec.name, entry.ios, entry.android]),
  ).toEqual([["MyGreeter", "MyGreeterModule", "mygreeter.MyGreeterModule"]]);
  expect(swiftSpecs(linked)[0]?.text).toContain("protocol MyGreeterSpec");
  expect(kotlinSpecs(linked)[0]?.text).toContain(
    "abstract class MyGreeterSpec",
  );
});
