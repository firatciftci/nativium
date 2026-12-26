import type { ESTree } from "vite";
import { parseSync, Visitor } from "vite";

export function throwOnEarlyReads(bundle: string): string {
  const { program } = parseSync("bundle.js", bundle, { sourceType: "script" });
  let top: Array<ESTree.Statement> = program.body;
  new Visitor({
    BlockStatement({ body }) {
      if (body.length > top.length) top = body;
    },
  }).visit(program);
  let result = "";
  let last = 0;
  for (const statement of top) {
    if (statement.type !== "VariableDeclaration" || statement.kind !== "var")
      continue;
    result += `${bundle.slice(last, statement.start)}let`;
    last = statement.start + 3;
  }
  if (last === 0) throw new Error("the bundle declares no top-level value");
  return result + bundle.slice(last);
}
