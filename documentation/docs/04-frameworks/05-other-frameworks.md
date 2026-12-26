---
title: Other frameworks
---

Any framework that renders to the DOM runs on Nativium without a framework-specific integration. Add [`nativium`](nativium-vite) after the framework's own plugin. The native app starts the same module as `index.html`.

The examples on this page render into the element in `index.html`:

```html
<!--- file: index.html --->
<body>
  <div id="app"></div>
  <script type="module" src="/src/main.tsx"></script>
</body>
```

If you serve your app under a base path, such as `/shop`, the native app follows the same setting. It opens on the first page under that path, and its links and files keep the addresses they have on the web.

## React

```tsx
/// file: src/main.tsx
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";

createRoot(document.querySelector("#app")!).render(<App />);
```

```ts
/// file: vite.config.ts
import { nativium } from "@nativium/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [react(), nativium()] });
```

## Vue

```ts
/// file: src/main.ts
import { createApp } from "vue";
import App from "./App.vue";

createApp(App).mount("#app");
```

```ts
/// file: vite.config.ts
import { nativium } from "@nativium/vite";
import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [vue(), nativium()] });
```

## Solid

```tsx
/// file: src/main.tsx
import { render } from "@solidjs/web";
import { App } from "./App.tsx";

render(() => <App />, document.querySelector("#app")!);
```

```ts
/// file: vite.config.ts
import { nativium } from "@nativium/vite";
import solid from "@solidjs/vite-plugin";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [solid(), nativium()] });
```

## Lit

Lit needs no plugin of its own. Put your element in `index.html` and import its module in the entry file:

```html
<!--- file: index.html --->
<body>
  <my-app></my-app>
  <script type="module" src="/src/main.ts"></script>
</body>
```

```ts
/// file: src/main.ts
import "./my-app.ts";
```

```ts
/// file: vite.config.ts
import { nativium } from "@nativium/vite";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [nativium()] });
```

## Preact

To start an app from a template:

```sh
pnpm create nativium my-app --template preact
```

The app renders into `document.body`:

```tsx
/// file: src/main.tsx
import { render } from "preact";
import { App } from "./App.tsx";

render(<App />, document.body);
```

```ts
/// file: vite.config.ts
import { nativium } from "@nativium/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [nativium({ app: { name: "My App", id: "com.example.myapp" } })],
});
```

## Angular

Use Analog's Vite plugin, [`@analogjs/vite-plugin-angular`](https://analogjs.org/docs/packages/vite-plugin-angular/overview). It compiles your components ahead of time from the files included by `tsconfig.app.json`.

Put the root component's element in `index.html`:

```html
<!--- file: index.html --->
<body>
  <my-app></my-app>
  <script type="module" src="/src/main.ts"></script>
</body>
```

```ts
/// file: src/main.ts
import { bootstrapApplication } from "@angular/platform-browser";
import { AppComponent } from "./app";

bootstrapApplication(AppComponent);
```

```ts
/// file: vite.config.ts
import angular from "@analogjs/vite-plugin-angular";
import { nativium } from "@nativium/vite";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [angular(), nativium()] });
```

## Metaframeworks

Nativium supports [SvelteKit](sveltekit-on-native), [React Router](react-router), [TanStack Start](tanstack-start), [Nuxt](nuxt), [Next.js](next), and [Astro](astro).

## Without a framework

Nativium doesn't need a framework. Write the page in `index.html` and use the DOM in your entry file:

```html
<!--- file: index.html --->
<body>
  <button>0</button>
  <script type="module" src="/src/main.ts"></script>
</body>
```

```ts
/// file: src/main.ts
import "./main.css";

const button = document.querySelector("button")!;
let count = 0;

button.addEventListener("click", () => {
  button.textContent = `${++count}`;
});
```

All the examples in these docs are written this way.

## When changes appear

Changes appear in the same frame as the tap if the framework makes them in the event handler or in a microtask after the handler runs. If the framework waits for a timer or for `requestAnimationFrame()`, the changes appear later, just as they would in a browser.

## Tests

In a [headless test](headless-tests), start the app with `launch`. If the framework updates in a microtask, tell the test how to run the updates at once. For Preact, that's `setupRerender`:

```tsx
/// file: src/App.test.tsx
import { launch } from "@nativium/core/headless";
import { onSettle } from "@nativium/core/integration";
import { render } from "preact";
import { setupRerender } from "preact/test-utils";
import { expect, it } from "vitest";
import { App } from "./App.tsx";

onSettle(setupRerender());

it("counts taps", async () => {
  const app = launch((body) => render(<App />, body));
  const button = app.byTag("button");
  app.tap(button);
  expect(app.text(button)).toBe("Count: 1");
  await app.destroy();
});
```

If you maintain a framework, you can build an integration using [`@nativium/core/integration`](nativium-core-integration).
