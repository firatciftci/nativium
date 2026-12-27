import type { DefaultTreeAdapterMap } from "parse5";
import { parse } from "parse5";
import type { EnginePage } from "#web/load";
import {
  buildInto,
  document,
  inserting,
  replaceAll,
  SNElement,
  writeAttribute,
} from "#renderer";
import { answers, engine, loadServerPage } from "#web/load";
import type { Replacement } from "./script.ts";
import { servePolicies } from "./csp.ts";
import { isServerEntry, settleServerEntry } from "./navigation.ts";
import { setSandbox } from "./sandbox.ts";
import { holdScripts, replaceScript } from "./script.ts";
import { holdTo } from "./server-policies.ts";

type Parsed = DefaultTreeAdapterMap["element"];

function childOf(parent: Parsed | undefined, name: string): Parsed | undefined {
  return parent?.childNodes.find(
    (node): node is Parsed => node.nodeName === name,
  );
}

function empty(element: SNElement): void {
  for (const name of element.getAttributeNames())
    writeAttribute(element, name, null);
}

function writeAttributes(to: SNElement, from: Parsed | undefined): void {
  if (from == null) return;
  for (const { name, value } of from.attrs) writeAttribute(to, name, value);
}

function writePage(markup: string): void {
  const { documentElement, head, body } = document;
  const root = parse(markup).childNodes.find(
    (node): node is Parsed => node.nodeName === "html",
  );
  empty(documentElement);
  writeAttributes(documentElement, root);
  const sections = [head, body].filter((element) => element != null);
  for (const element of sections) {
    empty(element);
    replaceAll(element, []);
  }
  for (const element of sections) {
    const parsed = childOf(root, element.localName);
    writeAttributes(element, parsed);
    buildInto(element, parsed?.childNodes ?? [], {
      isDeclarative: true,
      isScriptable: true,
    });
  }
}

export function showPage(
  {
    markup,
    policies,
    sandbox,
  }: Pick<EnginePage, "markup" | "policies" | "sandbox">,
  replacementFor: (script: SNElement) => Replacement | null,
): void {
  setSandbox(document, sandbox);
  servePolicies(policies, { isNewPage: true });
  inserting(() => {
    holdScripts(() => {
      writePage(markup);
      for (const script of document.querySelectorAll("script")) {
        if (!(script instanceof SNElement)) continue;
        const replacement = replacementFor(script);
        if (replacement != null) replaceScript(script, replacement);
      }
    });
  });
}

export async function didShowServerPage(
  mark: string,
  { canReadForms = false }: { canReadForms?: boolean } = {},
): Promise<boolean> {
  engine.mark = mark;
  answers.isFormRead = canReadForms;
  if (!isServerEntry()) return false;
  const { page, isShown } = await loadServerPage(new URL(location.href));
  if (page.kind === "outside") location.assign(page.url);
  if (page.kind !== "engine") {
    settleServerEntry(new URL(location.href), false);
    return false;
  }
  settleServerEntry(page.url, isShown);
  if (!isShown) {
    holdTo(page.policies);
    return false;
  }
  engine.isServerPage = true;
  engine.pageAt = () => null;
  showPage(page, () => null);
  return true;
}
