type Start = (update: () => void) => (() => void) | undefined;
type Observe = (start: Start) => () => void;

const flushes = new Set<() => void>();
const observers: Array<Observe> = [];
const modules = new Map<string, () => Promise<unknown>>();

export function onSettle(flush: () => void): void {
  flushes.add(flush);
}

export function onObserve(observe: Observe): void {
  observers.push(observe);
}

export function registerModules(
  loaders: Record<string, () => Promise<unknown>>,
): void {
  for (const [specifier, load] of Object.entries(loaders))
    modules.set(specifier, load);
}

export function bundledModule(
  specifier: string,
): (() => Promise<unknown>) | undefined {
  return modules.get(specifier);
}

export function flushFrameworks(): void {
  for (const flush of flushes) flush();
}

export function observed(start: Start): () => void {
  const reads: Array<() => void> = [];
  return () => {
    for (const [index, observe] of observers.entries())
      (reads[index] ??= observe(start))();
  };
}
