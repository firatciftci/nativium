---
title: Internationalization
---

`Intl` works on a phone as it does in a browser, and `navigator.languages` follows the languages of the phone:

```ts
new Intl.DateTimeFormat(navigator.languages, { dateStyle: "full" }).format();
```

Hermes, the engine that runs your code, has only part of `Intl`. The build fills in the rest, and to do that it needs to know which languages your app uses:

```ts
/// file: vite.config.ts
import { nativium } from "@nativium/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [nativium({ intl: { locales: ["en", "pt", "tr"] } })],
});
```

Numbers, lists, relative times, and display names in any other language come out in English. Dates and plurals work in every language without this setting, because dates come from the phone. If your app uses Paraglide, the build reads the languages from its settings.

Each API loads the first time you use it. With one language, all of them together add about 440 KB (gzipped) to the app, and each extra language adds a little more. If your app doesn't format anything, leave them out with `intl: false`.

## Text direction

`dir`, `unicode-bidi`, logical properties, and vertical writing modes work in the core, so a layout written with `margin-inline` and `text-align: start` flips for Arabic and Hebrew.
