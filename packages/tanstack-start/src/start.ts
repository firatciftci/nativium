import { serverData } from "@nativium/core/integration";
import { StartClient } from "@tanstack/react-start/client";
import { createElement } from "react";
import { createRoot } from "react-dom/client";

type Router = { invalidate: () => Promise<void> };

export function startTanStack(): void {
  Reflect.set(globalThis, "$_TSR", {
    router: { matches: [] },
    buffer: [],
    initialized: false,
    h() {},
  });
  serverData({
    refresh: async () => {
      const router = Reflect.get(globalThis, "__TSR_ROUTER__") as
        | Router
        | undefined;
      await router?.invalidate();
    },
  });
  createRoot(document).render(createElement(StartClient));
}
