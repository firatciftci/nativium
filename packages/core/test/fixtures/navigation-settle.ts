export function installSettle(): void {
  const pending = new Set<Promise<void>>();
  const wait = async (time: number): Promise<void> =>
    new Promise((resolve) => {
      setTimeout(resolve, time);
    });
  const settled = async (
    outcome: Promise<unknown> | undefined,
  ): Promise<void> => {
    await Promise.allSettled([outcome]);
  };
  const { navigation } = globalThis;
  for (const name of ["back", "forward", "navigate", "reload", "traverseTo"]) {
    const method = Reflect.get(navigation, name) as (
      ...given: Array<unknown>
    ) => NavigationResult;
    Reflect.defineProperty(navigation, name, {
      configurable: true,
      value: (...given: Array<unknown>): NavigationResult => {
        const result = Reflect.apply(method, navigation, given);
        pending.add(settled(result.committed));
        pending.add(settled(result.finished));
        return result;
      },
    });
  }
  Object.assign(globalThis, {
    awaitEvent: (target: EventTarget, type: string): void => {
      pending.add(
        new Promise((resolve) => {
          target.addEventListener(
            type,
            () => {
              resolve();
            },
            { once: true },
          );
        }),
      );
    },
    settle: async (): Promise<void> => {
      await Promise.race([Promise.all(pending), wait(5000)]);
      pending.clear();
      for (let turn = 0; turn < 5; turn += 1) await wait(0);
    },
  });
}
