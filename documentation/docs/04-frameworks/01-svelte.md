---
title: Svelte
---

Your Svelte app runs on iOS and Android without changes, including its stores, transitions, animations, attachments, and scoped styles. The `@nativium/svelte` package adds native views as components and hot reloading on the device.

To create a new app, start with the template:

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

When you write a [native module](native-modules), import `defineModule` from `@nativium/svelte/native` to make the module's [observed values](native-specs#observed-values) reactive. In `$effect`, you can return the cleanup function that `on` returns:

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
  ios: { swiftui: "SliderContent" },
  android: { compose: "SliderContent" },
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

A `Bindable` prop works with `bind:`. Handle events with props such as `onchange`. The component exports the view's methods and renders a `<div>` that receives `class`, `style`, and any other attributes.

To attach the view to your own element, use the attachment that `defineView` returns as `attach`. See the [reference](nativium-svelte#viewattachment) for details.

## Tests

`render` from `@nativium/svelte/headless` mounts a component in a [headless test](headless-tests).
