---
title: Svelte
---

A Svelte app already runs on iOS and Android as it is, with its stores, transitions, animations, attachments, and scoped styles. The `@nativium/svelte` package adds native views as components and hot reloading on the device. Start with the template:

```sh
pnpm create nativium my-app
```

If you already have an app, add `@nativium/svelte` to your dependencies. Then put `nativium` after Svelte's own plugin; it finds the integration in your `package.json`:

```ts
/// file: vite.config.ts
import { nativium } from "@nativium/vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [svelte(), nativium()] });
```

```ts
/// file: src/main.ts
import { mount } from "svelte";
import "./app.css";
import App from "./App.svelte";

mount(App, { target: document.body });
```

## Native modules

When you write a [native module](native-modules), import `defineModule` from `@nativium/svelte/native`. Its [observed values](native-specs#observed-values) are then reactive, and `$effect` takes the cleanup that `on` returns:

```svelte
<script lang="ts">
  import Device from "./device.native.ts";

  let count = $state(0);

  $effect(() => Device.on("tick", (detail) => (count = detail.count)));
</script>

<p>Battery: {Device.level}</p>
<p>Ticks: {count}</p>
```

## Native views

`defineView` from `@nativium/svelte/native` gives you a component for a [native view](native-views). On the web, you pass it a Svelte component:

```ts
/// file: src/slider.native.ts
import { defineView } from "@nativium/svelte/native";

export const { Component: Slider } = defineView<SliderSpec>("Slider", {
  web: () => import("./WebSlider.svelte"),
});
```

```svelte
<script lang="ts">
  import { Slider } from "./slider.native.ts";

  let volume = $state(40);
  let slider: ReturnType<typeof Slider>;
</script>

<Slider
  bind:this={slider}
  bind:value={volume}
  min={0}
  max={100}
  label="Volume"
  class="volume"
/>
<button onclick={() => slider.reset()}>Reset</button>
```

A `Bindable` prop works with `bind:`, events arrive at props such as `onchange`, and the methods of the view are exports of the component. The component renders a `<div>`, which gets the `class`, the `style`, and any other attribute.

To put the view on an element of your own, use the attachment that `defineView` also returns, `attach`. The [reference](nativium-svelte#viewattachment) has the details.

## Tests

`render` from `@nativium/svelte/headless` mounts a component in a [headless test](headless-tests).
