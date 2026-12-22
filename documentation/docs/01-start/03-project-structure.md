---
title: Project structure
---

An app is a Vite project with one more plugin:

```tree
my-app/
├ src/
│ └ main.ts
├ index.html
├ package.json
├ pnpm-workspace.yaml
├ tsconfig.json
└ vite.config.ts
```

## index.html

The web and native apps use the same page. The native app parses `<html>`, `<head>`, and `<body>` the way a browser does, so the meta tags, `<base>`, and the title end up in `document.head`.

Vite replaces `%VITE_*%` placeholders in the page, just as it does for the web build. Vite also processes stylesheets from `<link rel="stylesheet">` and `<style>` through its CSS pipeline and includes them in the bundle, so the first frame is already styled.

The native app starts from its entry file. Classic scripts in `<head>` run in order before the entry file runs. Module scripts stay in the document without running, and the native app skips scripts in `<body>`.

Keep `viewport-fit=cover` in the viewport meta tag. Without it, a browser reports every [safe area inset](units-and-safe-areas#safe-areas) as zero.

## src/main.ts

This file is the entry point on every platform. If your entry file has a different name, pass that name to the plugin as `entry`.

## vite.config.ts

`nativium` goes last, after the plugin for your framework:

```ts
/// file: vite.config.ts
import { nativium } from "@nativium/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [nativium({ app: { name: "My App", id: "com.example.myapp" } })],
});
```

`app` describes the app you release: its name, its identifier, its icon, and its launch screen. [Building for release](building-for-release#the-app-option) lists the options. The [`@nativium/vite`](nativium-vite) reference covers the rest of the plugin.

## package.json

- `dev`, `dev:ios`, and `dev:android` start the dev server and open the app on a device
- `build` builds the web app and the native bundle
- `build:ios` and `build:android` build the release apps
- `check` checks the types

These scripts call the [`nativium` command](cli).

## pnpm-workspace.yaml

pnpm refuses to install a package with an install script until you allow or deny it. This file denies the one in `core-js`, which Nativium doesn't need.

## Generated folders

- `dist/` holds the web app, the native bundle, and the release apps
- `.nativium/` holds the generated Xcode and Gradle projects, the state of the dev server, and the token that lets your devices connect to it

Both folders are in `.gitignore`. Every build regenerates the native projects, so don't edit or commit them.
