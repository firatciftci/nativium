<div align="center">

<a href="https://nativium.dev"><picture><source media="(prefers-color-scheme: dark)" srcset=".github/assets/logo-dark.svg"><img src=".github/assets/logo.svg" width="96" height="96" alt="Nativium logo"></picture></a>

<h1>Nativium</h1>

<p><strong>The mobile web platform, implemented natively.</strong></p>

</div>

Nativium runs an app written with HTML elements, CSS, and TypeScript as a native iOS and Android app and on the web, from one codebase. Besides its integrations for Svelte and SvelteKit, it works without a framework too.

Nativium is in early development and not ready for use.

## How it works

- On a device, the app runs against a `document` and a `window`, as it would in a browser. Every change it makes to the page goes to a Rust core, which matches CSS selectors, computes styles, and lays out the page with Taffy.
- Hermes runs the app's JavaScript on each device.
- UIKit and Android Views draw the HTML elements, and `@nativium/ui` provides native components for richer controls.

## License

MIT
