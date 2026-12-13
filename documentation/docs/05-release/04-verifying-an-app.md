---
title: Verifying an app
---

`nativium verify` opens your app in the settings that most often break a layout and tells you what went wrong. Start `nativium dev` with the devices you want, and run:

```sh
pnpm nativium verify
```

```
iPhone 17 largest-text: <nav class="toolbar"> overflows the viewport (0..431 of 402)
chromium dark: button at 16,320 has no accessible name
verify: 2 problems on iPhone 17, chromium; screenshots in /Users/you/todo/.nativium/verify
```

When it finds a problem, it exits with an error, so that you can run it in CI.

## What it checks

It looks at each device in light mode, in dark mode, and with text at twice the size (on the web, also at the size of a tablet). Each time, it looks for:

- elements that are wider than the screen
- controls without a name
- places where the screen reader gets something other than what the core computed
- errors in the console

Each setting also gets a screenshot, saved in `.nativium/verify`. Look through them before a release, since they show what no check can, such as an icon that disappears in dark mode.
