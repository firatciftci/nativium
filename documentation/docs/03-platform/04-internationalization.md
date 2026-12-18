---
title: Internationalization
---

`Intl` works on a phone as it does in a browser, and `navigator.languages` reflects the phone’s language preferences:

```ts
new Intl.DateTimeFormat(navigator.languages, { dateStyle: "full" }).format();
```

Hermes, the engine that runs your code, supports only part of `Intl`. To fill in the rest, the build needs to know which languages your app uses:

```ts
/// file: vite.config.ts
import { nativium } from "@nativium/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [nativium({ intl: { locales: ["en", "pt", "tr"] } })],
});
```

If your app uses Paraglide, the build reads the languages from your Paraglide settings. For languages the build doesn't include, numbers, lists, relative times, and display names default to English.

Dates and plurals work in every language without this setting. The phone handles date formatting.

Each API loads the first time you use it. With one language, all of them together add about 440 KB (gzipped) to the app, and each extra language adds a little more. If your app doesn't format anything, set `intl: false` to leave them out.

## Text direction

`dir`, `unicode-bidi`, logical properties, and vertical writing modes work in the core, so a layout written with `margin-inline` and `text-align: start` flips for Arabic and Hebrew.
