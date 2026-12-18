---
title: Verifying an app
---

`nativium verify` opens your app with the settings most likely to break its layout and reports any problems it finds.

Start `nativium dev` with the devices you want to check, then run:

```sh
pnpm nativium verify
```

```
iPhone 17 largest-text: <nav class="toolbar"> overflows the viewport (0..431 of 402)
chromium dark: button at 16,320 has no accessible name
verify: 2 problems on iPhone 17, chromium; screenshots in /Users/you/todo/.nativium/verify
```

The command exits with an error if it finds a problem, so you can run it in CI.

## What it checks

It looks at each device in light mode, in dark mode, and with text at twice the size (on the web, also at the size of a tablet). Each time, it looks for:

- elements that are wider than the screen
- controls without a name
- differences between what the core computes and what the screen reader receives
- errors in the console

The command saves a screenshot for each setting in `.nativium/verify`. Review the screenshots before a release to spot problems the automated checks miss, such as an icon that disappears in dark mode.
