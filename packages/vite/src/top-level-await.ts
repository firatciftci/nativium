import type { BuildEnvironment, ESTree, Plugin, ViteBuilder } from "vite";
import MagicString from "magic-string";
import { parseSync, Visitor } from "vite";

const NAME = "nativium:top-level-await";
const ALL = "__nativium_all";
const PART_SIZE = 1_000_000;
const STATEMENT = /^(?:function|var) /gmu;
const SOURCE_MAP_URL = /\n\/\/# sourceMappingURL=[^\n]*\n?$/u;

type Api = { isAsync: boolean };

function initName(statement: ESTree.Statement): boolean | null {
  if (statement.type !== "ExpressionStatement") return null;
  const isAwaited = statement.expression.type === "AwaitExpression";
  const call = isAwaited
    ? (statement.expression as ESTree.AwaitExpression).argument
    : statement.expression;
  return call.type === "CallExpression" &&
    call.arguments.length === 0 &&
    call.callee.type === "Identifier" &&
    call.callee.name.startsWith("init_")
    ? isAwaited
    : null;
}

function startTogether(
  code: MagicString,
  source: string,
  offset: number,
  body: Array<ESTree.Statement>,
): void {
  let start = 0;
  while (start < body.length) {
    let end = start;
    let isAwaited = false;
    for (; end < body.length; end++) {
      const statement = body[end];
      const awaited = statement == null ? null : initName(statement);
      if (awaited == null) break;
      isAwaited ||= awaited;
    }
    const run = body.slice(start, end);
    const first = run[0];
    const last = run.at(-1);
    if (first != null && last != null && isAwaited && run.length > 1) {
      const calls = run.map((statement) => {
        const { expression } = statement as ESTree.ExpressionStatement;
        const call =
          expression.type === "AwaitExpression"
            ? expression.argument
            : expression;
        return source.slice(call.start, call.end);
      });
      code.overwrite(
        offset + first.start,
        offset + last.end,
        `await ${ALL}([${calls.join(", ")}]);`,
      );
    }
    start = Math.max(end, start + 1);
  }
}

function rewritePart(
  code: MagicString,
  source: string,
  offset: number,
  program: ESTree.Program,
): void {
  const lists: Array<Array<ESTree.Statement>> = [program.body];
  const overwrite = (start: number, end: number, text: string): void => {
    code.overwrite(offset + start, offset + end, text);
  };
  new Visitor({
    BlockStatement(node) {
      lists.push(node.body);
    },
    MetaProperty(node) {
      if (node.meta.name === "import") overwrite(node.start, node.end, "({})");
    },
    ImportDeclaration(node) {
      if (node.source.value !== "node:module")
        throw new Error(
          `a bundle with top-level await imports ${node.source.value}`,
        );
      overwrite(
        node.start,
        node.end,
        "var createRequire = () => (id) => require(id);",
      );
    },
    ExportNamedDeclaration(node) {
      code.remove(
        offset + node.start,
        offset + (node.declaration?.start ?? node.end),
      );
    },
    ExportDefaultDeclaration(node) {
      overwrite(node.start, node.declaration.start, "void ");
    },
  }).visit(program);
  for (const list of lists) startTogether(code, source, offset, list);
}

export function asScriptBody(source: string): MagicString {
  const code = new MagicString(source);
  let start = 0;
  let size = PART_SIZE;
  while (start < source.length) {
    STATEMENT.lastIndex = start + size;
    const end = STATEMENT.exec(source)?.index ?? source.length;
    const part = source.slice(start, end);
    const { program, errors } = parseSync("entry.js", part, {
      sourceType: "module",
    });
    if (errors.length > 0 && end < source.length) {
      size = (end - start) * 2;
      continue;
    }
    rewritePart(code, part, start, program);
    start = end;
    size = PART_SIZE;
  }
  code.prepend(`var ${ALL} = Promise.all.bind(Promise);\n`);
  return code;
}

export function topLevelAwait(): Plugin {
  const api: Api = { isAsync: false };
  return {
    name: NAME,
    apply: "build",
    api,
    outputOptions(options) {
      return api.isAsync
        ? {
            ...options,
            format: "esm",
            strictExecutionOrder: true,
            codeSplitting: false,
          }
        : null;
    },
    renderChunk(source, chunk) {
      if (!api.isAsync || !chunk.isEntry) return null;
      const code = asScriptBody(source);
      return {
        code: code.toString(),
        map: code.generateMap({ hires: "boundary" }),
      };
    },
    generateBundle(_, bundle) {
      if (!api.isAsync) return;
      for (const item of Object.values(bundle)) {
        if (item.type !== "chunk" || !item.isEntry) continue;
        const ending = SOURCE_MAP_URL.exec(item.code)?.[0] ?? "";
        item.code = `"use strict";(async function () {\n${item.code.slice(0, item.code.length - ending.length)}\n})().catch(function (error) {\n  reportError(error);\n});${ending}`;
        if (item.map != null) item.map.mappings = `;${item.map.mappings}`;
        const map = bundle[`${item.fileName}.map`];
        if (map?.type !== "asset") continue;
        const json = JSON.parse(String(map.source)) as { mappings: string };
        map.source = JSON.stringify({ ...json, mappings: `;${json.mappings}` });
      }
    },
  };
}

function isFormatError(error: unknown): boolean {
  const errors: unknown = Reflect.get(new Object(error), "errors");
  return (
    String(error).includes("INVALID_TLA_FORMAT") ||
    (Array.isArray(errors) &&
      errors.some(
        (item) =>
          Reflect.get(new Object(item), "code") === "INVALID_TLA_FORMAT",
      ))
  );
}

export async function buildNative(
  builder: ViteBuilder,
  environment: BuildEnvironment,
): ReturnType<ViteBuilder["build"]> {
  const plugin = environment.config.plugins.find((item) => item.name === NAME);
  const api = plugin?.api as Api | undefined;
  if (api == null) return builder.build(environment);
  const { logger } = environment;
  const error = logger.error.bind(logger);
  logger.error = () => {};
  try {
    return await builder.build(environment);
  } catch (error_) {
    if (!isFormatError(error_)) throw error_;
  } finally {
    logger.error = error;
  }
  api.isAsync = true;
  return builder.build(environment);
}
