import { StartClient } from "@tanstack/react-start/client";
import { createElement } from "react";
import { createRoot } from "react-dom/client";

export function startTanStack(): void {
  Reflect.set(globalThis, "$_TSR", {
    router: { matches: [] },
    buffer: [],
    initialized: false,
    h() {},
  });
  createRoot(document).render(createElement(StartClient));
}
