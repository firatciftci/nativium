import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, expect, it } from "vitest";
import { buildRelease } from "./release-build.ts";

const root = mkdtempSync(path.join(os.tmpdir(), "release-build-"));

function leaveApp(dist: string, name: string): void {
  mkdirSync(dist, { recursive: true });
  writeFileSync(path.join(dist, name), "");
}

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

it("builds again over an app another commit left, and says so", async () => {
  const dist = path.join(root, "ios");
  const said: Array<string> = [];
  leaveApp(dist, "another-commit.app");
  await buildRelease(
    dist,
    () => {
      leaveApp(dist, "this-tree.app");
    },
    (line) => {
      said.push(line);
    },
  );
  expect(readdirSync(dist)).toEqual(["this-tree.app"]);
  expect(said).toEqual([`release build: ${dist} built from this tree`]);
});

it("fails when the build leaves no app, instead of testing the one another commit left", async () => {
  const dist = path.join(root, "android");
  const said: Array<string> = [];
  leaveApp(dist, "another-commit.apk");
  await expect(
    buildRelease(
      dist,
      async () => {},
      (line) => {
        said.push(line);
      },
    ),
  ).rejects.toThrow(`the build left nothing in ${dist}`);
  expect(existsSync(dist)).toBe(false);
  expect(said).toEqual([]);
});
