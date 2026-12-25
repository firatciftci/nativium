declare global {
  function loadFrame(
    frame: HTMLIFrameElement,
    act: () => void,
    limit?: number,
  ): Promise<void>;
  function until(isDone: () => boolean, limit?: number): Promise<void>;
}

export function installLoadFrame(): void {
  Object.assign(globalThis, {
    loadFrame: async (
      frame: HTMLIFrameElement,
      act: () => void,
      limit = 5000,
    ): Promise<void> => {
      await new Promise((resolve) => {
        frame.addEventListener("load", resolve, { once: true });
        setTimeout(resolve, limit);
        act();
      });
      await new Promise((resolve) => {
        setTimeout(resolve, 20);
      });
    },
    until: async (isDone: () => boolean, limit = 5000): Promise<void> => {
      const start = Date.now();
      while (!isDone() && Date.now() - start < limit)
        await new Promise((resolve) => {
          setTimeout(resolve, 10);
        });
      await new Promise((resolve) => {
        setTimeout(resolve, 20);
      });
    },
  });
}
