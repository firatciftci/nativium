import type { SNDocument } from "#renderer";

export type Sandbox = ReadonlySet<string> | null;

const CUSTOM_PROTOCOL_FLAGS = [
  "allow-popups",
  "allow-top-navigation",
  "allow-top-navigation-to-custom-protocols",
];

const sandboxes = new WeakMap<SNDocument, Sandbox>();

export function sandboxOf(owner: SNDocument): Sandbox {
  return sandboxes.get(owner) ?? null;
}

export function setSandbox(owner: SNDocument, sandbox: Sandbox): void {
  sandboxes.set(owner, sandbox);
}

export function hasFlag(sandbox: Sandbox, flag: string): boolean {
  return sandbox == null || sandbox.has(flag);
}

export function canRunScripts(owner: SNDocument): boolean {
  return hasFlag(sandboxOf(owner), "allow-scripts");
}

export function isOpaque(sandbox: Sandbox): boolean {
  return !hasFlag(sandbox, "allow-same-origin");
}

export function sandboxWithin(
  parent: Sandbox,
  attribute: string | null,
): Sandbox {
  if (attribute == null) return parent;
  const flags = new Set(
    attribute
      .toLowerCase()
      .split(/[\t\n\f\r ]+/u)
      .filter((flag) => flag !== ""),
  );
  if (flags.has("allow-top-navigation"))
    flags.add("allow-top-navigation-by-user-activation");
  if (parent == null) return flags;
  const kept = new Set<string>();
  for (const flag of flags) if (parent.has(flag)) kept.add(flag);
  return kept;
}

export function openedSandbox(sandbox: Sandbox): Sandbox {
  return hasFlag(sandbox, "allow-popups-to-escape-sandbox") ? null : sandbox;
}

export function canNavigateTop(sandbox: Sandbox, isUser: boolean): boolean {
  return (
    hasFlag(sandbox, "allow-top-navigation") ||
    (isUser && hasFlag(sandbox, "allow-top-navigation-by-user-activation"))
  );
}

export function canNavigatePopup(sandbox: Sandbox, isOpener: boolean): boolean {
  return (
    openedSandbox(sandbox) == null ||
    (isOpener && hasFlag(sandbox, "allow-popups"))
  );
}

export function canLeaveApp(
  sandbox: Sandbox,
  url: URL,
  appOrigin: string,
  isUser: boolean,
): boolean {
  if (sandbox == null) return true;
  if (url.protocol === "http:" || url.protocol === "https:")
    return (
      openedSandbox(sandbox) == null ||
      (isUser && sandbox.has("allow-popups") && url.origin !== appOrigin)
    );
  if (isUser && sandbox.has("allow-top-navigation-by-user-activation"))
    return true;
  return CUSTOM_PROTOCOL_FLAGS.some((flag) => sandbox.has(flag));
}
