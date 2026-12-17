---
title: Known differences
---

Any difference from Chromium is a bug, because a native app should behave as it does in Chromium. This page lists the differences we know of, with a workaround where there is one.

This page doesn't list missing features. Those are in the references for [CSS properties](css-properties), [HTML elements](html-elements), and [web APIs](web-api-support), and the [compiler warnings](compiler-warnings) report most of them while you build.

## Animations

- animations run on the main thread with your JavaScript, which means a long task can stall them (break heavy work into smaller pieces). On iOS, `transform` and `opacity` animations keep running through a long task, except on an element with a `filter` or a `backdrop-filter` (and in a few rarer cases). A long task pauses Android animations unless the element qualifies. On Android 13 and later, `opacity` animations and `transform` animations that only translate keep running on an element that no other element paints over and no ancestor clips, fades, or transforms (a fixed toast or a spinner, for example). Animations also pause while TalkBack is on

## CSS

- `:visited` never matches, so links always get their unvisited styles. Chrome matches it only for links to pages in the browser's history. `getComputedStyle` reports unvisited styles for those pages too

## MathML and SVG animation

- MathML doesn't render, so the text inside `<math>` shows as plain inline text. Render formulas with KaTeX or MathJax set to HTML output (which draws them with HTML and CSS)
- SVG animation runs `<animate>`, `<animateTransform>`, and `<set>`, with time offsets in `begin` and `end`. The compiler warns about `<animateMotion>` and `<mpath>`, which don't move anything, and about `begin` or `end` values that the app ignores while it waits for an event or for another animation. To move an element along a path, use CSS `offset-path` with a CSS animation. To start an animation on an event, call `beginElement()` or `element.animate()` from the event's listener

## DOM and web APIs

These are the ones you're most likely to see:

- a frame that the app renders itself (one with no `src`, with `src="about:blank"`, with `srcdoc`, or with a `src` on the app's own origin) runs its scripts in its own realm but shares the app's DOM interfaces, so `instanceof` checks against the app's `HTMLElement` and other DOM constructors pass for its nodes
- cookies differ from Chrome in three ways. On iOS, the platform's cookie store can't keep `SameSite=None`, so `cookieStore` reads such a cookie back with `sameSite` set to `"lax"`. `partitioned` is always `false`, because neither platform has partitioned cookies. When a frame, a worker's `fetch`, or expiry changes a cookie, `cookieStore` fires no `change` event, and a service worker gets no `cookiechange`. Read `cookieStore.getAll()` again to get the current list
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
- `PaymentRequest` isn't available, so Apple Pay and Google Pay don't open from the Payment Request API. For payments, use your payment provider's own SDK (Stripe or Braintree, for example) or a native module
- on Android, the `origin` in a passkey's `clientDataJSON` is `android:apk-key-hash:` followed by the hash of the app's signing key, not the page's origin, because Credential Manager reports native apps that way. Your server has to accept that origin too
- when an async function has resumed after an `await`, its stack traces leave out the `at async` lines that Chromium adds for the async functions awaiting it
- on iOS, a `PictureInPictureWindow` starts with an estimated size (60 percent of the screen's short side, at the video's aspect ratio), because iOS doesn't tell an app how big the window is. For Media Source Extensions and streams, the window fires `resize` with the real size once the video has rendered and iOS reports it. For other videos, the estimate stays
- in an encoded transform, if you clone an `RTCEncodedAudioFrame` or `RTCEncodedVideoFrame` with `structuredClone()` or `postMessage()` after you write the frame to the transformer's `writable`, the clone throws a `DataCloneError` (as the spec requires), while Chromium still clones it. Clone a frame before you write it
- once a camera, microphone, or Web Audio track has ended, `getSettings()` returns only `deviceId`, `groupId`, and `facingMode` (as the spec requires), while Chromium still reports the rest of the settings. Read the settings you need before you stop the track

## Intl

On Android, `Intl` formats with the system's ICU data. Chrome on Android ships its own trimmed copy of that data, so a few results differ from Chrome:

- calendars other than Gregorian: Chrome on Android has no month or era names for them and prints placeholders such as `M01` and `ERA1`, while the app prints the real names. Pass `calendar: "gregorian"` when you need the same text on both
- spacing in date ranges and in how Android's ICU joins dates and times: Android's ICU puts spaces around the dash in some ranges (`10 – 14 Dec` where Chrome writes `10–14 Dec` in `en-GB`) and joins some dates and times differently (`a las` in `es-MX`). Compare dates with `formatToParts`, not with formatted strings
- locales: Chrome on Android leaves out the collation data for 41 languages (such as `cy`, `eo`, and `mt`) and sorts them as `en-US`, while the app uses the data Android has for those locales. Chrome also resolves some locales to `en-US` for `NumberFormat`. If you need to sort in Chrome's order, pass `"en-US"` to `Intl.Collator` or `localeCompare`
- CLDR versions: Because `PluralRules` comes from newer CLDR data than either browser has, Spanish ordinals have a `"one"` category on iOS and Android that neither Chrome nor Safari reports. Check for `"other"` as well as `"one"` when you pick an ordinal suffix

## WebAssembly

- JavaScript Promise Integration (JSPI) isn't there: `WebAssembly.Suspending`, `WebAssembly.promising`, and `WebAssembly.SuspendError` don't exist, as in Safari on iOS, so code that checks for them falls back as it does in Safari. Builds that use Asyncify instead (Emscripten and wa-sqlite, for example) work, as does Pyodide without its JSPI features.
- on iOS, a module compiled at run time (one the app downloads or generates) can't use threads or shared memory, because the interpreter that runs it doesn't support them. Compiling a module that has a shared memory or atomic instructions throws a `CompileError`. Bundle the module so the build compiles it ahead of time.
