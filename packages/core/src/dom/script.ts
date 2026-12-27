import type { SNElement } from "#renderer";
import type { Importer } from "#web/load";
import type { ModuleRecord } from "#web/modules";
import {
  documentBaseURI,
  documentURL,
  during,
  isMainDocumentNode,
  isParserInserted,
  onFlush,
  ownerOf,
  readAttribute,
  scriptContext,
  scriptHooks,
  SNDocument,
  SNText,
  trustedScriptText,
  watchElements,
} from "#renderer";
import { runClassicScript } from "#web/classic-script";
import { isAllowedInline, isAllowedURL } from "#web/csp";
import {
  dispatch,
  Event,
  MutedError,
  muteScript,
  report,
  trust,
} from "#web/events";
import { loadSubresource } from "#web/load";
import { logError } from "#web/messaging";
import {
  evaluateModule,
  FetchFailure,
  fetchModule,
  inlineModule,
  linkModule,
  mainModules,
  modulesOf,
  nameImporter,
  registerImportMap,
} from "#web/modules";
import { trustedString } from "#web/trusted-types";
import { elementPolicies, hideNonce, nonceOf } from "./csp.ts";
import { delayLoad, documentRealms, inRealm } from "./realms.ts";
import { canRunScripts } from "./sandbox.ts";
import { addSpeculationRules } from "./speculation.ts";

export type Replacement = (nonce: string) => void;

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
const moduleChains = new WeakMap<SNDocument, Promise<void>>();
const classicChains = new WeakMap<SNDocument, Promise<void>>();
const claimed = new Set<SNElement>();
const replacements = new WeakMap<SNElement, Replacement>();
const state: {
  current: SNElement | null;
  isHeld: boolean;
  isInstalled: boolean;
} = { current: null, isHeld: false, isInstalled: false };

function fire(element: SNElement, type: string): void {
  const event = new Event(type);
  trust(event);
  dispatch(element, event);
}

function importerOf(element: SNElement): Importer {
  return {
    nonce: nonceOf(element),
    isParserInserted: isParserInserted(element),
  };
}

function evaluate(
  element: SNElement,
  source: string,
  url: string,
  realm: object | null,
  isOpaque = false,
): void {
  if (isOpaque) muteScript(url);
  const previous = state.current;
  state.current = element.getRootNode() instanceof SNDocument ? element : null;
  try {
    const context = scriptContext();
    const map = realm == null ? mainModules : modulesOf(realm);
    const isInline = readAttribute(element, "src") == null;
    const importer = importerOf(element);
    const name = nameImporter(source, url, isInline, importer, map);
    during("", () => {
      inRealm(realm, () => {
        runClassicScript(source, url, context, realm, name);
      });
    });
  } catch (error) {
    report(isOpaque ? new MutedError() : error);
  } finally {
    state.current = previous;
  }
}

async function fetchAndRun(
  element: SNElement,
  url: string,
  realm: object | null,
): Promise<void> {
  let loaded: Awaited<ReturnType<typeof loadSubresource>>;
  try {
    loaded = await loadSubresource({
      kind: "script",
      url,
      integrity: element.getAttribute("integrity") ?? "",
      isCors: element.hasAttribute("crossorigin"),
    });
  } catch {
    fire(element, "error");
    return;
  }
  evaluate(element, loaded.source, url, realm, loaded.isOpaque);
  fire(element, "load");
}

