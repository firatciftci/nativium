---
title: Known differences
---

A native app should behave as it does in Chromium, so we consider any difference a bug. This page lists known differences and workarounds where available.

This page doesn't list missing features. For those, see the references for [CSS properties](css-properties), [HTML elements](html-elements), and [web APIs](web-api-support). The [compiler warnings](compiler-warnings) report most missing features while you build.

## Animations

A long task can stall animations on the JavaScript thread. Break heavy work into smaller pieces.

`transform` and `opacity` animations keep running during a long task unless the element has a `filter` or a `backdrop-filter`. There are a few other rare exceptions.

## CSS

- `:visited` never matches, so links always get their unvisited styles. Chrome matches it only for links to pages in the browser's history. Even for those links, `getComputedStyle` reports unvisited styles
- on iOS, form controls look like Safari's on iOS 27, on every version of iOS. Safari on iOS 26 shows a gray submit button with bold text and paler switches. A control can also sit up to 0.6px away from its place in Safari, a colored button in dark mode has a faint ring around it, and under `zoom` its padding rounds to whole pixels
- an app always lays a page out at the width of its view, at a scale of 1, and ignores `width`, `initial-scale`, and the other scale keys in the viewport meta tag. A mobile browser follows them, and lays a page without the tag out about 980px wide. Keep `width=device-width, initial-scale=1` in the tag, as the templates do, so the page looks the same in both

## MathML and SVG animation

- MathML doesn't render, so the text inside `<math>` appears as plain inline text. To draw formulas with HTML and CSS, set KaTeX or MathJax to HTML output
- SVG animation runs `<animate>`, `<animateTransform>`, and `<set>`, with time offsets in `begin` and `end`. The compiler warns about `<animateMotion>` and `<mpath>`, which don't move anything, and about `begin` or `end` values that the app ignores while it waits for an event or for another animation. To move an element along a path, use CSS `offset-path` with a CSS animation. To start an animation on an event, call `beginElement()` or `element.animate()` from the event's listener

## DOM and web APIs

These are the ones you're most likely to see:

