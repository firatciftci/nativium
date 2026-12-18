import path from "node:path";
import { expect, it } from "vitest";
import { hostShell, hostUnits } from "./compile-hosts.ts";

const counter = path.resolve(import.meta.dirname, "../apps/counter");

it("finds every native unit of both hosts", () => {
  expect(hostUnits("android")).toContain("credentials");
  expect(hostUnits("android")).toContain("billing");
  expect(hostUnits("ios")).toContain("NativiumCredentials");
  expect(hostUnits("ios")).toContain("NativiumPurchases");
});

it.each(["android", "ios"] as const)(
  "links every %s unit into the app compile-hosts builds",
  async (platform) => {
    const shell = await hostShell(counter, platform);
    expect(shell.linked.units[platform]).toEqual(
      expect.arrayContaining(hostUnits(platform)),
    );
  },
);