async function moduleGraph(
  src: string | null,
  source: string,
  context: string,
  realm: object | null,
  element: SNElement,
): Promise<ModuleRecord> {
  const map = realm == null ? mainModules : modulesOf(realm);
  const integrity = element.getAttribute("integrity");
  const importer = importerOf(element);
  if (src != null)
    return fetchModule(src, importer, undefined, map, {
      isChecked: true,
      ...(integrity != null && { integrity }),
    });
  await Promise.resolve();
  const url = documentBaseURI(ownerOf(element));
  return inlineModule(source, url, importer, context, map);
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
  realm: object | null = null,
  after: Promise<void> | null = null,
): Promise<void> {
  let record: ModuleRecord;
  try {
    record = await moduleGraph(src, source, context, realm, element);
    await linkModule(record);
  } catch (error) {
    if (error instanceof FetchFailure) fire(element, "error");
    else report(error);
    return;
  } finally {
    if (after != null) await after;
  }
  try {
    const evaluation = inRealm(realm, (): Promise<void> | null =>
      evaluateModule(record),
    );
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

function isAllowed(
  element: SNElement,
  type: "classic" | "module" | "importmap" | "speculationrules",
  src: string | null,
  source: string,
): boolean {
  const list = elementPolicies(element);
  hideNonce(element);
  const nonce = nonceOf(element);
  if (src == null)
    return isAllowedInline(list, "script-src-elem", source, {
      element,
      nonce,
      isSpeculationRules: type === "speculationrules",
      isParserInserted: isParserInserted(element),
    });
  if (
    type === "importmap" ||
    type === "speculationrules" ||
    isAllowedURL(list, "script-src-elem", element.src, {
      nonce,
      isParserInserted: isParserInserted(element),
    })
  )
    return true;
  setTimeout(() => {
    fire(element, "error");
  }, 0);
  return false;
}

function compliantText(element: SNElement, text: string): string | null {
  if (isParserInserted(element) || trustedScriptText(element) === text)
    return text;
  try {
    return trustedString(
      "TrustedScript",
      text,
      text,
      "HTMLScriptElement text",
      "",
    );
  } catch {
    return null;
  }
}

function prepare(element: SNElement): void {
  const src = element.getAttribute("src");
  const source = compliantText(element, sourceText(element));
  if (source == null || (src == null && source === "")) return;
  const type = kind(element);
  if (type == null) return;
  const owner = ownerOf(element);
  pending.delete(element);
  if (!canRunScripts(owner)) {
    logError(
      `Blocked script execution in '${documentURL(owner)}' because the document's frame is sandboxed and the 'allow-scripts' permission is not set.`,
    );
    return;
  }
  if (!isAllowed(element, type, src, source)) return;
  const replacement = replacements.get(element);
  if (replacement != null) {
    replacement(nonceOf(element));
    return;
  }
  if (!isMainDocumentNode(element)) {
    prepareInFrame(element, type, src, source);
    return;
  }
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
    void fetchAndRun(element, element.src, null);
    return;
  }
  evaluate(element, source, documentURL(ownerOf(element)), null);
}

async function nextTask(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function frameImportMap(
  element: SNElement,
  owner: SNDocument,
  realm: object,
  src: string | null,
  source: string,
): void {
  if (src != null) {
    fire(element, "error");
    return;
  }
  try {
    registerImportMap(source, documentBaseURI(owner), modulesOf(realm));
  } catch (error) {
    report(error);
  }
}

function frameModule(
  element: SNElement,
  owner: SNDocument,
  realm: object,
  src: string | null,
  source: string,
): void {
  const isAsync = element.hasAttribute("async");
  const run = runModule(
    element,
    src == null ? null : element.src,
    source,
    "",
    realm,
    isAsync ? null : (moduleChains.get(owner) ?? nextTask()),
  );
  if (!isAsync) moduleChains.set(owner, run);
  delayLoad(owner, run);
}

function frameClassic(
  element: SNElement,
  owner: SNDocument,
  realm: object,
  src: string | null,
  source: string,
): void {
  const isBlocking =
    isParserInserted(element) &&
    !element.hasAttribute("async") &&
    !element.hasAttribute("defer");
  const before = isBlocking ? classicChains.get(owner) : undefined;
  if (src == null && before == null) {
    evaluate(element, source, documentURL(owner), realm);
    return;
  }
  const run = (async () => {
    await before;
    if (src == null) evaluate(element, source, documentURL(owner), realm);
    else await fetchAndRun(element, element.src, realm);
  })();
  if (isBlocking) classicChains.set(owner, run);
  delayLoad(owner, run);
}

function prepareInFrame(
  element: SNElement,
  type: "classic" | "module" | "importmap" | "speculationrules",
  src: string | null,
  source: string,
): void {
  const owner = ownerOf(element);
  const realm = documentRealms.get(owner);
  if (realm == null || element.getRootNode() !== owner) return;
  if (type === "importmap") frameImportMap(element, owner, realm, src, source);
  else if (type === "module") frameModule(element, owner, realm, src, source);
  else if (type === "classic" && !element.hasAttribute("nomodule"))
    frameClassic(element, owner, realm, src, source);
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
  if (state.isHeld || pending.size === 0) return;
  const batch = connectedScripts();
  for (const element of batch) claimed.add(element);
  try {
    for (const element of batch)
      if (pending.has(element) && element.isConnected) prepare(element);
  } finally {
    for (const element of batch) claimed.delete(element);
  }
}

export function holdScripts(run: () => void): void {
  state.isHeld = true;
  try {
    run();
  } finally {
    state.isHeld = false;
  }
}

export function replaceScript(element: SNElement, run: Replacement): void {
  replacements.set(element, run);
}

export function installScripts(): void {
  if (state.isInstalled) return;
  state.isInstalled = true;
  Object.defineProperties(SNDocument.prototype, {
    currentScript: {
      configurable: true,
      enumerable: true,
      get(this: SNDocument) {
        return state.current?.ownerDocument === this ? state.current : null;
      },
    },
  });
  scriptHooks.inserted = runInserted;
  scriptHooks.cloned = (from, to) => {
    if (!pending.has(from)) pending.delete(to);
  };
  onFlush(runInserted);
}
