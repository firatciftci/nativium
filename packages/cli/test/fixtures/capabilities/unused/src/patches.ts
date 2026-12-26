type Patch = (global: typeof globalThis) => void;

export function loadPatch(name: string, patch: Patch): void {
  document.title = name;
  patch(globalThis);
}
