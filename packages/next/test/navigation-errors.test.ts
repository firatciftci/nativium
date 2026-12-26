import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { hasNextErrors, withNextErrors } from "#navigation-errors";

const SHIMS = import.meta.resolve("vinext/shims/navigation");

function shim(name: string): string {
  return readFileSync(fileURLToPath(new URL(name, SHIMS)), "utf8");
}

const errors = shim("navigation-errors.js");

it.for([true, false])(
  "gives vinext's functions Next.js's errors, on a server: %s",
  (isServer) => {
    const changed = withNextErrors(errors, isServer);
    expect(changed).toMatch(/NEXT_REDIRECT;\$\{type\};\$\{url\};307;/);
    expect(changed).not.toContain("encodeURIComponent");
    expect(changed?.includes("getHeadersAccessPhase()")).toBe(isServer);
  },
);

it.for([
  "function notFound(",
  "throw new VinextNavigationError(",
  "function redirect(url, type) {",
])("notices when vinext no longer has '%s'", (found) => {
  expect(errors).toContain(found);
  const changed = errors.split(found).join("function other(");
  expect(withNextErrors(changed, true)).toBeNull();
});

it.for(["navigation.js", "navigation.react-server.js"])(
  "notices when %s takes the functions from another file",
  (name) => {
    const code = shim(name);
    expect(hasNextErrors(code)).toBe(true);
    expect(
      hasNextErrors(code.replace("./navigation-errors.js", "./errors.js")),
    ).toBe(false);
  },
);
