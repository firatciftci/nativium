---
title: Web APIs
---

On iOS and Android, your components run on Hermes rather than in a browser, so there's no real `document` or `window`. Svelte Native gives them a _DOM facade_ instead, which is JavaScript over the core and the host. It covers the element tree, events, `fetch`, storage, and the other web APIs that components and libraries reach for. In the web build, all of these are the browser's own.

Where the facade has an API, it behaves as it does in Chromium, except for the known exceptions below.

## Elements and the document

Inside an attachment, an effect, or an event handler, you can read and call most of what you would in a browser. This feed loads more posts when a marker comes within 800px of the screen:

```svelte
<!--- file: Feed.svelte --->
<script lang="ts">
  let { feed } = $props();

  function more(node: HTMLElement) {
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) feed.load();
      },
      { rootMargin: "800px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }
</script>

<p {@attach more}>Loading posts…</p>
```

Elements have their attributes and properties (`id`, `classList`, `dataset`, `style`, `value`, `checked`, and so on), tree traversal, `querySelector` and `querySelectorAll` (matched by the core's own selector engine), `matches` and `closest`, `innerHTML` and `insertAdjacentHTML`, and `focus`, `blur`, and `click`. Geometry reads (like `getBoundingClientRect()`, `offsetWidth`, `clientHeight`, and `scrollTop`) are synchronous calls into the core, which applies any pending changes first. They cost about what a forced layout costs in a browser.

The document has `getElementById`, `querySelector`, `activeElement`, `title`, `cookie`, `elementFromPoint`, and `visibilityState`, which changes (with `visibilitychange`, `pagehide`, and `pageshow`) when the app goes to the background and comes back. `document.cookie` reads and writes the cookie store that `fetch` uses, except for `HttpOnly` cookies.

`document.images`, `forms`, `links`, `anchors`, `scripts`, `embeds`, and `plugins` are live `HTMLCollection`s, as in Chromium. `document.all` is a live `HTMLAllCollection` that you can index, call, and look up by `id` or `name`. Unlike a browser's, it's truthy, and `typeof document.all` is `"function"`, because Hermes can't make an object falsy. So code that tests `if (document.all)` to detect old browsers takes the old-browser branch.

On `window`, you'll find `matchMedia` (which answers from the device and fires `change`), `getComputedStyle`, the `innerWidth` and `innerHeight` pair (which fires `resize` on `window` when the screen size changes), `devicePixelRatio` (the screen's scale, which changes along with `matchMedia('(resolution: …)')` when the app moves to another screen), `scrollTo` and `scrollY`, `visualViewport` (which shrinks by the keyboard's height and fires `resize`), `requestAnimationFrame` on the display link, `IntersectionObserver`, `ResizeObserver`, and `MutationObserver`. `window.open` hands its URL to the system, as does a link (or a change to `location`) that goes to another origin.

`navigator.share` opens the platform's share sheet with the `title`, `text`, `url`, and `files` you pass. Files have to follow Chrome's rules: at most 10 files and 50 MiB in total, and each file needs a name with an extension and a type that Chrome lets pages share (such as images, audio, video, PDF, plain text, CSV, and HTML). `navigator.canShare` returns `true` for data with files without checking their types, as Chrome does. `share` rejects with a `NotAllowedError` when the files break a rule. The promise resolves when the user picks a target. If they close the sheet without picking one, it rejects with an `AbortError`, the same as in Safari and Chrome.

`navigator.clipboard` reads and writes the system clipboard with `read`, `write`, `readText`, and `writeText`. A `ClipboardItem` can hold `text/plain`, `text/html`, `image/png`, `image/svg+xml`, and `web ` custom formats; `ClipboardItem.supports` reports which ones. On Android, the API follows Chromium's rules: the document must be focused, and errors carry Chromium's messages. On iOS, it follows Safari's: a call works only during a user gesture. The system also asks the user before your app reads what another app copied. `read` sanitizes HTML as Chromium does unless you pass `{ unsanitized: ["text/html"] }`. A paste into a text field fires a `paste` event (its `clipboardData` holds what was pasted), which you can cancel.

Clicking an `<a download>` whose target is a `blob:` URL, a `data:` URL, or a URL on the app's origin opens the platform's save dialog (the document picker on iOS, the system's file creator on Android). The file name comes from the `download` attribute first, then the response's `Content-Disposition` header, then the URL. A link to another origin opens as a normal link, as in Chromium. `navigator.hardwareConcurrency` reports the device's CPU core count.

`navigator.userAgent`, `appVersion`, `platform`, and `vendor` report what the platform's mobile browser reports, in the window and in workers. On Android, that's Chrome's reduced user agent (`Mozilla/5.0 (Linux; Android 10; K) … Chrome/145.0.0.0 Mobile Safari/537.36`) with the major version of the device's WebView, and `navigator.userAgentData` gives Chrome's brands, `mobile: true`, and, from `getHighEntropyValues()`, the Android version, the device model, and the full WebView version. On iOS, it's Safari's user agent, with the OS version that WebKit reports (iOS 26 reports `18_6`) and `Version/` set to the iOS version. There's no `userAgentData`, as in Safari. Both end with a `SvelteNative/<version>` token, so a server can tell your app from the browser.

Some of it is thinner than a browser's:

- `querySelectorAll`, `children`, and `childNodes` return plain arrays rather than live collections
- `ResizeObserver` reports the border box size in every field, including `contentRect`
- `document.createEvent` throws a `NotSupportedError` (construct events with `new CustomEvent(...)` instead)

## Web components

Shadow DOM and custom elements work as they do in Chromium, so Lit components, Web Awesome's controls, and Svelte components compiled with `<svelte:options customElement>` run unchanged.

`attachShadow()` creates open and closed shadow roots, with named and manual slots, `slotchange`, `delegatesFocus`, and events that retarget and follow `composedPath()`. Styles inside a shadow root stay there. `:host`, `::slotted()`, and `::part()` reach across the boundary as in a browser. A shadow root or the document can adopt a constructed `CSSStyleSheet` through `adoptedStyleSheets`. `setHTMLUnsafe()` attaches declarative shadow roots from `<template shadowrootmode>`.

`customElements.define()` registers autonomous elements and customized built-ins (`is=`), upgrades the elements already in the tree, and runs `connectedCallback`, `disconnectedCallback`, `adoptedCallback`, and `attributeChangedCallback`. `attachInternals()` gives an element form association (its value goes into `FormData`, and it takes part in validation and reset), default ARIA values, and custom states that `:state()` matches. When the user goes back or forward to a page, the form controls get their earlier values back, the same way Chromium does. A form-associated element gets `formStateRestoreCallback(state, "restore")` with the state it passed to `setFormValue()`.

`document.styleSheets`, `<style>.sheet`, and `new CSSStyleSheet()` follow the CSSOM, and changing a rule restyles the page.

## Dialogs and popovers

`<dialog>` and the Popover API follow the browser: `show()`, `showModal()`, `close()`, and `requestClose()`, `returnValue`, `closedBy`, and the `cancel`, `close`, `beforetoggle`, and `toggle` events. A modal dialog and an open popover are drawn in the top layer, above the rest of the page, with a `::backdrop` you can style. Because a modal dialog makes the rest of the page inert, taps outside it land on its backdrop, focus stays inside it, and screen readers reach only the dialog. Focus moves to the dialog's `autofocus` element (or its first focusable element) when it opens and returns to where it was when it closes. A `<form method="dialog">` closes its dialog with the submit button's value.

The `popover` attribute, `showPopover()`, `hidePopover()`, `togglePopover()`, and `popovertarget` with `popovertargetaction` work as on the web. Tapping outside an `auto` popover, or on the backdrop of a dialog with `closedby="any"`, closes it. Opening one closes its open siblings. Escape on a hardware keyboard and the Android back gesture close the topmost dialog or popover. `:open`, `:modal`, and `:popover-open` match in CSS and in `matches()` and `querySelector()`.

## Inline SVG

Elements inside an `<svg>` get the SVG namespace, including `<a>`, `<title>`, `<style>`, and `<script>`. The HTML inside a `<foreignObject>` gets the HTML namespace again. `namespaceURI`, `tagName`, `instanceof SVGAElement`, `className` (an `SVGAnimatedString`), and selectors behave as in Chromium.

Shapes take taps by their fill and stroke, following `pointer-events` and `visibility` as Chromium does. Text takes them by glyph cell. `<text>`, `<tspan>`, and `<textPath>` lay out as in Chromium, with `textLength`, `lengthAdjust`, vertical writing modes, `baseline-shift`, `alignment-baseline`, and `dominant-baseline`. Their `getNumberOfChars()`, `getComputedTextLength()`, `getSubStringLength()`, `getStartPositionOfChar()`, `getEndPositionOfChar()`, `getExtentOfChar()`, `getRotationOfChar()`, and `getCharNumAtPosition()` methods answer from that layout.

## Selection

Text inputs and textareas share their selection with the native text field, in both directions and synchronously. `selectionStart`, `selectionEnd`, `selectionDirection`, `setSelectionRange()`, `setRangeText()`, and `select()` read and move the native selection, and a selection the user makes shows up in them right away. Both fire `selectionchange` and `select`, as Chromium does, and `getSelection()` reports its selected text while a field has focus.

`document.createRange()`, `Range`, and the rest of `Selection` follow the DOM standard over the element tree, and ranges update as the tree changes.

Users select text that isn't editable the way they do in a mobile browser. A long press selects the word under the finger and shows the handles and the system edit menu. The menu offers Copy, Look Up, Translate, and Share on iOS, and Copy, Share, and Select all on Android. Dragging a handle extends the selection, which a tap clears. A selection made with `getSelection()` or `Range` is also highlighted on screen. `user-select` (with `-webkit-user-select`) and `::selection` colors work as in Chromium, `selectstart` and `selectionchange` fire, and copying puts both plain text and HTML on the clipboard after the page gets a `copy` event. A `contenteditable` element takes the system keyboard as it does in Chrome on Android and Safari on iOS, including autocorrect, composition for Chinese, Japanese, and Korean, the `autocapitalize`, `inputmode`, `enterkeyhint`, `autocorrect`, and `spellcheck` attributes, and the platform's undo. Typing fires `beforeinput` and `input` with the same `inputType` values as the browser. `document.execCommand()` edits the focused text field or `contenteditable` element the way the platform's mobile browser does, with the same markup and the same `beforeinput` and `input` events as Chrome on Android and Safari on iOS. It supports the following commands: `insertText`, `insertHTML`, `delete`, `forwardDelete`, `insertLineBreak`, `insertParagraph`, `bold`, `italic`, `underline`, `strikethrough`, `subscript`, `superscript`, `createLink`, `unlink`, `insertImage`, `insertHorizontalRule`, `formatBlock`, `insertOrderedList`, `insertUnorderedList`, `indent`, `outdent`, `justifyLeft`, `justifyCenter`, `justifyRight`, `justifyFull`, `foreColor`, `backColor`, `hiliteColor`, `fontName`, `fontSize`, `removeFormat`, `undo`, `redo`, `transpose`, `cut`, `copy`, `selectAll`, and `unselect`. Other commands return `false`.

## Forms

When `accept` lists only image and video types, clicking a file input opens the system photo picker; otherwise it opens the system document picker. `multiple` lets the user pick more than one file. Each picked file arrives in `files` as a `File` object that holds its data in memory. A `FormData` built from the form includes them.

`reportValidity()` and a submit that an invalid field blocks show the field's `validationMessage` in a native bubble next to the field, as mobile Safari and Chrome do.

A `<select>` opens a native list of its options when the user taps it: on iOS, a menu anchored to the select; on Android, the dialog that Chrome shows (a dropdown on tablets). `<optgroup>` labels and disabled options carry over. A select with `multiple`, or with a `size` above 1, draws as a list box instead, where the user toggles options in place. `options`, `selectedOptions`, `selectedIndex`, `add()`, and `bind:value` work as they do in a browser.

Date, time, month, week, and color inputs open the platform's own picker: `UIDatePicker` and `UIColorPickerViewController` on iOS, and on Android the system's date and time dialogs along with Chrome's month, week, and color dialogs. The dates in the field and in the picker follow the device's locale, as Chrome's do. An input with a `list` attribute offers the options of its `<datalist>` as suggestions, which iOS shows in a bar above the keyboard and Android in a dropdown.

When you drive a device from a script, [`drive choose`](driver#choose) completes an open date, time, or color picker with a value.

## Frames

On iOS and Android, an `<iframe>` that loads a URL is a native web view (`WKWebView` on iOS or Android's `WebView`). Because the core places it in the iframe's box, it scrolls with the page and follows the clipping, `border-radius`, transforms, and opacity of the elements around it. Inside it, the frame's page runs in the platform's real browser engine, and screen readers reach its content. If the rest of the script's code uses only the DOM APIs that the facade has, a script that injects an iframe (a YouTube embed or a payment form, for example) works without changes.

`src`, `srcdoc`, `name`, `sandbox`, `allow`, `referrerpolicy`, and `loading="lazy"` behave as they do in a browser. The iframe, which defaults to 300×150 until you give it another size, fires `load` when its page loads. `contentWindow` is the frame's cross-origin window, so `postMessage` works in both directions:

```svelte
<!--- file: Embed.svelte --->
<script lang="ts">
  const origin = "https://widgets.example.com";
  let frame = $state<HTMLIFrameElement>();

  function received(event: MessageEvent) {
    if (event.source !== frame?.contentWindow) return;
    console.log(event.origin, event.data);
  }
</script>

<svelte:window onmessage={received} />

<iframe
  bind:this={frame}
  src="{origin}/embed"
  title="Widget"
  onload={() => frame?.contentWindow?.postMessage("hello", origin)}
></iframe>
```

Messages use the structured clone algorithm. The `event.origin` and `event.source` you get are what a browser would give you. A message that the frame posts to `window.parent` reaches the `message` listeners on your page. Links and `window.open` calls inside the frame that open a new window go to the system, as other links do. A frame that navigates the top-level page navigates your app.

Frames share one cookie store with `fetch` and `document.cookie`, as in a browser: a cookie that one of them sets is visible to the others. A frame keeps its other storage per origin in the platform's web data store. `contentDocument` is `null` for a frame that loads a URL, because the frame's document lives in another engine.

An iframe with no `src`, with `src="about:blank"`, or with a `srcdoc` that has no scripts doesn't need a web view. The app renders the frame's document itself, the same way it renders your page, which is why `contentDocument` and `contentWindow` give you the frame's document and window. You can fill the frame with `innerHTML` or `document.write`, turn on `designMode` to build an editor, and measure what's inside. The frame's styles stay separate from your page's. As in Chromium, an `about:blank` frame fires `load` while it's inserted, and a `srcdoc` frame fires it in a later task. Scripts don't run in these frames yet, so a `srcdoc` that contains scripts still loads in a web view.

In the headless host, an iframe takes up its box and fires `load`, but no page runs inside it.

## `fetch` and streams

`fetch`, `Headers`, `Request`, `Response`, and `AbortController` follow the Fetch standard. They're written in JavaScript over a small transport in each host (URLSession on iOS and OkHttp on Android), with requests sharing the platform's cookie store and HTTP cache.

A relative URL resolves against the app's page origin, which is the dev server in development and the `app.origin` option in a [release build](building-for-release). In a release build, the host answers a `GET` or `HEAD` request to that origin from the files bundled into the app when one matches the path. Every other request goes to the network.

Requests follow the same-origin policy, as in Chromium. A request to another origin needs CORS headers from the server, and the runtime sends a preflight `OPTIONS` request when the method or headers call for one. If the server doesn't allow the request, `fetch` rejects with a `TypeError`. The reason is logged to the console. `response.type` is `"basic"` for the app's own origin, `"cors"` for another origin, `"opaque"` with `mode: "no-cors"`, and `"opaqueredirect"` with `redirect: "manual"`. A cross-origin response shows only the CORS-safelisted headers and the ones the server lists in `Access-Control-Expose-Headers`. No response shows `Set-Cookie`. Because the runtime follows redirects itself, the `Origin` header, the method change on a `303`, and the 20-redirect limit match a browser. `credentials` works as in a browser too: `same-origin` (the default) sends and stores cookies only for the app's origin, `include` does so for every origin, `omit` never does, and a preflight never carries cookies. `XMLHttpRequest` and `EventSource` go through the same checks.

Requests send a `Referer` header the way Chromium does. The policy comes from the request's `referrerPolicy`, then from the page's `<meta name="referrer">`. If neither sets one, the default is `strict-origin-when-cross-origin`: the full URL goes to the app's own origin, only the origin goes to other origins, and nothing goes from an `https` page to an `http` one. A `Referrer-Policy` header on a redirect changes the policy for the rest of the chain. `request.referrer` and the `referrer` option work the same as in a browser. As in a browser, a request's `Headers` silently drops the headers that script may not set, such as `Cookie`, `Host`, `Origin`, `Referer`, `User-Agent`, and any `Sec-` or `Proxy-` header.

Response bodies stream, which lets you read them chunk by chunk as they arrive:

```ts
const response = await fetch("/api/events", { signal });
const lines = response.body!.pipeThrough(new TextDecoderStream()).getReader();

while (true) {
  const { done, value } = await lines.read();
  if (done) break;
  console.log(value);
}
```

Aborting the signal or canceling the body stream cancels the request in the host. A network failure rejects with a `TypeError`, as in a browser, while an HTTP error status still resolves with a `Response`. `ReadableStream`, `WritableStream`, `TransformStream`, `TextDecoderStream`, and `TextEncoderStream` come from `web-streams-polyfill`, and `FormData` (along with `Blob` and `File`) encodes as multipart the way a browser does.

A request body can be a `ReadableStream` (with `duplex: "half"`), which the host sends chunk by chunk as the stream produces it. Chromium streams an upload only over HTTP/2, while the hosts also stream over HTTP/1.1.

`URL.createObjectURL()` returns a `blob:` URL for a `Blob` or `File`, which `URL.revokeObjectURL()` releases. The URL works anywhere a browser accepts one: `fetch`, `XMLHttpRequest`, the `src` of an `<img>`, `<video>`, or `<audio>`, a CSS `url()`, a worker script, and `<a download>`. Any runtime in the app can read a URL that another one created, until it's revoked or the runtime that created it ends.

`URL` and `URLSearchParams` (which parse URLs the way Chromium does), `structuredClone`, `crypto.getRandomValues`, and `crypto.randomUUID` are there too. The random values come from the platform's secure random source, but there's no `crypto.subtle`.

## WebSocket, EventSource, and XMLHttpRequest

`WebSocket` runs on URLSessionWebSocketTask on iOS and on OkHttp on Android. It has the whole API: subprotocols, text and binary messages (with `binaryType` set to `"blob"` or `"arraybuffer"`), `bufferedAmount`, and close codes and reasons.

`EventSource` comes from the `eventsource` package, which runs over the facade's `fetch`. It reconnects after a dropped connection, sends `Last-Event-ID`, and follows the server's `retry`.

`XMLHttpRequest` runs on `fetch` too. It also has progress and upload events, `timeout`, `abort()`, and every `responseType` except `"document"` (which gives `null`). A synchronous request blocks until the response arrives, as in a browser. In a worker that's harmless, but on the main thread it freezes the app, so after 5 seconds (before Android would report the app as not responding) the host gives up and `send()` throws a `NetworkError`. The first synchronous request on the main thread also logs Chromium's deprecation warning.

## Storage

`localStorage` and `sessionStorage` are synchronous, as on the web:

```ts
localStorage.setItem("todos", JSON.stringify(todos));
const saved = JSON.parse(localStorage.getItem("todos") ?? "[]");
```

`localStorage` loads from a SQLite store in the host once at launch and keeps the items in memory. Each change is written through to the store. It holds at most 5,000,000 characters (keys plus values), beyond which `setItem` throws a `QuotaExceededError`. `sessionStorage` lives in the host's memory for as long as the app runs. It survives a reload and a full-page navigation but is gone after the app restarts, as a browser tab's is after you close it.

IndexedDB is available too, and libraries such as idb, Dexie, and localForage run unchanged:

```ts
import { openDB } from "idb";

const db = await openDB("notes", 1, {
  upgrade(db) {
    db.createObjectStore("notes", { keyPath: "id", autoIncrement: true });
  },
});

await db.add("notes", { text: "Buy milk", created: new Date() });
```

The engine is [fake-indexeddb](https://github.com/dumbmatter/fakeIndexedDB), which runs in JavaScript and keeps its records in the host's SQLite store. `open()` reads only the database's schema. Each request reads the records it needs from the store on a background thread. Because the engine keeps recently used records in a cache of about 8 MB, a database can be far larger than the app's memory. When a transaction commits, the host writes its changes to the store in one batch. Because `complete` fires only after they're saved, a committed transaction survives the app being killed. Values are copied with `structuredClone`, which handles `Date`, `Map`, `Set`, typed arrays, `Blob`, and `File`.

The Cache API has `caches` and the whole `Cache` interface (`match()`, `matchAll()`, `add()`, `addAll()`, `put()`, `delete()`, and `keys()`), with `Vary` matching and the `ignoreSearch`, `ignoreMethod`, and `ignoreVary` options. A cached response's body stays in the host store until `match()` reads it, so a large cache doesn't take up memory. Without a service worker, nothing puts a cache in front of `fetch` for you.

IndexedDB and the Cache API belong to the app's origin. They survive app restarts and are gone once the user clears the app's data. `navigator.storage.estimate()` reports how much the app stores and its quota. Because the system doesn't evict an app's data, `navigator.storage.persist()` resolves to `true`.

There's no `storage` event on native.

## Permissions

`navigator.permissions.query()` follows Chrome on Android. It takes the same names and rejects the same descriptors with the same errors. Each call returns a new `PermissionStatus`, with Chrome's internal names (`video_capture` for `camera`, for example). The status fires `change` when the state changes, including when the app comes back to the foreground after the user changed the permission in Settings. Names that the app's native modules declare work too.

Until the APIs behind them arrive, `geolocation`, `camera`, `microphone`, and `notifications` answer `denied`. Because the system doesn't evict an app's data, `persistent-storage` answers `granted`. The other names answer `prompt`, as they do on a new site in Chrome.

## `Intl`

Hermes ships only part of `Intl`. On iOS it has `NumberFormat`, `DateTimeFormat`, `Collator`, and `getCanonicalLocales`, but not `Locale`, `PluralRules`, `RelativeTimeFormat`, `ListFormat`, `DisplayNames`, `Segmenter`, or `supportedValuesOf`. Its `NumberFormat` also ignores options like `notation` and has no `formatToParts`. Plenty of libraries reach for these at startup, such as i18n runtimes that construct `Intl.Locale` and date libraries that call `formatToParts`.

So the Vite plugin adds the [FormatJS](https://formatjs.github.io) polyfills to the native build. When the app starts, FormatJS's own checks decide which APIs Hermes lacks or gets wrong. Each API that needs a polyfill waits behind a getter on `Intl` (and behind `toLocaleString` and its siblings on numbers and dates) until you first use it, at which point it loads its code and locale data. `Intl.DurationFormat` loads the same way.

Apart from dates, the plugin gets locale data from its `intl` option:

```ts
/// file: vite.config.ts
import { sveltenative } from "@sveltenative/core/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: sveltenative({ intl: { locales: ["en", "tr"] } }),
});
```

If you leave out `locales`, the plugin reads them from a Paraglide project's `project.inlang/settings.json`, or falls back to `en`. To turn the polyfills off, set `intl: false`.

`DateTimeFormat` doesn't need any bundled locales. The first time you format a date in a locale, the host reads that locale's patterns and names from the platform, so dates follow the device's locale whichever languages you bundled. A date comes out in the locale's default calendar (the Buddhist calendar for `th-TH`, for example), but you can pick another calendar that the platform supports with the `calendar` option or a `-u-ca-` tag. Every time zone is bundled, with the device's zone as the default.

The polyfills aren't free. With one locale, the polyfills add 1.67 MB minified (439 KB gzipped), plus about 85 KB for each extra locale. The first use of each API costs time too, because that's when it loads its code and data.

`navigator.language` and `navigator.languages` follow the device's preferred languages, as in a browser, and every `Intl` API takes the first of them as its default locale. `DateTimeFormat` and `PluralRules` cover every locale. The others need that language's data: if you didn't bundle it, `NumberFormat`, `RelativeTimeFormat`, `ListFormat`, and `DisplayNames` format in `en-US`. The plugin always bundles `en`, since some libraries ask for `en-US` by name.

## `document.fonts`

`document.fonts` lists a `FontFace` for each [`@font-face`](fonts) rule in your styles, with Chromium's statuses and the `loading`, `loadingdone`, and `loadingerror` events, so that you can wait for a face before you measure text:

```ts
await document.fonts.load("600 16px Inter");
```

The set holds only the faces that come from `@font-face` rules. The `FontFace` constructor throws a `TypeError`, and `add()` accepts only a face that's already in the set. `delete()` and `clear()` do nothing.
