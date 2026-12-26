import { connection } from "#connection";
import {
  afterConnect,
  document,
  headOf,
  html,
  readAttribute,
  slots,
  SNElement,
} from "#renderer";
import { nonceOf } from "./csp.ts";
import { provideSheet } from "./stylesheet.ts";

const styles = new Map<string, SNElement>();
const waiting = new Map<string, string>();
const inserted: { last: SNElement | null } = { last: null };
const built = new Map<string, { url: string; source: string }>();

afterConnect(() => {
  inserted.last = null;
  const restored = new Map([
    ...[...styles].map(([id, style]) => [id, style.textContent ?? ""] as const),
    ...waiting,
  ]);
  styles.clear();
  waiting.clear();
  for (const [id, content] of restored) addStyle(id, content);
  for (const href of built.keys()) addLink(href);
});

function styleParent(): SNElement {
  return headOf(document) ?? html;
}

function cspNonce(): string {
  for (const element of styleParent().children)
    if (
      element instanceof SNElement &&
      slots(element).tag === "meta" &&
      readAttribute(element, "property") === "csp-nonce"
    )
      return nonceOf(element);
  return "";
}

function addStyle(id: string, content: string): void {
  const style = document.createElement("style");
  style.setAttribute("type", "text/css");
  style.setAttribute("data-vite-dev-id", id);
  style.textContent = content;
  const nonce = cspNonce();
  if (nonce !== "") style.setAttribute("nonce", nonce);
  if (inserted.last?.parentNode == null) {
    styleParent().append(style);
    setTimeout(() => {
      inserted.last = null;
    }, 0);
  } else inserted.last.after(style);
  inserted.last = style;
  styles.set(id, style);
}

function addLink(href: string): void {
  const link = document.createElement("link");
  link.setAttribute("rel", "stylesheet");
  link.setAttribute("crossorigin", "");
  link.setAttribute("href", href);
  styleParent().append(link);
}

export function updateStyle(id: string, content: string): void {
  const found = styles.get(id);
  if (found != null) {
    if (found.textContent !== content) found.textContent = content;
  } else if (connection.host == null) waiting.set(id, content);
  else addStyle(id, content);
}

export function removeStyle(id: string): void {
  waiting.delete(id);
  styles.get(id)?.remove();
  styles.delete(id);
}

export function addBuiltStyle(content: string, href: string): void {
  const found = built.get(href);
  if (found != null) {
    found.source = `${found.source}\n${content}`;
    provideSheet(found.url, found.source);
    return;
  }
  const url = new URL(href, document.baseURI).href;
  built.set(href, { url, source: content });
  provideSheet(url, content);
  if (connection.host != null) addLink(href);
}

export function importedStyles(): ReadonlyMap<string, string> {
  const all = new Map(waiting);
  for (const [id, style] of styles) all.set(id, style.textContent ?? "");
  return all;
}
