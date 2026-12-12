import type { SNElement } from "#renderer";
import type { ModuleRecord } from "#web/modules";
import {
  during,
  isMainDocumentNode,
  onFlush,
  scriptContext,
  scriptHooks,
  SNDocument,
  SNText,
  watchElements,
} from "#renderer";
import { runClassicScript } from "#web/classic-script";
import { dispatch, Event, report, trust } from "#web/events";
import {
  evaluateModule,
  FetchFailure,
  fetchModule,
  inlineModule,
  linkModule,
  registerImportMap,
} from "#web/modules";
import { addSpeculationRules } from "./speculation.ts";

const JAVASCRIPT = new Set([
  "application/ecmascript",
  "application/javascript",
  "application/x-ecmascript",
  "application/x-javascript",
  "text/ecmascript",
  "text/javascript",
  "text/javascript1.0",
  "text/javascript1.1",
  "text/javascript1.2",
  "text/javascript1.3",
  "text/javascript1.4",
  "text/javascript1.5",
  "text/jscript",
  "text/livescript",
  "text/x-ecmascript",
  "text/x-javascript",
]);

const SCRIPT_KINDS = new Set(["module", "importmap", "speculationrules"]);

const pending = watchElements("script");
const claimed = new Set<SNElement>();
const state: { current: SNElement | null; isInstalled: boolean } = {
  current: null,
  isInstalled: false,
};

function fire(element: SNElement, type: string): void {
  const event = new Event(type);
  trust(event);
  dispatch(element, event);
}

function evaluate(element: SNElement, source: string, url: string): void {
  const previous = state.current;
  state.current = element.getRootNode() instanceof SNDocument ? element : null;
  try {
    const context = scriptContext();
    during("", () => {
      runClassicScript(source, url, context);
    });
  } catch (error) {
    report(error);
  } finally {
    state.current = previous;
  }
}

async function fetchAndRun(element: SNElement, url: string): Promise<void> {
  let source: string;
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url} answered ${response.status}`);
    source = await response.text();
  } catch {
    fire(element, "error");
    return;
  }
  evaluate(element, source, url);
  fire(element, "load");
}

async function moduleGraph(
  src: string | null,
  source: string,
  context: string,
): Promise<ModuleRecord> {
  if (src != null) return fetchModule(src);
  const url = document.URL;
  await Promise.resolve();
  return inlineModule(source, url, context);
}

async function reportRejection(evaluation: Promise<void>): Promise<void> {
  try {
    await evaluation;
  } catch (error) {
    report(error);
  }
}

async function runModule(
  element: SNElement,
  src: string | null,
  source: string,
  context: string,
): Promise<void> {
  let record: ModuleRecord;
  try {
    record = await moduleGraph(src, source, context);
    await linkModule(record);
  } catch (error) {
    if (error instanceof FetchFailure) fire(element, "error");
    else report(error);
    return;
  }
  try {
    const evaluation = evaluateModule(record);
    if (evaluation != null) void reportRejection(evaluation);
  } catch (error) {
    report(error);
  }
  if (src != null) fire(element, "load");
}

function sourceText(element: SNElement): string {
  let text = "";
  for (const child of element.childNodes)
    if (child instanceof SNText) text += child.data;
  return text;
}

function essenceOf(type: string | null, language: string | null): string {
  if (type != null) return type.trim();
  return language == null || language === "" ? "" : `text/${language}`;
}

function kind(
  element: SNElement,
): "classic" | "module" | "importmap" | "speculationrules" | null {
  const type = element.getAttribute("type");
  const essence = essenceOf(type, element.getAttribute("language"));
  if (essence === "") return "classic";
  const lowered = essence.toLowerCase();
  if (JAVASCRIPT.has(lowered)) return "classic";
  if (type == null) return null;
  return SCRIPT_KINDS.has(lowered)
    ? (lowered as "module" | "importmap" | "speculationrules")
    : null;
}

function prepareData(
  element: SNElement,
  type: "importmap" | "speculationrules",
  src: string | null,
  source: string,
): void {
  if (src != null) {
    fire(element, "error");
    return;
  }
  if (type === "speculationrules") {
    addSpeculationRules(element, source);
    return;
  }
  try {
    registerImportMap(source, document.baseURI);
  } catch (error) {
    report(error);
  }
}

function prepare(element: SNElement): void {
  const src = element.getAttribute("src");
  const source = sourceText(element);
  if (src == null && source === "") return;
  const type = kind(element);
  if (type == null) return;
  pending.delete(element);
  if (!isMainDocumentNode(element)) return;
  if (type === "importmap" || type === "speculationrules") {
    prepareData(element, type, src, source);
    return;
  }
  if (type === "module") {
    void runModule(
      element,
      src == null ? null : element.src,
      source,
      scriptContext(),
    );
    return;
  }
  if (element.hasAttribute("nomodule")) return;
  if (src != null) {
    void fetchAndRun(element, element.src);
    return;
  }
  evaluate(element, source, document.URL);
}

function connectedScripts(): Array<SNElement> {
  const found: Array<SNElement> = [];
  for (const element of pending)
    if (element.isConnected && !claimed.has(element)) found.push(element);
  return found.toSorted((a, b) =>
    a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_PRECEDING ? 1 : -1,
  );
}

function runInserted(): void {
  if (pending.size === 0) return;
  const batch = connectedScripts();
  for (const element of batch) claimed.add(element);
  try {
    for (const element of batch)
      if (pending.has(element) && element.isConnected) prepare(element);
  } finally {
    for (const element of batch) claimed.delete(element);
  }
}

export function installScripts(): void {
  if (state.isInstalled) return;
  state.isInstalled = true;
  Object.defineProperties(SNDocument.prototype, {
    currentScript: {
      configurable: true,
      enumerable: true,
      get: () => state.current,
    },
  });
  scriptHooks.inserted = runInserted;
  scriptHooks.cloned = (from, to) => {
    if (!pending.has(from)) pending.delete(to);
  };
  onFlush(runInserted);
}
