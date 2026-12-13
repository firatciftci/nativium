export function holdWatchdog(timeout: number): void {
  (
    globalThis as { holdTestWatchdog?: (timeout: number) => void }
  ).holdTestWatchdog?.(timeout);
}
