import { parseSync } from "vite";

const FILE = "./navigation-errors.js";
const THROWN = "VinextNavigationError";

function thrown(message: string, digest: string): string {
  return `throw new ${THROWN}(${message}, ${digest});`;
}

function redirect(status: number): string {
  return thrown(
    '"NEXT_REDIRECT"',
    `\`NEXT_REDIRECT;\${type};\${url};${status};\``,
  );
}

function fallback(status: number): string {
  const digest = JSON.stringify(`NEXT_HTTP_ERROR_FALLBACK;${status}`);
  return `() { ${thrown(digest, digest)} }`;
}

const FUNCTIONS = {
  redirect: `(url, type) { type ??= "replace"; ${redirect(307)} }`,
  permanentRedirect: `(url, type = "replace") { ${redirect(308)} }`,
  notFound: fallback(404),
  forbidden: fallback(403),
  unauthorized: fallback(401),
};
const SERVER_FUNCTIONS = {
  ...FUNCTIONS,
  redirect: `(url, type) { type ??= getHeadersAccessPhase() === "action" ? "push" : "replace"; ${redirect(307)} }`,
};
const PHASE =
  'import { getHeadersAccessPhase } from "./internal/headers-state.js";\n';

export function withNextErrors(code: string, isServer: boolean): string | null {
  const functions = new Map(
    Object.entries(isServer ? SERVER_FUNCTIONS : FUNCTIONS),
  );
  let changed = code;
  for (const node of parseSync("errors.js", code).program.body.toReversed()) {
    if (node.type !== "FunctionDeclaration") continue;
    const name = node.id?.name ?? "";
    const replacement = functions.get(name);
    if (replacement == null) continue;
    const [statement, ...others] = node.body?.body ?? [];
    if (
      others.length > 0 ||
      statement?.type !== "ThrowStatement" ||
      statement.argument.type !== "NewExpression" ||
      statement.argument.callee.type !== "Identifier" ||
      statement.argument.callee.name !== THROWN ||
      statement.argument.arguments.length !== 2
    )
      return null;
    functions.delete(name);
    changed = `${changed.slice(0, node.start)}function ${name}${replacement}${changed.slice(node.end)}`;
  }
  if (functions.size > 0) return null;
  return isServer ? PHASE + changed : changed;
}

export function hasNextErrors(code: string): boolean {
  const names = new Set(
    parseSync("navigation.js", code)
      .module.staticImports.filter(
        ({ moduleRequest }) => moduleRequest.value === FILE,
      )
      .flatMap(({ entries }) =>
        entries.map(({ importName }) => importName.name),
      ),
  );
  return Object.keys(FUNCTIONS).every((name) => names.has(name));
}
