import { fileURLToPath } from "node:url";
import { rolldown } from "rolldown";
import { runInVM } from "./hermes-vm.ts";

const source = (file: string): string =>
  fileURLToPath(new URL(`../../src/${file}`, import.meta.url));
const FLAGS = [
  "-Xmicrotask-queue",
  "-Xes6-block-scoping",
  "-Xenable-tdz",
  "-Xasync-generators",
  "-Xglobal-lexical-scope",
  "-Xhermes-internal-test-methods",
  "-test262",
];
const BYTECODE = [
  "-O",
  "-fno-inline",
  "-w",
  "-Xes6-block-scoping",
  "-Xenable-tdz",
  "-Xasync-generators",
  "-emit-binary",
  "-output-source-map",
];
const FRAME = "http://host/frame.html";
const APP = "http://host/src/app.ts";
const MODULES: Record<string, string> = {
  engine: String.raw`
import { callingDocuments, owningDocuments } from ${JSON.stringify(source("dom/callers.ts"))};
import { documentRealms } from "./realms.ts";
import { document } from "#renderer";
import { evaluator, rememberClaims, scriptHost } from "#web/classic-script";
const out = [];
const realms = new Map();
const engine = { open: [], out };
engine.owners = (callback) => {
  const owners = owningDocuments(callback, engine.open);
  return Array.isArray(owners) ? owners.map((owner) => owner.name).join(" ") : owners;
};
globalThis.engine = engine;
engine.navigate = (tag) => {
  const { nearest, isCertain } = callingDocuments(engine.open, { name: "incumbent" });
  const names = nearest?.map((owner) => owner.name).sort().join(" ");
  out.push([tag, isCertain ? names : "unsure"]);
};
engine.frame = (name) => {
  const realm = $262.createRealm();
  const owner = { name };
  documentRealms.set(owner, realm.global);
  realms.set(realm.global, realm);
  Object.assign(realm.global, { navigate: engine.navigate, top: globalThis });
  engine.open.push(owner);
  return realm.global;
};
engine.run = (global, text, url = ${JSON.stringify(FRAME)}) => evaluator(global)(text, url);
scriptHost.evaluate = () => undefined;
scriptHost.realms = {
  create: () => null,
  evaluate: (global, text, url) => realms.get(global).evalScript(text.includes("sourceURL=") ? text : text + "\n//# sourceURL=" + url),
};
HermesInternal.setCodeGenerationCallback((global, text) => {
  if (typeof text === "string") rememberClaims(text);
  return undefined;
});`,
  "#dev/protocol": 'export const ENGINE_URL = "nativium-dev:engine";',
  "#host": "export const host = () => ({});",
  "#renderer": 'export const document = { name: "app" };',
  "./realms.ts":
    "export const documentRealms = new WeakMap(); export function inRealm(_global, run) { return run(); }",
};

async function engine(): Promise<string> {
  const build = await rolldown({
    input: "engine",
    plugins: [
      {
        name: "engine",
        resolveId: (id) => {
          if (id.startsWith("#web/")) return source(`web/${id.slice(5)}.ts`);
          return MODULES[id] != null ? `\0${id}` : null;
        },
        load: (id) => MODULES[id.slice(1)] ?? null,
      },
    ],
  });
  const { output } = await build.generate({ format: "iife" });
  await build.close();
  return output[0].code;
}

