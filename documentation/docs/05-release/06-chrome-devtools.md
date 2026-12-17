---
title: Chrome DevTools
---

`nativium dev` serves the Chrome DevTools Protocol for every device that runs your app, so the DevTools you already use on the web work on a native app too.

## Open DevTools

1. Run `pnpm nativium dev` on a simulator, an emulator, or a phone.
2. Open `chrome://inspect` in Chrome.
3. Under **Remote Target**, click **inspect** next to your app.

By default, Chrome looks for targets on `localhost:9222`, where `nativium dev` answers. If another program holds that port, click **Configure** next to **Discover network targets** and add the dev server's address (such as `localhost:5173`).

Each device shows up as its own target, named after the app and the device.

## What works

| Panel               | What it shows                                                                                                                                              |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Elements            | The engine's own DOM, updated live. Edits to attributes, text, and HTML apply on the device.                                                               |
| Styles              | The rules that match the selected element in cascade order, plus its inline style. Edits apply on the device.                                              |
| Computed            | The engine's computed values and the box model from its layout.                                                                                            |
| Console             | Messages from `console`, uncaught errors, and expressions you evaluate in the app.                                                                         |
| Sources             | Your source files through their source maps. Breakpoints, `debugger` statements, stepping, and scope variables work as on the web.                         |
| JavaScript Profiler | A CPU profile of the app's JavaScript, recorded on the device. Open it from **More tools**.                                                                |
| Memory              | Heap snapshots of the app's JavaScript.                                                                                                                    |
| Network             | Requests from `fetch` and `XMLHttpRequest` with their status, headers, timing, and response bodies, plus the images, stylesheets, and fonts the app loads. |
| Layout              | The app's flex and grid containers. Turning on an overlay outlines the container and its items on the device.                                              |

Hovering over a node in the Elements panel highlights it on the device. The **Select an element** tool lets you tap an element on the device to select it in the panel.

The reload button reloads the app on the device.

The **Toggle screencast** button shows a live picture of the device's screen next to the panels.

While the app is paused at a breakpoint, the device stops drawing and handling touches until you resume, just as a browser tab does.
