declare global {
  function loadFrame(
    frame: HTMLIFrameElement,
    act: () => void,
    limit?: number,
  ): Promise<void>;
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
  });
}
