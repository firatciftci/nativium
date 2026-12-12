---
title: Known differences
---

Within the supported subset of HTML and CSS, Chromium's behavior is the spec, and anything a native app does differently is a bug. These are the differences you can run into today, grouped by area, with a workaround where there is one. The [CSS properties](css-properties) and [HTML elements](html-elements) references list what's outside the subset, and the [compiler warnings](compiler-warnings) flag most of it at build time.

## Animations

- animations run on the main thread with your JavaScript, which means a long task can stall them (break heavy work into smaller pieces). On iOS, `transform` and `opacity` animations keep running through a long task, except on an element with a `filter` or a `backdrop-filter` (and in a few rarer cases)

## DOM and web APIs

These are the differences you're most likely to hit (the [web APIs](web-apis) guide covers the DOM facade in detail):

- `<canvas>`, `<video>`, and `<audio>` have a few gaps, which the [canvas and media](canvas-and-media) guide lists
- scripts don't run inside an iframe that the app renders itself (one with no `src`, with `src="about:blank"`, or with a `srcdoc`). A `srcdoc` that contains a `<script>`, an inline event handler, or a `javascript:` URL loads in a web view instead. Its `contentDocument` is `null`, like any frame that loads a URL. Because a frame the app renders shares the app's globals, `instanceof` checks against the app's constructors pass for its nodes. Its `getSelection()` returns the app's selection for the same reason.
- an element's `id` (or the `name` of a form, image, iframe, embed, or object) shows up on `window` as an own property of `window`, while Chromium keeps it on a named-properties object in the prototype chain. Hermes doesn't let the global object's prototype change, so `Object.hasOwn(window, "canvas")` is `true`. A name stays in `"canvas" in window` until the current update ends after its element goes, though reading it gives `undefined` right away. If you assign to such a name and then delete it, the element shows up on `window` again only when its `id` or `name` changes or it's inserted again
- `document.all` is truthy and its `typeof` is `"function"`, where a browser makes it falsy with a `typeof` of `"undefined"`, because Hermes can't make an object falsy. Code that tests `document.all` to detect old browsers takes the old-browser branch. Because `document.all` exists only for that kind of legacy detection, use `document.querySelectorAll("*")` to list every element
- in a module script, `error.stack` reports shifted columns on line one and after an imported name on the same line, though the `lineno` and `colno` of an `error` event match Chromium
- a syntax error in code passed to `eval`, or to the async and generator function constructors, reports Hermes's message (such as `1:3:';' expected`) instead of Chromium's
- `navigator.connection` reports typical values for the connection type (Wi-Fi, cellular, or Ethernet) in `rtt`, `downlink`, and `effectiveType`, because the platforms don't measure network quality the way Chromium's estimator does. Like Chrome on Android, it also has `type`, `downlinkMax`, and `ontypechange`, which desktop Chromium lacks
- on iOS, `navigator.vibrate()` plays its pattern with Core Haptics, so a device without haptics (an iPad, for example) doesn't vibrate, though the call still returns `true`
- on iOS, `navigator.setAppBadge()` with no number clears the badge, as it does in Safari, because an app icon can only show a count. A badge shows only if the user allows notifications for the app
- on Android, `navigator.setAppBadge()` and `navigator.clearAppBadge()` resolve but change nothing, because Android launchers draw badges from the app's notifications
- the `timestamp` of a sensor reading is the time the reading reached the app, where Chromium reports the time the hardware took it
- when the platform can't find a position, the `POSITION_UNAVAILABLE` error's `message` is always `Position update is unavailable`, while Chrome on Android passes on the location provider's own message
- on Android, `navigator.geolocation` reads the platform's `LocationManager` and picks its provider the way Chrome does without Google Play services, so a first position can take longer and be less accurate than in Chrome
- `BatteryManager.dischargingTime` is always `Infinity`, as in Chrome on Android. On iOS, `chargingTime` is `Infinity` while the device charges, because iOS doesn't estimate that value
- on iOS, a contact's address lists its street lines in `addressLine` and gives its ISO country code in `country`, while Chrome on Android puts the whole formatted address in one `addressLine` entry
- on Android 17 and later, `navigator.contacts.select()` returns the contacts the user picks in the system contact picker, while Chrome then shows its own screen to confirm what it shares. Below Android 17, the app asks for the contacts permission and lists the contacts in a plain dialog, while Chrome's own picker also has search and lets the user leave out properties

## Intl

On Android, `Intl` formats with the system's ICU data. Chrome on Android ships its own trimmed copy of that data, so a few results differ from Chrome:

- calendars other than Gregorian: Chrome on Android has no month or era names for them and prints placeholders such as `M01` and `ERA1`, while the app prints the real names. Pass `calendar: "gregorian"` when you need the same text on both
- spacing in date ranges and in how Android's ICU joins dates and times: Android's ICU puts spaces around the dash in some ranges (`10 – 14 Dec` where Chrome writes `10–14 Dec` in `en-GB`) and joins some dates and times differently (`a las` in `es-MX`). Compare dates with `formatToParts`, not with formatted strings
- locales: Chrome on Android leaves out the collation data for 41 languages (such as `cy`, `eo`, and `mt`) and sorts them as `en-US`, while the app uses the data Android has for those locales. Chrome also resolves some locales to `en-US` for `NumberFormat`. If you need to sort in Chrome's order, pass `"en-US"` to `Intl.Collator` or `localeCompare`
- CLDR versions: Because `PluralRules` comes from newer CLDR data than either browser has, Spanish ordinals have a `"one"` category on iOS and Android that neither Chrome nor Safari reports. Check for `"other"` as well as `"one"` when you pick an ordinal suffix
