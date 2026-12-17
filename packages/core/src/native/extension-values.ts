export type ExtensionValue = string | number | boolean;

export function checkValue(value: unknown): ExtensionValue {
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  throw new TypeError(
    "extensionStorage stores strings, finite numbers, and booleans",
  );
}

export function readValue(value: unknown): ExtensionValue | undefined {
  return typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
    ? value
    : undefined;
}
