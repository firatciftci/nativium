import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { documentWarning, failurePage } from "#pages";
import { integration } from "#vite";

const ENTRY = "\0virtual:vinext-client-entry";

function transformed(code: string): unknown {
  const plugin = integration()[0]?.plugins.find(
    ({ name }) => name === "nativium:next-entry",
  );
  if (typeof plugin?.transform !== "function")
    throw new TypeError("no transform");
  return Reflect.apply(
    plugin.transform,
    {
      error: (message: string) => {
        throw new Error(message);
      },
    },
    [code, ENTRY],
  );
}

it("renders vinext's Pages Router entry into an empty page", () => {
  const code = `import { hydrateRoot as h } from "react-dom/client";\nh(container, element);`;
  expect(transformed(code)).toEqual({
    code: code.replace("react-dom/client", "virtual:nativium/next-root"),
    map: null,
  });
});

it.for([
  `import { createRoot } from "react-dom/client";\ncreateRoot(container);`,
  `import { hydrateRoot, createRoot } from "react-dom/client";\nhydrateRoot(container, element);`,
  `import { hydrateRoot } from "react-dom/client";\nstart(hydrateRoot);`,
  `import { hydrate } from "./hydrate.js";\nhydrate();`,
])("stops the build when vinext's entry changes to %s", (code) => {
  expect(() => transformed(code)).toThrow("no longer calls hydrateRoot()");
});

it("reads the app's own error page and document", () => {
  const root = mkdtempSync(path.join(tmpdir(), "nativium-next-"));
  const pages = path.join(root, "src/pages");
  try {
    mkdirSync(pages, { recursive: true });
    expect(failurePage(root)).toBe("/_error");
    expect(documentWarning(root)).toBeNull();
    const write = (script: string): void => {
      writeFileSync(
        path.join(pages, "_document.tsx"),
        `export default () => <Html><body>${script}<Main /></body></Html>;`,
      );
    };
    write('<script src="/analytics.js" />');
    expect(documentWarning(root)).toBeNull();
    write('<script type="module" src="/analytics.js" />');
    expect(documentWarning(root)).toContain(
      `${path.join("src", "pages", "_document.tsx")} has a <script type="module">`,
    );
    writeFileSync(path.join(pages, "500.tsx"), "");
    expect(failurePage(root)).toBe("/500");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
