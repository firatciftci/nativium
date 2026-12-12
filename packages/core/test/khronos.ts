import { parse } from "acorn";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
const SOURCE = /\bsrc\s*=\s*["']([^"']+)["']/i;
const TYPE = /\btype\s*=\s*["']([^"']+)["']/i;
const LANGUAGE = /\blanguage\s*=\s*["']([^"']+)["']/i;
const TIMEOUT = 20_000;
const FOLDERS = [
  "conformance/attribs",
  "conformance/buffers",
  "conformance/canvas",
  "conformance/context",
  "conformance/limits",
  "conformance/misc",
  "conformance/programs",
  "conformance/reading",
  "conformance/renderbuffers",
  "conformance/rendering",
  "conformance/state",
  "conformance/uniforms",
  "conformance2/attribs",
  "conformance2/buffers",
  "conformance2/context",
  "conformance2/misc",
  "conformance2/programs",
  "conformance2/query",
  "conformance2/reading",
  "conformance2/renderbuffers",
  "conformance2/rendering",
  "conformance2/samplers",
  "conformance2/state",
  "conformance2/sync",
  "conformance2/transform_feedback",
  "conformance2/uniforms",
  "conformance2/vertex_arrays",
];
const UNSUPPORTED =
  /\.(?:png|jpe?g|gif|svg|webm|mp4|ogv)\b|<iframe|<img|<video|Worker\(|OffscreenCanvas|createImageBitmap|getContext\(\s*["']2d|ImageData|XMLHttpRequest|fetch\(|loadTexture|loadImage|loadStandard\w+|loadProgramFromFile|loadShaderFromFile|setupSimpleTexturedProgram|readFile|window\.open|location\.search/;

function isScript(attributes: string): boolean {
  const language = LANGUAGE.exec(attributes)?.[1];
  const type = (
    TYPE.exec(attributes)?.[1] ??
    (language == null ? undefined : `text/${language}`)
  )?.toLowerCase();
  return type == null || type === "text/javascript" || type === "module";
}

function globalize(source: string): string {
  let program: ReturnType<typeof parse>;
  try {
    program = parse(source, { ecmaVersion: "latest" });
  } catch {
    return source;
  }
  const edits: Array<[number, number, string]> = [];
  for (const node of program.body) {
    if (node.type === "ExpressionStatement" && node.directive === "use strict")
      edits.push([node.start, node.end, ""]);
    if (node.type === "VariableDeclaration" && node.kind !== "var")
      edits.push([node.start, node.start + node.kind.length, "var"]);
    if (node.type === "ClassDeclaration") {
      edits.push(
        [node.start, node.start, `var ${node.id.name} = `],
        [node.end, node.end, ";"],
      );
    }
  }
  let out = source;
  for (const [start, end, value] of edits.toReversed())
    out = out.slice(0, start) + value + out.slice(end);
  return out;
}

function localScripts(file: string, html: string): Array<string> {
  const found: Array<string> = [];
  for (const [, attributes = ""] of html.matchAll(SCRIPT)) {
    const src = SOURCE.exec(attributes)?.[1];
    if (src == null || /js-test-(?:pre|post)|webgl-test-utils/.test(src))
      continue;
    found.push(readFileSync(path.resolve(path.dirname(file), src), "utf8"));
  }
  return found;
}

function isSupported(file: string): boolean {
  const html = readFileSync(file, "utf8");
  return [html, ...localScripts(file, html)].every(
    (text) => !UNSUPPORTED.test(text),
  );
}

export function khronosPages(root: string): Array<string> {
  const pages: Array<string> = [];
  for (const folder of FOLDERS) {
    const entries = readdirSync(path.join(root, folder)).toSorted((a, b) =>
      a.localeCompare(b),
    );
    for (const entry of entries)
      if (
        entry.endsWith(".html") &&
        isSupported(path.join(root, folder, entry))
      )
        pages.push(`${folder}/${entry}`);
  }
  return pages;
}

export function khronosCase(root: string, page: string): string {
  const file = path.join(root, page);
  const html = readFileSync(file, "utf8");
  const scripts: Array<string> = [];
  for (const [, attributes = "", inline = ""] of html.matchAll(SCRIPT)) {
    if (!isScript(attributes)) continue;
    const src = SOURCE.exec(attributes)?.[1];
    scripts.push(
      globalize(
        src == null
          ? inline
          : readFileSync(path.resolve(path.dirname(file), src), "utf8"),
      ),
    );
    if (src?.endsWith("js-test-pre.js") === true)
      scripts.push(
        `finishTest = function () { _flushBufferedLogsToConsole(); successfullyParsed = true; (0, eval)(${JSON.stringify(
          readFileSync(
            path.resolve(path.dirname(file), src, "..", "js-test-post.js"),
            "utf8",
          ),
        )}); };`,
      );
  }
  const head = html.slice(0, Math.max(html.search(/<body\b/i), 0));
  const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? "";
  const data = [...head.matchAll(SCRIPT)]
    .filter(([, attributes = ""]) => !isScript(attributes))
    .map(([whole]) => whole);
  const markup = [
    ...data,
    body.replaceAll(SCRIPT, (whole, attributes: string) =>
      isScript(attributes) ? "" : whole,
    ),
  ].join("");
  return `new Promise((resolve) => {
  const before = new Set(Object.getOwnPropertyNames(globalThis));
  window._didNotifyFinishedToHarness = false;
  window.jsTestIsAsync = false;
  window.successfullyParsed = false;
  const results = [];
  const fail = (error) =>
    results.push([0, "exception: " + String(error && error.message)]);
  const wrap = (callback) =>
    typeof callback === "function"
      ? function (...args) {
          try {
            return callback.apply(this, args);
          } catch (error) {
            fail(error);
          }
        }
      : callback;
  const timers = (window.__khronosTimers ??= {
    setTimeout: window.setTimeout,
    setInterval: window.setInterval,
    requestAnimationFrame: window.requestAnimationFrame,
  });
  for (const [name, original] of Object.entries(timers))
    window[name] = (callback, ...rest) =>
      original.call(window, wrap(callback), ...rest);
  let isDone = false;
  let timer = 0;
  const finish = () => {
    if (isDone) return;
    isDone = true;
    clearTimeout(timer);
    for (const [name, original] of Object.entries(timers)) window[name] = original;
    for (const name of Object.getOwnPropertyNames(globalThis))
      if (!before.has(name)) Reflect.deleteProperty(globalThis, name);
    resolve(JSON.stringify(results));
  };
  window.webglTestHarness = {
    reportResults: (_path, success, message, isSkipped) => {
      if (!isSkipped) results.push([success ? 1 : 0, String(message)]);
    },
    notifyFinished: finish,
  };
  document.body.innerHTML = ${JSON.stringify(markup)};
  for (const source of ${JSON.stringify(scripts)}) {
    try {
      (0, eval)(source);
    } catch (error) {
      fail(error);
    }
  }
  if (!isDone)
    timer = timers.setTimeout.call(window, () => {
      results.push([0, "timed out"]);
      finish();
    }, ${TIMEOUT});
})`;
}
