---
title: Overview
---

Nativium is the mobile web platform, implemented natively. With HTML, CSS, and TypeScript, you write one app that runs as a native iOS app (iOS 26 and later), a native Android app (Android 9 and later), and a web app.

```html src=./examples/counter/counter.html

```

```css src=./examples/counter/counter.css

```

```ts src=./examples/counter/counter.ts

```

On a phone, there's no browser and no web view behind the page. The buttons are UIKit views on iOS and Android views on Android. The page still has a `document`, events still bubble, and CSS is applied by the rules Chromium follows.

> [!WARNING]
> Nativium is in early development and not ready for use.

## How it works

![Your code changes the document, which the browser draws on the web. On a phone, the Nativium core lays it out, and UIKit or Android Views draw it.](./how-it-works.svg)

- Your JavaScript runs on [Hermes](https://hermesengine.dev) on the same thread as the UI, sees a `document` and a `window`, and can use [most of the web's APIs](web-apis).
- A core written in Rust parses the CSS, matches selectors, computes styles, and lays out the page. The same core runs the animations.
- UIKit and Android Views draw the result. Each text field is the platform's own, and the platform's engine draws its text.

On the web, you don't need any of this: Vite builds an ordinary web app.

## What to expect

- Chromium is the spec. If the app looks or behaves differently from Chrome on a phone, that's a bug. Only text editing, form controls, and the keyboard follow each platform's own browser (Safari on iOS and Chrome on Android).
- When you use CSS that the core doesn't support yet, the build [warns you](compiler-warnings) and names the file and the line.
- Nothing is tied to a framework: any framework that renders to the DOM runs as it is. [Svelte, SvelteKit, React Router, TanStack Start, and Preact](other-frameworks) have templates.
- When HTML isn't enough, you can call [Swift and Kotlin](native-modules) from your code, or put a [native view](native-views) in the page.
