import type * as Vite from "vite";
import { runInNewContext } from "node:vm";
import { expect, it, vi } from "vitest";
import { asScriptBody } from "#top-level-await";

vi.mock("vite", async (load) => {
  const vite = await load<typeof Vite>();
  return {
    ...vite,
    parseSync: (...args: Parameters<typeof vite.parseSync>) => {
      if (args[1].length > 3_000_000)
        throw new Error("Failed to convert rust `String` into napi `string`");
      return vite.parseSync(...args);
    },
  };
});

function lines(length: number, line: (index: number) => string): string {
  let text = "";
  for (let index = 0; text.length < length; index++) text += line(index);
  return text;
}

it("rewrites a bundle with top-level await that is too large to parse whole", async () => {
  const text = lines(600_000, (index) => `var inside${index} = import.meta;\n`);
  const source = [
    lines(
      900_000,
      (index) => `function a${index}(b) {\n\treturn b[${index}];\n}\n`,
    ),
    `var text = \`\n${text}\`;\n`,
    "var first = import.meta;\n",
    lines(
      2_000_000,
      (index) => `function c${index}(b) {\n\treturn b[${index}];\n}\n`,
    ),
    "var order = [];\n",
    'async function init_slow() {\n\torder.push("slow start");\n\tawait null;\n\torder.push("slow end");\n}\n',
    'function init_sibling() {\n\torder.push("sibling");\n}\n',
    "await init_slow();\ninit_sibling();\n",
    "var last = import.meta;\n",
    "export { first, last, order };\n",
  ].join("");
  const code = asScriptBody(source).toString();
  const run = runInNewContext(
    `(async () => {\n${code}\nreturn { text, first, last, order };\n})`,
  ) as () => Promise<unknown>;
  expect(await run()).toEqual({
    text: `\n${text}`,
    first: {},
    last: {},
    order: ["slow start", "sibling", "slow end"],
  });
});
