---
title: What 1.0 covers
---

Nativium 1.0 promises to match Chromium for the behavior listed on this page. Any difference within that scope is a bug.

Everything outside that scope is absent, and feature detection can tell you what's missing. For example, an API that isn't there is `undefined`. The compiler warns about unsupported HTML and CSS.

## Platforms

- iOS 26 and later
- Android 9 (API level 28) and later
- the web, where your app runs as an ordinary Vite app

## The browser it matches

Nativium 1.0 matches Chromium 159 (159.0.8154.6) emulating a phone. Editing, selection, form controls, and the keyboard follow each platform's own browser (Safari on iOS, Chrome on Android).

## The supported subset

Each of these reference pages lists every supported item of its kind:

- [HTML elements](html-elements)
- [CSS properties](css-properties), [selectors](css-selectors), and [at-rules](css-at-rules)
- [web APIs](web-api-support)

Where a supported feature differs from Chromium, [known differences](known-differences) shows how, with a workaround when there is one.

## Frameworks

Svelte, SvelteKit, React Router, TanStack Start, Next.js, Nuxt, and Astro each have their own integration. React, Preact, Vue, Solid, Lit, and Angular run without an integration, and so does any other framework that renders to the DOM.

## Packages

Every 1.0 release is tested with these packages on iOS, on Android, and in Chromium:

axios, Chart.js, CodeMirror, D3, dash.js, date-fns, Dexie, DOMPurify, ECharts, Embla Carousel, Floating UI, GSAP, hls.js, howler.js, i18next, idb-keyval, Immer, intl-messageformat, KaTeX, Leaflet, Lexical, Lottie, MapLibre GL JS, Marked, Motion, Nano ID, PDF.js, PixiJS, Shiki, Socket.IO, SortableJS, Swiper, TanStack Query, three.js, Tiptap, Workbox, and Zod.
