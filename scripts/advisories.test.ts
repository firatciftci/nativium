import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { vendored } from "./advisories.ts";

const root = path.resolve(import.meta.dirname, "..");

it("scans every crate the lockfile has no registry for, since OSV-Scanner skips those", () => {
  const packages = readFileSync(path.join(root, "Cargo.lock"), "utf8")
    .split("[[package]]")
    .slice(1);
  const local = packages
    .filter((entry) => !entry.includes("\nsource = "))
    .map((entry) => {
      const [, name = "", version = ""] =
        /name = "([^"]+)"\nversion = "([^"]+)"/.exec(entry) ?? [];
      return { name, version, ecosystem: "crates.io" };
    })
    .filter(({ name }) => !name.startsWith("nativium-"));
  expect(local.length).toBeGreaterThan(0);
  expect(vendored(path.join(root, "vendor"))).toEqual(
    expect.arrayContaining(local),
  );
});
