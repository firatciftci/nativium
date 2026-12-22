---
title: Headless tests
---

A headless test runs your app against the real core in Node, without a simulator or a browser. It can tap and type, then check the text, layout boxes, styles, and accessibility tree your app would have on a phone.

```sh
pnpm add -D vitest
```

```ts
/// file: src/app.test.ts
import { launch } from "@nativium/core/headless";
import { expect, it } from "vitest";
import { start } from "./app.ts";

it("counts taps", async () => {
  const app = launch((body) => start(body));
  const button = app.byTag("button");

  app.tap(button);
  expect(app.text(button)).toBe("1");
  expect(app.style(button, "display")).toBe("inline-block");

  await app.destroy();
});
```

For a Svelte component, use `render(App)` from [`@nativium/svelte/headless`](nativium-svelte#render) instead of `launch`, which takes a function that fills the body.

Because Vitest reads your `vite.config.ts`, it needs no configuration of its own. Run the tests with `pnpm vitest`.

## Act

Find an element with `byText()`, `byTag()`, or `find()`, then use it:

```ts
app.tap(button);
app.type(input, "Buy milk\n");
app.scroll(list, 0, 400);
app.drag(card, [
  { x: 0, y: 0 },
  { x: 120, y: 0 },
]);
```

Each call waits until the app has settled: the framework has updated, the core has laid out the page, and the images have loaded. You can check the result on the next line.

Animations run on a separate clock. Call `app.advance(200)` to move it forward by 200 ms.

## Check

```ts
app.text(button);
app.rect(button);
app.style(button, "color");
app.focused();
app.a11y();
```

Checks read values directly from the core, so you get the same values a phone would use.

Text measurement is the exception. The test treats every character as a square as wide as the font size. This gives the same result on every machine, but it means a test can't tell you whether a label fits. For that, use [`nativium verify`](verifying-an-app).

## Set the stage

`launch` and `render` take options:

```ts
const app = launch(start, {
  viewport: { width: 820, height: 1180, fontScale: 2, dark: true },
  localStorage: new Map([["theme", "dark"]]),
  images: () => [600, 400],
  profile: "ios",
});
```

- `viewport` sets the screen size and the user's preferences. To change those preferences during a test, use `app.prefer({ dark: true })`.
- `localStorage` and `data` hold what the app has stored.
- `images` gives each image a size, because the test downloads nothing.
- `profile` selects which platform's form controls and editing behavior to use: `"android"` or `"ios"`.
- `modules` and `views` replace [native modules](native-modules) and [views](native-views) with stubs, keyed by full name, such as `"todos/Device"` for the module `Device` of a package named `todos`; without a stub, a test runs the web version. `app.natives.log` lists the calls.

If a test loads data, replace Node's built-in `fetch` with `vi.stubGlobal("fetch", ...)`.

## Before you start

- Call `destroy()` at the end of each test, because only one app can run at a time.
- If a library reads `window` while it loads, call `installWindow()` from `@nativium/core/headless` in a [setup file](https://vitest.dev/config/setupfiles).

[`@nativium/core/headless`](nativium-core-headless) lists everything that `app` can do.
