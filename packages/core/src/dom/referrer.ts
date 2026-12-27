import { watchElements } from "#renderer";
import { clientPolicy } from "#web/fetch";

const POLICIES = new Set([
  "no-referrer",
  "no-referrer-when-downgrade",
  "same-origin",
  "origin",
  "strict-origin",
  "origin-when-cross-origin",
  "strict-origin-when-cross-origin",
  "unsafe-url",
]);
const LEGACY = new Map([
  ["never", "no-referrer"],
  ["always", "unsafe-url"],
  ["default", "strict-origin-when-cross-origin"],
  ["origin-when-crossorigin", "origin-when-cross-origin"],
]);

const metas = watchElements("meta");

function isReferrer(meta: Pick<Element, "getAttribute">): boolean {
  return meta.getAttribute("name")?.toLowerCase() === "referrer";
}

function policyOf(content: string | null): string {
  const value = (content ?? "").trim().toLowerCase();
  if (POLICIES.has(value)) return value;
  return LEGACY.get(value) ?? "";
}

export function installReferrerPolicy(): void {
  clientPolicy.read = () => {
    if ([...metas].every((meta) => !isReferrer(meta))) return "";
    let policy = "";
    for (const meta of document.querySelectorAll("meta"))
      if (isReferrer(meta))
        policy = policyOf(meta.getAttribute("content")) || policy;
    return policy;
  };
}