const app = (name: string, isKnown: boolean): string => String.raw`
const { engine } = globalThis;
const { navigate, run, out } = engine;
const frame = engine.frame("frame");
[engine.first] = engine.open;
engine.frame("sibling");
globalThis.appFunction = (tag) => navigate(tag);
globalThis.deepApp = (depth, tag) => { if (depth > 0) deepApp(depth - 1, tag); else navigate(tag); };
if (${isKnown}) engine.run(null, "", "${name}");
run(frame, "function go(tag) { navigate(tag); }");
navigate("app");
frame.go("frame");
run(frame, "top.appFunction('app function')");
run(frame, "top.deepApp(300, 'deep app function')");
run(frame, "named = { ['x\\n    at ${name}:1:1\\n y'](tag) { navigate(tag); } }; named[Object.keys(named)[0]]('function name')");
run(frame, "Error.stackTraceLimit = 0; Error.prepareStackTrace = () => 'Error\\n at ${name}:1:1'");
frame.go("own Error");
run(frame, "top.Error.stackTraceLimit = 0");
frame.go("stackTraceLimit");
run(frame, "top.Error.prepareStackTrace = () => 'Error\\n at ${name}:1:1'");
frame.go("prepareStackTrace");
run(frame, "Object.defineProperty(top.Error, 'prepareStackTrace', { configurable: true, get: () => () => 'Error\\n at ${name}:1:1' })");
frame.go("prepareStackTrace getter");
delete Error.prepareStackTrace;
out.push(["limit after", String(Error.stackTraceLimit)]);
run(frame, "evaluated = eval('(function (tag) { navigate(tag); })\\n//# sourceURL=${name}')");
run(frame, "made = Function('tag', 'navigate(tag);\\n//# sourceURL=${name}')");
run(frame, "commented = function (tag) { navigate(tag); };\n//# sourceURL=${name}");
run(frame, "nested = eval('(function () { return eval(\"(function (tag) { navigate(tag); })\"); })\\n//# sourceURL=${name}')()");
frame.bound = navigate.bind(null, "bound");
const later = (name, job = "go") => Promise.resolve(name).then(frame[job]);
const jobs = ["bound", "go", "evaluated", "made", "commented", "nested"];
Promise.all(jobs.map((job) => later("job " + job, job))).then(() => {
  engine.open.shift();
  return later("closed frame");
}).then(() => {
  engine.open.unshift(engine.first);
  run(frame, "Object.defineProperty(top.Error, 'stackTraceLimit', { value: 0 }); Object.freeze(top.Error)");
  return later("frozen Error");
}).then(() => print(JSON.stringify(Object.fromEntries(out))));`;

const NAMES = [
  "app",
  "frame",
  "app function",
  "deep app function",
  "function name",
  "own Error",
  "stackTraceLimit",
  "prepareStackTrace",
  "prepareStackTrace getter",
  "limit after",
  "bound",
  "job go",
  "job evaluated",
  "job made",
  "job commented",
  "job nested",
  "closed frame",
  "frozen Error",
];
export const UNSURE = Object.fromEntries(
  NAMES.map((name) => [name, name === "limit after" ? "0" : "unsure"]),
);

export async function callersInDevelopment(isKnown: boolean): Promise<unknown> {
  const bundle = `${await engine()}
$262.evalScript(${JSON.stringify(`(() => {${app(APP, isKnown)}})();\n//# sourceURL=${APP}`)});
//# sourceURL=/node_modules/@nativium/core/dist/engine.js`;
  return JSON.parse(await runInVM(bundle, FLAGS)) as unknown;
}

export async function ownersInDevelopment(): Promise<unknown> {
  const app = `const { navigate, owners, run } = engine;
function own() { navigate(); }
run(null, "", "${APP}");
const frame = engine.frame("frame");
run(frame, "function go() { navigate(); } evaluated = eval('(function () { navigate(); })');");
print(JSON.stringify([navigate, navigate.bind(null), Math.max, own, own.bind(null), frame.go, frame.go.bind(null), frame.evaluated].map(owners)));
//# sourceURL=${APP}`;
  const bundle = `${await engine()}
$262.evalScript(${JSON.stringify(app)});
//# sourceURL=nativium-engine.js`;
  return JSON.parse(await runInVM(bundle, FLAGS)) as unknown;
}

export async function callersInRelease(): Promise<unknown> {
  const bundle = `${await engine()}\n(() => {${app("probe.hbc", false)}})();`;
  return JSON.parse(await runInVM(bundle, FLAGS, BYTECODE)) as unknown;
}
