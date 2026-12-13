import type { Headless, HeadlessOptions } from "@nativium/core/headless";
import type { Component } from "svelte";
import { launch } from "@nativium/core/headless";
import { mount, unmount } from "svelte";

export function render(
  component: Component,
  options?: HeadlessOptions,
): Headless {
  return launch((target) => {
    const app = mount(component, { target });
    return async () => unmount(app);
  }, options);
}

export * from "@nativium/core/headless";
