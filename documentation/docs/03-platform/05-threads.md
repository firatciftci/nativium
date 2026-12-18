---
title: Threads
---

Your JavaScript runs on a thread of its own, the JavaScript thread. As in a browser, a page's scripts run on the main thread while another thread scrolls and draws. In the app, the UI thread keeps scrolling and drawing while your code runs.

![A tap reaches your handler on the JavaScript thread, which lays out the page and commits the frame. The UI thread then draws the committed frame.](./one-frame.svg)

When a finger lands on a button, the app calls your handler on the JavaScript thread. Your changes go to the core, which lays out the page and hands the finished frame to the UI thread. In practice:

- the screen changes in the next frame, as in a browser
- `preventDefault()` takes effect
- `getBoundingClientRect()` returns the current size, right away

## The cost

While your code runs, nothing else on the JavaScript thread does. A handler that takes 200 ms delays your other handlers, timers, animations, and updates by 200 ms. Scrolling keeps going on the UI thread. Because each frame lasts 16 ms at 60 frames a second, keep your work well below that.

[`nativium drive frames`](driver#frames) scrolls a list for you and reports the frames that came late.

On Android, JavaScript still runs on the UI thread for now, so a long handler there stops scrolling too.

## Long work

If the work doesn't need the DOM, move it to a [worker](workers), which has a thread of its own.

If it does, split it up so that the app can draw in between:

```ts
for (const [index, row] of rows.entries()) {
  table.append(render(row));
  if (index % 200 === 199) await scheduler.yield();
}
```

## The engine

The code runs on Hermes on both platforms. The build compiles it to bytecode, so a release app starts without parsing any JavaScript. You can write modern JavaScript, because the build translates what Hermes lacks. The whole app ships as one bundle; a dynamic `import()` works, but it doesn't split anything off.
