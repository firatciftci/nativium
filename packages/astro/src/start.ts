import { serverData } from "@nativium/core/integration";
import { loadAppPage } from "@nativium/core/internal/navigation";
import { load, register } from "./islands.ts";

function attributes(from: Element, to: Element): void {
  for (const { name } of to.attributes) to.removeAttribute(name);
  for (const { name, value } of from.attributes) to.setAttribute(name, value);
}

function adopt(from: Element, to: Element): void {
  attributes(from, to);
  to.replaceChildren(
    ...[...from.childNodes].map((node) => document.adoptNode(node)),
  );
}

function run(script: HTMLScriptElement, inline: ReadonlySet<string>): void {
  if (script.type === "module" && script.src !== "") {
    void load(script.src);
    return;
  }
  if (inline.has(script.text.trim())) return;
  const fresh = document.createElement("script");
  for (const { name, value } of script.attributes)
    fresh.setAttribute(name, value);
  fresh.text = script.text;
  script.replaceWith(fresh);
}

async function show(inline: ReadonlySet<string>): Promise<void> {
  const page = await loadAppPage(new URL(location.href), fetch);
  if (page.kind === "outside") location.assign(page.url);
  if (page.kind !== "engine") return;
  if (page.url.href !== location.href)
    history.replaceState(history.state, "", page.url);
  const next = new DOMParser().parseFromString(page.markup, "text/html");
  attributes(next.documentElement, document.documentElement);
  adopt(next.head, document.head);
  adopt(next.body, document.body);
  for (const script of document.querySelectorAll("script")) run(script, inline);
}

export function start(
  table: Record<string, () => Promise<unknown>>,
  directives: Record<string, unknown>,
  scripts: Array<string>,
  fallback: ((url: string) => Promise<unknown>) | null,
): void {
  register(table, fallback);
  Reflect.set(globalThis, "Astro", directives);
  const inline = new Set(scripts.map((script) => script.trim()));
  serverData({ refresh: async () => show(inline) });
  void show(inline);
}
