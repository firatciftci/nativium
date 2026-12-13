import MagicString from "magic-string";
import { expect, it } from "vitest";
import { transformModule } from "#web/module-transform";
import { sourceMap } from "#web/source-map";

it("encodes decoded mappings as magic-string does", () => {
  const s = new MagicString(
    'import { a } from "./lib.js";\nconst c = a(1) + a(-2);\n\n  export default c;\n',
  );
  s.overwrite(0, 29, " ".repeat(29));
  s.overwrite(40, 41, "(0,__sn_i0.a)");
  s.overwrite(49, 50, "(0,__sn_i0.a)");
  s.prepend('(function*(){"use strict";yield;').append("\n})");
  const decoded = s.generateDecodedMap({ hires: "boundary" }).mappings;
  const { mappings } = s.generateMap({ hires: "boundary" });
  expect(JSON.parse(sourceMap("page#module1", decoded))).toEqual({
    version: 3,
    sources: ["page#module1"],
    names: [],
    mappings,
  });
});

it("maps the call of an imported function to the callee, where V8 reports it", () => {
  const source = 'import { a } from "./lib.js";\nlet c = 1;\n  c += a(c);\n';
  const result = transformModule(source, "$snimp");
  if ("error" in result) throw new Error(result.error);
  const line = result.code.split("\n", 3)[2] ?? "";
  const paren = line.indexOf(")(") + 1;
  const segment = result.mappings[2]?.find(([column]) => column === paren);
  expect(segment?.slice(2)).toEqual([
    2,
    source.split("\n", 3)[2]?.indexOf("a("),
  ]);
});
