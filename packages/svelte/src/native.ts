import type { ViewSpec } from "@nativium/core/native";
import type { SvelteView, SvelteViewOptions } from "./view.svelte.ts";

export function defineView<Spec extends ViewSpec>(
  name: string,
  _options: SvelteViewOptions<Spec>,
): SvelteView<Spec> {
  throw new Error(
    `defineView("${name}") must be called in a *.native.ts file, which the Nativium Vite plugin compiles`,
  );
}

export type {
  SvelteView,
  SvelteViewOptions,
  ViewAttachment,
  ViewComponent,
} from "./view.svelte.ts";
export * from "@nativium/core/native";
