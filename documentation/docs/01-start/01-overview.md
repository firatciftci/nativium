---
title: Overview
---

Nativium is a native implementation of the mobile web platform. You write one app in HTML, CSS, and TypeScript. It runs as a native iOS app (iOS 26 and later), a native Android app (Android 9 and later), and a web app.

```html src=./examples/counter/counter.html

```

```css src=./examples/counter/counter.css

```

```ts src=./examples/counter/counter.ts

```

On a phone, there's no browser or web view behind the page. Buttons are UIKit views on iOS and Android views on Android. The page still has a `document`, events still bubble, and CSS follows the same rules as in Chromium.

> [!WARNING]
> Nativium is in early development and not ready for use.

## How it works

![Your code changes the document, which the browser draws on the web. On a phone, the Nativium core lays it out, and UIKit or Android Views draw it.](./how-it-works.svg)

- Your JavaScript runs on [Hermes](https://hermesengine.dev) and has access to a `document`, a `window`, and [most of the web's APIs](web-apis). It runs on a separate thread on iOS and on the UI thread on Android.
- A core written in Rust parses the CSS, matches selectors, computes styles, and lays out the page. The same core runs the animations.
- UIKit and Android Views draw the page. Every text field in the app is a native platform control, and the platform's engine draws its text.

For the web, Vite builds an ordinary web app without the native runtime.

## What to expect

- Chromium is the reference for how your app should look and behave. Any difference from Chrome on a phone is a bug, with three exceptions: text editing, form controls, and the keyboard follow the platform's own browser (Safari on iOS and Chrome on Android).
- When you use CSS that the core doesn't support yet, the build [warns you](compiler-warnings) and names the file and the line.
- Any framework that renders to the DOM runs without changes. Templates are available for [Svelte, SvelteKit, React Router, TanStack Start, and Preact](other-frameworks).
- When HTML isn't enough, you can call [Swift and Kotlin](native-modules) from your code, or put a [native view](native-views) in the page.
