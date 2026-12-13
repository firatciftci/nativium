---
title: Headless tests
---

A headless test runs your app against the real core in Node, without a simulator or a browser. It can tap and type, then check the text, the boxes, the styles, and the accessibility tree a phone would have.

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

Animations run on a clock of their own, which `app.advance(200)` moves forward by 200 ms.

## Check

```ts
app.text(button);
app.rect(button);
app.style(button, "color");
app.focused();
app.a11y();
```

The core answers, so the values are the ones a phone would use.

Text is the exception. Every character is a square as wide as the font size, which makes a test give the same result on every machine. It also means that a test can't tell you whether a label fits. For that, use [`nativium verify`](verifying-an-app).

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

- `viewport` sets the size of the screen and the user's settings, which `app.prefer({ dark: true })` changes during a test.
- `localStorage` and `data` hold what the app has stored.
- `images` gives each image a size, because the test downloads nothing.
- `profile` picks whose form controls and editing the test follows, `"android"` or `"ios"`.
- `modules` and `views` replace [native modules](native-modules) and [views](native-views) with stubs; without a stub, a test runs the web version. `app.natives.log` lists the calls.

In a test that loads data, replace `fetch`, which is Node's own, with `vi.stubGlobal("fetch", ...)`.

## Before you start

- Call `destroy()` at the end of each test, because only one app can run at a time.
- If a library reads `window` while it loads, as Bits UI does, call `installWindow()` from `@nativium/core/headless` in a [setup file](https://vitest.dev/config/setupfiles).

[`@nativium/core/headless`](nativium-core-headless) lists everything that `app` can do.
