type Start = (update: () => void) => (() => void) | undefined;
type Observe = (start: Start) => () => void;

const flushes = new Set<() => void>();
const observers: Array<Observe> = [];

export function onSettle(flush: () => void): void {
  flushes.add(flush);
}

export function onObserve(observe: Observe): void {
  observers.push(observe);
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
