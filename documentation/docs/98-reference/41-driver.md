---
title: Driver operations
---

`nativium drive` sends one operation to a connected device and prints what comes back as JSON. Because every device answers the same operations, a script that drives the web build also drives the iOS and Android apps:

```sh
pnpm nativium drive tap "text=Add" --on ios
```

Use a CSS selector or `text=` followed by an element's exact text. The driver matches CSS selectors with the same engine that matches your styles.

If no element in the document matches the selector, the driver searches open shadow roots. This lets you match elements rendered by web components such as Lit elements.

<!-- generated: driver -->

## tree

Prints the element tree with each element's tag, classes, label, text, and layout box, starting at the matched element or the root.

```sh
nativium drive tree [selector]
```

## a11y

Prints the accessibility tree that the core computes.

```sh
nativium drive a11y
```

## reader

Prints the accessibility tree the platform's screen reader sees, as the platform's own objects report it. For each surface, `next` and `previous` list the elements in the order that swiping forward and back reaches them. An iframe's entry is named from its `title`. When the frame's page has the app's origin (or comes from `srcdoc`), the entry's `contents` lists the headings, links, and controls in that page, with their boxes in viewport coordinates. On iOS, `tables` lists each data table the way VoiceOver's table protocol answers for it: the row and column counts, the cell at each position, the row and column ranges of each cell, and the header cells of each row and column.

```sh
nativium drive reader
```

## layout

Prints the border box of the matched element in viewport coordinates.

```sh
nativium drive layout [selector]
```

## styles

Prints computed values for the matched element, either the properties you name or a default set.

```sh
nativium drive styles [selector] [property...]
```

## screenshot

Saves a PNG screenshot of the device. With a selector, it first scrolls that container by the given distances, as `scroll` does. It then takes the screenshot in the same frame, so that the image shows the page at that exact offset, even when the offset is fractional.

```sh
nativium drive screenshot [selector] [dx] [dy]
```

## autoplay

Lets media elements and Web Audio start without a user activation until the app reloads, the way Chromium's `--autoplay-policy=no-user-gesture-required` switch does. It's for tests: only dev builds and builds with the driver have it.

```sh
nativium drive autoplay
```

## tap

Taps the center of the matched element, or a point, through the host's own touch handling. A tap that lands on an iframe goes into the frame's web view as a real touch, so the page inside the frame receives it (on iOS, only in debug builds).

```sh
nativium drive tap <selector> | <x> <y>
```

## drag

Drags one finger in a straight line from one point to another over `ms` milliseconds (300 by default). The drag goes through the platform's own touch handling, so that native views receive it the way they would a real touch.

```sh
nativium drive drag <x1> <y1> <x2> <y2> [ms]
```

## type

Types text into the matched input, textarea, or editable element, where `\n` starts a new line. Text for an editable element goes in through the platform keyboard's input path. When the selector matches an iframe, the text goes to whichever field has focus inside the frame.

```sh
nativium drive type <selector> <text...>
```

## compose

Composes text in the matched editable element through the platform's input method, the way a Japanese, Chinese, or Korean keyboard does. Each `marked` string replaces the marked text in turn, and then `text` commits the composition.

```sh
nativium drive compose <selector> <text> [marked...]
```

## key

Presses keys on a hardware keyboard. Name a key (`Enter`, `Space`, or `Tab`, with Shift if you add `shift`), or join physical key codes with `+`, as in `ControlLeft+KeyA`, to hold the earlier keys while the last one is pressed. Add `hold` to hold the last key long enough to repeat. The keys go to the focused element through the host's own key handling. In an editable element, `Backspace`, `Undo`, and `Redo` go through the platform keyboard's input handling and its undo manager.

```sh
nativium drive key <Enter | Space | Tab | Backspace | Undo | Redo | Code+Code...> [shift | hold]
```

## scroll

Scrolls a container (the page by default) by the given distances.

```sh
nativium drive scroll [selector] [dx] [dy]
```

## eval

Evaluates a JavaScript expression in the app and prints the result as JSON.

```sh
nativium drive eval <expression>
```

## logs

Prints the most recent console entries (50 by default).

```sh
nativium drive logs [count]
```

## clock

Pauses, resumes, or advances the app's clock, which drives timers, `performance.now()`, and animations.

```sh
nativium drive clock [pause | resume | advance <ms> | now]
```

## perf

Prints statistics about recent flushes from the DOM to the core.

```sh
nativium drive perf
```

## frames

Scrolls a container over a distance and duration on the display link and reports the long and dropped frames.

```sh
nativium drive frames [selector] [dy] [ms]
```

## prefer

Changes the device's preferences (dark mode, text scale, reduced motion, and, where the viewport can change, its size).

```sh
nativium drive prefer [dark=<bool>] [font-scale=<n>] [reduced-motion=<bool>] [width=<px>] [height=<px>]
```

## surfaces

Lists the native overlays that are currently presented.

```sh
nativium drive surfaces
```

## dismiss

Dismisses the topmost overlay the way a user would.

```sh
nativium drive dismiss [reason]
```

## select

Selects the item with this title in the open menu.

```sh
nativium drive select <title>
```

## longpress

Long-presses the matched element, which opens its context menu if it has one.

```sh
nativium drive longpress <selector>
```

## pick

Completes a file picker that is already open with these files, the same way the host handles a user's own pick.

```sh
nativium drive pick <file>...
```

## choose

Completes a date, time, color, or contact picker that is already open with this value, the same way the host handles the user's own choice. For a contact picker, the value is a JSON array of contacts, each with an optional `name` string and optional `email` and `tel` arrays. `[]` cancels the picker.

```sh
nativium drive choose <value>
```

## answer

Answers the open alert, confirm, or prompt dialog the same way a user would. When it accepts a prompt, the prompt returns the text if one is given, or else what its field holds.

```sh
nativium drive answer <accept|dismiss> [text]
```

## goto

Navigates to a URL, through the SvelteKit router when the app uses it.

```sh
nativium drive goto <url>
```

## back

Goes back one entry in the history.

```sh
nativium drive back
```

## forward

Goes forward one entry in the history.

```sh
nativium drive forward
```

## url

Prints the current URL.

```sh
nativium drive url
```

<!-- end generated -->