- the app renders a frame itself if it has no `src`, has `src="about:blank"` or `srcdoc`, or has a `src` on the app's own origin. The frame runs its scripts in its own realm but shares the app's DOM interfaces, so `instanceof` checks against the app's `HTMLElement` and other DOM constructors pass for the frame's nodes
- a frame nested in a `data:` or `blob:` page isn't held to the `frame-src` of the page that sent the frame around it there, if the app shows that frame in a web view. In Chrome it is
- a full page load of a page that the app's build knows, and whose path has no parameters, starts the app without asking your server, so a redirect that only the server makes doesn't happen there. See [Addresses on your server](web-apis#addresses-on-your-server)
- a page with parameters runs without a `Content-Security-Policy` that your server sends only with its HTML, because the app doesn't ask for the HTML. The same goes for a page whose HTML the build can't get, such as one that redirects to a sign-in. Set the policy in your Vite config, which always applies. See [Content security policies](web-apis#content-security-policies)
- a link from another app to a page that the app's build knows starts the app without asking your server first, also if the path has parameters. The requests that the page then makes for its data count as the app's own, so they carry its `SameSite=Strict` cookies. The same goes for a page that the link's redirect leads to, for a page that matches every address, and for a page that the app restores later. Chrome leaves those cookies out of the request for the page. Don't change anything on your server when a page loads its data. See [Links that open the app](web-apis#links-that-open-the-app)
- in an Astro or Next.js app, when your server redirects the app's first page to a sign-in on another site and the person cancels the sign-in, the app shows an empty page until they leave the app and come back to it. In Chrome the sign-in's page stays. Send a page of your own instead, such as a signed-out page with a link to the sign-in
- when another site redirects straight back to the app without showing a page, the app sends that request without its `SameSite=Strict` cookies. Chrome leaves them out only if the other site showed a page first
- going back or forward over a full page load starts the page again, with its form fields and scroll position as they were. Chrome may instead show the page as you left it, scripts and all, and then fires `pageshow` with `persisted` set to `true`
- reloading a page that a form's `POST` answered sends a `GET`. Chrome asks whether to send the form again
- a `Clear-Site-Data` header drops prerendered and prefetched pages, but its `"cookies"` and `"storage"` values do nothing, and the HTTP cache stays. To sign someone out, expire the session cookie
- after going back to an older version of the app, the older version can't use stored data that the newer one saved in a newer format, which only an update of Nativium can bring. IndexedDB, Cache Storage, the origin private file system, and `secureStorage` fail with a `NotSupportedError`, and reading `window.localStorage` throws it. The data stays as it is. Catch the error and ask the person to update the app
- on Android, with a system WebView older than version 106, a `SameSite=Strict` cookie that an embedded page set can go with the request that brings the app back from another site. Chrome leaves it out
- cookies differ from Chrome in three ways. On iOS, the platform's cookie store can't preserve `SameSite=None`, so `cookieStore` reads the cookie back with `sameSite` set to `"lax"`. Neither platform supports partitioned cookies, so `partitioned` is always `false`. When a frame, a worker's `fetch`, or expiry changes a cookie, `cookieStore` fires no `change` event and a service worker gets no `cookiechange` event. Call `cookieStore.getAll()` again to get the current list
- a script or stylesheet from another origin whose element has no `crossorigin` attribute loads without cookies. If it's on your own site, such as `static.example.com` for an app on `app.example.com`, Chrome and Safari send all its cookies. If it's on another site, Chrome sends the cookies set with `SameSite=None`, and Safari sends none by default. `fetch()` with `credentials: "include"` sends another site all its cookies, and Chrome leaves out the ones that are `SameSite=Lax` or `SameSite=Strict`
- a preloaded picture isn't loaded early. A `<link rel="preload" as="image">` fires `load` at once, and the picture loads when an element shows it. Chrome downloads it right away
- `navigator.connection` reports typical values for the connection type (Wi-Fi, cellular, or Ethernet) in `rtt`, `downlink`, and `effectiveType`, because the platforms don't measure network quality the way Chromium's estimator does. Like Chrome on Android, it also has `type`, `downlinkMax`, and `ontypechange`, which desktop Chromium lacks
- on iOS, `navigator.vibrate()` uses Core Haptics to play the pattern. On a device without haptics (an iPad, for example), the call still returns `true` but the device doesn't vibrate
- on iOS, `navigator.setAppBadge()` with no number clears the badge, as it does in Safari, because an app icon can only show a count. A badge shows only if the user allows notifications for the app
- on Android, `navigator.setAppBadge()` and `navigator.clearAppBadge()` resolve but change nothing, because Android launchers draw badges from the app's notifications
- a sensor reading's `timestamp` tells you when the reading reached the app. Chromium reports when the hardware took the reading
- when the platform can't find a position, the `POSITION_UNAVAILABLE` error's `message` is always `Position update is unavailable`, while Chrome on Android passes on the location provider's own message
- on Android, `navigator.geolocation` can take longer than Chrome to get the first position, and that position can be less accurate. The app uses the platform's `LocationManager` and selects a provider the same way Chrome does without Google Play services
- when a `<geolocation>` element is split across columns, something drawn over the part in a later column makes the element invalid, with `invalidReason` set to `intersection_occluded_or_distorted`, but Chrome keeps the element valid. To keep the element in one column, put it in a wrapper with `break-inside: avoid`. The element itself ignores that property
- `BatteryManager.dischargingTime` is always `Infinity`, as in Chrome on Android. On iOS, `chargingTime` is `Infinity` while the device charges, because iOS doesn't estimate that value
- on iOS, a contact's address lists its street lines in `addressLine` and gives its ISO country code in `country`, while Chrome on Android puts the whole formatted address in one `addressLine` entry
- on Android 17 and later, `navigator.contacts.select()` returns the contacts the user picks in the system contact picker. Chrome adds a confirmation screen where the user can review what it shares. On earlier versions of Android, the app asks for the contacts permission and lists the contacts in a plain dialog. Chrome's own picker also supports search and lets the user leave out properties
- Payment Request supports only the app store's payment method for [in-app purchases](web-apis#in-app-purchases). It can't open Apple Pay or Google Pay. For other payments, use your payment provider's own SDK (Stripe or Braintree, for example) or a native module.
- on Android, the `origin` in a passkey's `clientDataJSON` is `android:apk-key-hash:` followed by the hash of the app's signing key, not the page's origin. This is how Credential Manager reports the origin of a native app. Your server must also accept that origin
- when an async function has resumed after an `await`, its stack traces leave out the `at async` lines that Chromium adds for the async functions awaiting it
- on iPad, `screen.orientation.lock()` can't turn the screen, because iPadOS decides the orientation of apps that support multitasking. The promise rejects with a `NotSupportedError` unless the iPad is already in an orientation you ask for. In that case, the lock keeps the current orientation
- when the picture changes size while `MediaRecorder` records H.264 into an MP4 (`avc1`), for example because the phone turns, the recording keeps the size of its first frame and fits later frames into it with black bars. Chromium's own recording stops playing at that point
- on iOS, a `PictureInPictureWindow` starts with an estimated size because iOS doesn't initially report the window size to the app. The estimate uses 60 percent of the screen's short side and the video's aspect ratio. For Media Source Extensions and streams, the window fires `resize` with the actual size once the video has rendered and iOS reports the size. For other videos, the window keeps the estimate

## Intl

On Android, `Intl` formats with the system's ICU data. Chrome on Android ships its own trimmed copy of that data, so a few results differ from Chrome:

- calendars other than Gregorian: the app prints month and era names. Chrome on Android lacks those names and prints placeholders such as `M01` and `ERA1`. Pass `calendar: "gregorian"` when you need the same text on both
- spacing in date ranges and in how Android's ICU joins dates and times: Android's ICU puts spaces around the dash in some ranges (`10 – 14 Dec` where Chrome writes `10–14 Dec` in `en-GB`) and joins some dates and times differently (`a las` in `es-MX`). Compare dates with `formatToParts`, not with formatted strings
- locales: Chrome on Android omits collation data for 41 languages (such as `cy`, `eo`, and `mt`) and sorts them as `en-US`. The app uses Android's collation data for those locales. Chrome also resolves some locales to `en-US` for `NumberFormat`. To match Chrome's sort order, pass `"en-US"` to `Intl.Collator` or `localeCompare`

## WebAssembly

- JavaScript Promise Integration (JSPI) isn't supported. As in Safari on iOS, `WebAssembly.Suspending`, `WebAssembly.promising`, and `WebAssembly.SuspendError` don't exist, so code that checks for them uses the same fallback as in Safari. Builds that use Asyncify instead (Emscripten and wa-sqlite, for example) work, as does Pyodide without its JSPI features.
- on iOS, a module compiled at run time (for example, one the app downloads or generates) can't use threads or shared memory because the interpreter doesn't support them. Compiling a module with shared memory or atomic instructions at run time throws a `CompileError`. Bundle the module so the build compiles it ahead of time.
