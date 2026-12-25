import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { APP, hostShell, hostUnits } from "./compile-hosts.ts";

const repo = path.resolve(import.meta.dirname, "..");
const root = path.join(repo, APP);

it("finds every native unit of both hosts", () => {
  expect(hostUnits("android")).toContain("credentials");
  expect(hostUnits("android")).toContain("billing");
  expect(hostUnits("ios")).toContain("NativiumCredentials");
  expect(hostUnits("ios")).toContain("NativiumPurchases");
});

it.each(["android", "ios"] as const)(
  "links every %s unit into the app compile-hosts builds",
  async (platform) => {
    const shell = await hostShell(root, platform);
    expect(shell.linked.units[platform]).toEqual(
      expect.arrayContaining(hostUnits(platform)),
    );
  },
);

it.each([
  ["android", "kt"],
  ["ios", "swift"],
] as const)(
  "links every app's own %s modules into the app compile-hosts builds",
  async (platform, extension) => {
    const { linked } = await hostShell(root, platform);
    const folders = linked.packages.map(({ directory }) =>
      path.join(realpathSync(directory), platform),
    );
    const sources = execFileSync("git", ["ls-files", `apps/*.${extension}`], {
      cwd: repo,
      encoding: "utf8",
    })
      .trim()
      .split("\n")
      .map((file) => path.join(repo, file));
    expect(sources).not.toEqual([repo]);
    expect(
      sources.filter((file) =>
        folders.every((folder) => !file.startsWith(`${folder}${path.sep}`)),
      ),
    ).toEqual([]);
  },
);
