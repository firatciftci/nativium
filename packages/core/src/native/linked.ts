export const FAMILY_REPORTER = Symbol.for("nativium.family");
export const LINKED_FAMILIES = Symbol.for("nativium.families");

const reported = new Set<string>();

function linked(): ReadonlySet<string> | null {
  const families: unknown = Reflect.get(globalThis, LINKED_FAMILIES);
  return Array.isArray(families) ? new Set(families as Array<string>) : null;
}

export function hasFamily(name: string): boolean {
  return linked()?.has(name) ?? true;
}

export function reportFamily(name: string): void {
  if (linked() != null || reported.has(name)) return;
  reported.add(name);
  const report = Reflect.get(globalThis, FAMILY_REPORTER) as
    | ((family: string) => void)
    | undefined;
  report?.(name);
}

export function useFamily(name: string): void {
  const families = linked();
  if (families == null) {
    reportFamily(name);
    return;
  }
  if (!families.has(name))
    throw new DOMException(
      `this build doesn't link ${name}, because the build found no use of it; add "${name}" to capabilities.include in nativium()`,
      "NotSupportedError",
    );
}
