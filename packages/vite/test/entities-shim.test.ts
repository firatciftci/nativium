import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { normalizePath } from "vite";
import { expect, it } from "vitest";
import { shimRuntime } from "#plugins";

type Decode = {
  decodeHTML: (text: string) => string;
  HtmlEntityDecoder: new (emit: (codePoint: number) => void) => {
    write: (text: string, offset: number) => number;
    end: () => number;
  };
};

const parse5 = createRequire(import.meta.url).resolve("parse5");
const decodeFile = createRequire(parse5).resolve("entities/decode");
const dist = pathToFileURL(path.dirname(decodeFile)).href;

it("builds the HTML entity tables on first use instead of at startup", async () => {
  const shimmed = shimRuntime(
    normalizePath(decodeFile),
    readFileSync(decodeFile, "utf8"),
  );
  const directory = mkdtempSync(path.join(tmpdir(), "entities-"));
  const counter = { inits: 0 };
  Reflect.set(globalThis, "__entitiesCounter", counter);
  writeFileSync(
    path.join(directory, "format.mjs"),
    `import * as format from "${dist}/internal/decode-data-format.js";
export const { BUCKET_HASH_1, BUCKET_HASH_2, CHAR_REMAP, pairIndex } = format;
export function initDecodeData(data) {
  globalThis.__entitiesCounter.inits++;
  return format.initDecodeData(data);
}`,
  );
  writeFileSync(
    path.join(directory, "decode.mjs"),
    shimmed
      .replaceAll('from "./', () => `from "${dist}/`)
      .replace(`"${dist}/internal/decode-data-format.js"`, '"./format.mjs"')
      .replace(/^\/\/# sourceMappingURL=.*$/m, ""),
  );
  try {
    const decode = (await import(
      pathToFileURL(path.join(directory, "decode.mjs")).href
    )) as Decode;
    expect(counter.inits).toBe(0);
    expect(decode.decodeHTML("&amp;&notin;&copy")).toBe("&∉©");
    const points: Array<number> = [];
    const decoder = new decode.HtmlEntityDecoder((codePoint) => {
      points.push(codePoint);
    });
    decoder.write("&hearts;", 1);
    expect(String.fromCodePoint(...points)).toBe("♥");
    expect(counter.inits).toBe(1);
  } finally {
    rmSync(directory, { recursive: true });
    Reflect.deleteProperty(globalThis, "__entitiesCounter");
  }
});
