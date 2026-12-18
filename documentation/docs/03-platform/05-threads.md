---
title: Threads
---

On Android, JavaScript runs on the UI thread, so a long handler can interrupt scrolling.

On iOS, JavaScript runs on its own thread, so the UI thread can keep scrolling and drawing while your code runs. Browsers use a similar approach, with one thread for page scripts and another for scrolling and drawing.

![A tap reaches your handler on the JavaScript thread, which lays out the page and commits the frame. The UI thread then draws the committed frame.](./one-frame.svg)

When you tap a button on iOS, the app calls your handler on the JavaScript thread. The core lays out the page with your changes and passes the finished frame to the UI thread to draw. In practice:

- the screen changes in the next frame, as in a browser
- `preventDefault()` takes effect
- `getBoundingClientRect()` returns the current size, right away

## The cost

A handler that takes 200 ms blocks the JavaScript thread for 200 ms, delaying your other handlers, timers, animations, and updates by that long. During that time, scrolling continues on iOS but stops on Android.

At 60 frames a second, each frame lasts 16 ms. Keep your work well below 16 ms per frame.

[`nativium drive frames`](driver#frames) scrolls a list for you and reports which frames were late.

## Long work

If the work doesn't need the DOM, move it to a [worker](workers), which has a thread of its own.

If the work needs the DOM, split it into smaller tasks so the app can draw between them:

```ts
for (const [index, row] of rows.entries()) {
  table.append(render(row));
  if (index % 200 === 199) await scheduler.yield();
}
```

## The engine

Your JavaScript runs on Hermes on both platforms. The build translates modern JavaScript features that Hermes doesn't support and compiles the code to bytecode. That lets a release app start without parsing any JavaScript.

The whole app ships as one bundle. A dynamic `import()` works, but it doesn't create a separate bundle.
