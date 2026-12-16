function quiet(): void {}

export function hermesGlobals(
  report: (error: unknown) => void,
  isStopped: () => boolean = () => false,
  timers = new Set<ReturnType<typeof setTimeout>>(),
): Record<string, unknown> {
  const kept = (
    timer: ReturnType<typeof setTimeout>,
  ): ReturnType<typeof setTimeout> => {
    if (isStopped()) clearTimeout(timer);
    else timers.add(timer);
    return timer;
  };
  const guarded =
    (callback: (...args: Array<unknown>) => void, args: Array<unknown>) =>
    (): void => {
      try {
        callback(...args);
      } catch (error) {
        report(error);
      }
    };
  const task =
    (callback: (...args: Array<unknown>) => void, args: Array<unknown>) =>
    (): void => {
      if (!isStopped()) guarded(callback, args)();
    };
  return {
    console: {
      log: quiet,
      info: quiet,
      warn: quiet,
      error: quiet,
      debug: quiet,
    },
    setTimeout: (
      callback: (...args: Array<unknown>) => void,
      delay?: number,
      ...args: Array<unknown>
    ) => {
      const timer = kept(
        setTimeout(() => {
          timers.delete(timer);
          task(callback, args)();
        }, delay),
      );
      return timer;
    },
    clearTimeout,
    setInterval: (
      callback: (...args: Array<unknown>) => void,
      delay?: number,
      ...args: Array<unknown>
    ) => kept(setInterval(task(callback, args), delay)),
    clearInterval,
    queueMicrotask: (callback: () => void) => {
      queueMicrotask(guarded(callback, []));
    },
    atob,
    btoa,
    TextEncoder,
    TextDecoder,
    performance: { now: () => performance.now() },
  };
}
