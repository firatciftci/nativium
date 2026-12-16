import type { Headless, HeadlessOptions } from "@nativium/core/headless";
import { launch } from "@nativium/core/headless";

export function renderEmpty(options?: HeadlessOptions): Headless {
  return launch((target) => {
    target.innerHTML = '<main aria-label="media"></main>';
    return async () => target.replaceChildren();
  }, options);
}
