---
title: Threads
---

Your JavaScript runs on the main thread of the app, the same thread that handles touches and draws, which is how a browser works too.

![A tap, your handler, the layout, and the drawing happen one after another within a single frame.](./one-frame.svg)

When a finger lands on a button, the app calls your handler and waits for it. Your changes go to the core, which lays out the page, and the platform draws it, all before the next frame. No message crosses a bridge, so:

- the screen changes in the same frame as the touch
- `preventDefault()` takes effect
- `getBoundingClientRect()` returns the current size, right away

## The cost

While your code runs, nothing else on that thread does. A handler that takes 200 ms freezes the app for 200 ms, scrolling included. Because each frame lasts 16 ms at 60 frames a second, keep your work well below that.

[`nativium drive frames`](driver#frames) scrolls a list for you and reports the frames that came late.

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
