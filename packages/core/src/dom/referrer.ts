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

function policyOf(content: string | null): string {
  const value = (content ?? "").trim().toLowerCase();
  if (POLICIES.has(value)) return value;
  return LEGACY.get(value) ?? "";
}

export function installReferrerPolicy(): void {
  clientPolicy.read = () => {
    let policy = "";
    for (const meta of document.querySelectorAll("meta")) {
      if (meta.getAttribute("name")?.toLowerCase() !== "referrer") continue;
      policy = policyOf(meta.getAttribute("content")) || policy;
    }
    return policy;
  };
}
