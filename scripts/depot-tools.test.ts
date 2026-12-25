import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, expect, it } from "vitest";
import { checkoutAt } from "./depot-tools.ts";

const directory = mkdtempSync(path.join(tmpdir(), "sn-depot-tools-"));
const origin = path.join(directory, "origin");

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

function commit(text: string): string {
  const git = (...args: Array<string>): string =>
    execFileSync(
      "git",
      [
        "-C",
        origin,
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.com",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { encoding: "utf8" },
    ).trim();
  writeFileSync(path.join(origin, "gclient"), text);
  git("add", ".");
  git("commit", "--quiet", "-m", text);
  return git("rev-parse", "HEAD");
}

it("checks out the pinned commit, whatever the remote's newest one is, and moves a checkout left at another", () => {
  mkdirSync(origin);
  execFileSync("git", ["-C", origin, "init", "--quiet"]);
  const first = commit("first");
  const second = commit("second");
  commit("newest");
  const checkout = path.join(directory, "checkout");
  const read = (): string =>
    readFileSync(path.join(checkout, "gclient"), "utf8");
  checkoutAt(checkout, origin, second);
  expect(read()).toBe("second");
  checkoutAt(checkout, origin, first);
  expect(read()).toBe("first");
  writeFileSync(path.join(checkout, "gclient"), "changed");
  checkoutAt(checkout, origin, second);
  expect(read()).toBe("second");
});
