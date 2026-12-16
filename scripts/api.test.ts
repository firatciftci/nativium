import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { apiSections, ENTRIES, exportsOf } from "./api.ts";

const root = path.resolve(import.meta.dirname, "..");
const reference = path.join(root, "documentation", "docs", "98-reference");
const GENERATED =
  /<!-- generated: ([\w-]+) -->\n([\s\S]*?)<!-- end generated -->/g;
const PROPER_NOUNS = new Set(["Chrome", "Hermes", "Safari"]);
const WEB_API =
  /^packages\/(?:core\/src\/(?:web\/|dom\/|intl[^/]*\.ts$|renderer\.ts$)|vite\/src\/chunks\.ts$)/;

function files(directory: string, pattern: RegExp): Array<string> {
  return execFileSync("git", ["ls-files", directory], {
    cwd: root,
    encoding: "utf8",
  })
    .split("\n")
    .filter((file) => pattern.test(file));
}

function placed(): Map<string, string> {
  const out = new Map<string, string>();
  for (const name of readdirSync(reference)) {
    if (!name.endsWith(".md")) continue;
    const text = readFileSync(path.join(reference, name), "utf8");
    for (const [, key = "", body = ""] of text.matchAll(GENERATED))
      out.set(key, body.trim());
  }
  return out;
}

describe("the public API", () => {
  it("exports the same names and signatures from every build", () => {
    for (const entry of ENTRIES) {
      const [first = "", ...others] = entry.builds;
      for (const other of others)
        expect(exportsOf(other), `${entry.specifier} in ${other}`).toEqual(
          exportsOf(first),
        );
    }
  });

  it("documents every export with its current signature", async () => {
    const blocks = placed();
    const sections = Object.entries(await apiSections());
    for (const [key, section] of sections)
      expect(blocks.get(key), key).toBe(section.trim());
  });

  it("prints a type alias from another file with that file's text", () => {
    const options = exportsOf("packages/core/src/headless.ts").find(
      ({ name }) => name === "HeadlessOptions",
    );
    expect(options?.signature).toContain('profile?: "android" | "ios";');
  });

  it("words its own errors in one style", () => {
    const sources = [
      ...files("packages", /\.(?:ts|svelte)$/),
      ...files("scripts", /\.ts$/),
    ].filter((file) => /\/src\/|^scripts\//.test(file));
    const problems: Array<string> = [];
    for (const file of sources) {
      const text = readFileSync(path.join(root, file), "utf8");
      const kinds = WEB_API.test(file) ? "Error" : "Error|TypeError|RangeError";
      const pattern = new RegExp(
        String.raw`new (?:${kinds})\(\s*([\x60"])((?:(?!\1).)*)\1`,
        "gs",
      );
      for (const match of text.matchAll(pattern)) {
        const message = match[2] ?? "";
        const [word = ""] = message.split(/[\s:]/, 1);
        const isCapitalized =
          /^[A-Z][a-z]+$/.test(word) && !PROPER_NOUNS.has(word);
        if (isCapitalized || /\.\s*$/.test(message))
          problems.push(`${file}: ${message}`);
      }
    }
    expect(problems).toEqual([]);
  });
});
