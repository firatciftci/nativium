import type { Result, Route, Typing } from "./probe.ts";
import { newProbe } from "./probe.ts";
import "./app.css";

const modules = import.meta.glob<{ default: Route }>("./routes/*.ts");
const routes = new Map(
  Object.entries(modules).map(([file, load]) => [
    file.replaceAll(/^\.\/routes\/|\.ts$/g, ""),
    load,
  ]),
);
const names = [...routes.keys()].toSorted((a, b) => a.localeCompare(b));
const results = new Map<string, Result>();
const typings = new Map<string, Typing>();
const LIMIT = 60_000;

const list = document.createElement("ol");
list.className = "routes";
const stage = document.createElement("main");
const run = document.createElement("button");
run.textContent = "Run all";
run.className = "run";
const header = document.createElement("header");
const title = document.createElement("h1");
title.textContent = "Corpus";
header.append(title, run);
document.body.append(header, list, stage);

function render(): void {
  list.replaceChildren(
    ...names.map((name) => {
      const item = document.createElement("li");
      const link = document.createElement("a");
      link.href = `#${name}`;
      link.textContent = name;
      const result = results.get(name);
      item.className = result == null ? "" : result.ok ? "passed" : "failed";
      item.dataset.name = name;
      item.append(link);
      if (result != null && !result.ok) {
        const detail = document.createElement("pre");
        detail.textContent = result.failures.join("\n");
        item.append(detail);
      }
      return item;
    }),
  );
}

async function check(name: string): Promise<Result> {
  const load = routes.get(name);
  const failures: Array<string> = [];
  const observed: Record<string, unknown> = {};
  const started = performance.now();
  const root = document.createElement("section");
  root.className = "route";
  root.dataset.route = name;
  stage.replaceChildren(root);
  try {
    if (load == null) throw new Error(`no route named ${name}`);
    const { default: route } = await load();
    const typing = await limited(route(root, newProbe(failures, observed)));
    if (typing != null) typings.set(name, typing);
  } catch (error) {
    failures.push(
      `threw ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`,
    );
  }
  const typing = typings.get(name);
  const result: Result = {
    name,
    ok: failures.length === 0,
    failures,
    observed,
    ms: Math.round(performance.now() - started),
    ...(typing != null && {
      typing: { selector: typing.selector, text: typing.text },
    }),
  };
  results.set(name, result);
  render();
  return result;
}

async function limited<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`still running after ${LIMIT / 1000} s`));
    }, LIMIT);
  });
  try {
    return await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
  }
}

async function finish(name: string): Promise<Result | null> {
  const result = results.get(name);
  const typing = typings.get(name);
  if (result == null || typing == null) return result ?? null;
  typings.delete(name);
  results.delete(name);
  try {
    await limited(typing.verify(newProbe(result.failures, result.observed)));
  } catch (error) {
    result.failures.push(
      `threw after typing ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`,
    );
  }
  const done: Result = {
    name,
    ok: result.failures.length === 0,
    failures: result.failures,
    observed: result.observed,
    ms: result.ms,
  };
  results.set(name, done);
  render();
  return done;
}

async function checkAll(): Promise<Array<Result>> {
  const all: Array<Result> = [];
  for (const name of names) all.push(await check(name));
  return all;
}

function start(name: string): void {
  results.delete(name);
  void check(name);
}

run.addEventListener("click", () => {
  void checkAll();
});

addEventListener("hashchange", () => {
  const name = location.hash.slice(1);
  if (routes.has(name)) start(name);
});

Object.assign(globalThis, {
  corpus: {
    names,
    result: (name: string) => results.get(name) ?? null,
    check,
    checkAll,
    start,
    finish,
    startFinish: (name: string) => void finish(name),
  },
});
render();
const first = location.hash.slice(1);
if (routes.has(first)) start(first);
