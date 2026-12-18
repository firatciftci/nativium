---
title: Driving a device
---

`nativium drive` taps, types, inspects, and takes screenshots on any connected device. Keep `nativium dev` running in one terminal, then open a second terminal:

```sh
pnpm nativium drive tap "text=Add" --on ios
pnpm nativium drive type input "Buy milk\n" --on ios
pnpm nativium drive screenshot --on ios --out add.png
```

Select an element with a CSS selector or `text=` followed by the element’s exact text. If only one device is connected, omit `--on`. Otherwise, pass a platform or device name.

The app handles a tap just as it would a finger tap: it finds the element at the tap location, shows its pressed state, and fires the events.

## What you can do

| To do this                                      | Use                                 |
| ----------------------------------------------- | ----------------------------------- |
| Act like a user                                 | `tap`, `type`, `scroll`, and `drag` |
| See the elements, their boxes, and their styles | `tree`, `layout`, and `styles`      |
| See what a screen reader gets                   | `a11y` and `reader`                 |
| Read the console, or run some code              | `logs` and `eval`                   |
| Try dark mode, large text, or reduced motion    | `prefer`                            |
| Stop the clock in the middle of an animation    | `clock`                             |
| Find late frames                                | `frames`                            |

The [driver reference](driver) lists every operation and its options.

## Find the cause of a difference

When something looks wrong on one platform, get the computed styles from both:

```sh
pnpm nativium drive styles .card padding font-size --on ios
pnpm nativium drive styles .card padding font-size --on web
```

If the values match, the two platforms render the same styles differently. See [known differences](known-differences) for possible explanations. If the values differ, the cause is in the CSS or the core.
