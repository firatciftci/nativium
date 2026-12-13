---
title: "@nativium/svelte"
---

The Svelte integration for Nativium.

## @nativium/svelte/vite

`nativium` loads this entry itself when `@nativium/svelte` is in your `package.json`, so you don't import it. It pairs with `svelte` from `@sveltejs/vite-plugin-svelte` and compiles your components for the native app with the same options. When [`@nativium/ui`](nativium-ui) is installed, it also swaps Bits UI and Vaul for their native components in the native build.

## @nativium/svelte/native

`@nativium/svelte/native` also exports everything in [`@nativium/core/native`](nativium-core-native), apart from the `defineView` that this one replaces.

<!-- generated: svelte-native -->

```ts
import { defineView } from "@nativium/svelte/native";
```

<!-- end generated -->

### defineView

Defines a native view from its spec, the interface you pass as `Spec`. Call it in a `.native.ts` file (the Vite plugin compiles it into a component and an attachment for the view). In the web build, both mount the `web` component instead.

<!-- generated: svelte-native-defineView -->

```ts
export function defineView<Spec extends ViewSpec>(
  name: string,
  options: SvelteViewOptions<Spec>,
): SvelteView<Spec>;
```

<!-- end generated -->

### SvelteView

`defineView` returns `Component`, which renders the view in a `<div>`. `attach` is the attachment that shows the view in an element you write yourself.

<!-- generated: svelte-native-SvelteView -->

```ts
export type SvelteView<Spec extends ViewSpec> = {
  attach: ViewAttachment<Spec>;
  Component: ViewComponent<Spec>;
};
```

<!-- end generated -->

### SvelteViewOptions

What you pass to `defineView` (`web` loads the component that stands in for the view on the web).

<!-- generated: svelte-native-SvelteViewOptions -->

```ts
export type SvelteViewOptions<Spec extends ViewSpec> = {
  web: () => Promise<{
    default: Component<ViewProps<Spec>, ViewMethods<Spec>>;
  }>;
};
```

<!-- end generated -->

### ViewAttachment

The attachment that `defineView` returns as `attach`. Its `ref()` creates a ref for calling the view's methods, and `supported` tells you whether the running app links the view.

<!-- generated: svelte-native-ViewAttachment -->

```ts
export type ViewAttachment<Spec extends ViewSpec> = ((
  props: () => ViewProps<Spec>,
  ref?: ViewMethods<Spec>,
) => Attachment<HTMLElement>) & {
  ref: () => ViewMethods<Spec>;
  readonly supported: boolean;
};
```

<!-- end generated -->

### ViewComponent

The component of a native view. It accepts the view's props and event handlers along with the attributes of a `<div>`, exports the view's methods, and lets you use `bind:` with each [`Bindable`](nativium-core-native#bindable) prop.

<!-- generated: svelte-native-ViewComponent -->

```ts
export type ViewComponent<Spec extends ViewSpec> = Component<
  ViewProps<Spec> & Omit<HTMLAttributes<HTMLDivElement>, keyof ViewProps<Spec>>,
  ViewMethods<Spec>,
  {
    [Key in keyof Spec["props"]]-?: NonNullable<
      Spec["props"][Key]
    > extends Bindable<unknown, string>
      ? Key & string
      : never;
  }[keyof Spec["props"]]
>;
```

<!-- end generated -->

## @nativium/svelte/headless

`@nativium/svelte/headless` also exports everything in [`@nativium/core/headless`](nativium-core-headless).

<!-- generated: svelte-headless -->

```ts
import { render } from "@nativium/svelte/headless";
```

<!-- end generated -->

### render

Mounts a component on the headless host and returns the harness that drives it. [Headless tests](headless-tests) covers the options and the harness.

<!-- generated: svelte-headless-render -->

```ts
export function render(
  component: Component,
  options?: HeadlessOptions,
): Headless;
```

<!-- end generated -->
