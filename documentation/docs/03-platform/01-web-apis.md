---
title: Web APIs
---

On a phone, Nativium provides `document`, `window`, and `navigator` with the same behavior as in Chromium. If an API is missing, it's `undefined`, so the feature detection you use in browsers works here too.

| To do this                            | Use                                                              |
| ------------------------------------- | ---------------------------------------------------------------- |
| Talk to a server                      | [`fetch`, `WebSocket`, and `EventSource`](network)               |
| Keep data on the phone                | [`localStorage`, `indexedDB`, and `caches`](storage)             |
| Run work in the background            | [`Worker`](workers)                                              |
| Format dates and numbers              | [`Intl`](internationalization)                                   |
| Watch an element                      | `IntersectionObserver`, `ResizeObserver`, and `MutationObserver` |
| Build a component without a framework | custom elements and shadow DOM                                   |
| Share text, links, and files          | `navigator.share()`                                              |
| Copy and paste                        | `navigator.clipboard`                                            |
| Find where the phone is               | `navigator.geolocation`                                          |
| Read the motion of the phone          | `Accelerometer`, `Gyroscope`, and `devicemotion`                 |
| Encrypt and hash                      | `crypto.subtle`                                                  |
| Keep the screen on                    | `navigator.wakeLock`                                             |
| Mix your audio with other apps' audio | `navigator.audioSession`                                         |

[Web API support](web-api-support) lists every Chromium interface and member and shows whether Nativium supports it.

## Checking the platform

Check for the feature you need first, the way you would in a browser. Most code doesn't need to check the platform. A [native component](native-components) already looks right on each platform, and container queries and viewport-segment queries let you adapt a layout to the available space.

If you still need to distinguish the phone apps from the web app, read these two constants:

```ts
if (!import.meta.env.NATIVIUM_NATIVE) showInstallBanner();
if (import.meta.env.NATIVIUM_PLATFORM === "ios") showRestorePurchases();
```

`NATIVIUM_NATIVE` is `true` in the iOS and Android apps. `NATIVIUM_PLATFORM` is `"ios"`, `"android"`, or `"web"`. Check the operating system last, for example to follow store rules or display text that names the platform.

For the types, add `@nativium/vite/client` to `types` in `tsconfig.json`, next to `vite/client`. Apps created with `create-nativium` already include it.

Single-platform release builds and web builds replace the constants with their values, so code for other platforms drops out of the build. In development, the app reads the values at runtime because one dev server serves all devices at once. In the headless host, the values follow the host's profile.

## The document

Elements have the attributes, properties, and methods you know, and lists such as `children` are live. Reading a size with `getBoundingClientRect()` or `getComputedStyle()` gives you an up-to-date answer at about the same cost as in a browser.

When the app moves to the background, `visibilitychange` fires and `document.visibilityState` is `hidden`.

If the system ends the app's process in the background, the next launch restores the URL, scroll position, form fields, and `sessionStorage`, just as Chrome does for a discarded tab. On that launch, `document.wasDiscarded` is `true`.

## Crash reports

After a crash, Nativium sends a report to your server the next time the app starts, just as Chrome does. The report includes the data the app set with `window.crashReport`.

Declare the endpoint with the `Reporting-Endpoints` header in your Vite config. Nativium sends reports to `crash-reporting` if you define it, or to `default` otherwise:

```ts
/// file: vite.config.ts
export default defineConfig({
  server: {
    headers: {
      "Reporting-Endpoints": 'crash-reporting="https://example.com/reports"',
    },
  },
  plugins: [nativium()],
});
```

Nativium sends each report as a `POST` with the content type `application/reports+json` and the same body Chrome sends.

The `reason` is `unresponsive` if JavaScript had kept the app busy for two seconds or more when the app ended. It's `oom` if the app ran out of memory, including when the JavaScript heap filled up.

On Android, `oom` also covers a low-memory kill while the app was in the foreground. iOS doesn't tell the app why it ended, so Nativium reports `oom` on iOS only if the system issued a memory warning before ending the app in the foreground. For any other foreground kill, the report omits the reason.

As in Chrome, the document can opt in to JavaScript stack traces with `Document-Policy: include-js-call-stacks-in-crash-reports`. An `unresponsive` report then includes `stack`: the JavaScript stack that was running when the app stopped responding, in the same form as `error.stack`. In a release build, the frames point into the Hermes bytecode. Use `nativium symbolicate` to map them back to your source files.

## In-app purchases

To sell digital items such as coins, a premium unlock, or a subscription, use the Digital Goods API. It's the same API Chrome provides to web apps installed through Google Play. On iOS, the App Store sells the items through StoreKit. On Android, Google Play sells them through Google Play Billing.

Create the items in App Store Connect and the Play Console using the same IDs in both stores. Each store has its own provider, and `getDigitalGoodsService()` rejects the other store's provider, so try both:

```ts
const providers = [
  "https://apps.apple.com/billing",
  "https://play.google.com/billing",
];

async function connect() {
  for (const provider of providers) {
    try {
      return { provider, store: await window.getDigitalGoodsService(provider) };
    } catch {}
  }
  return null;
}
```

`store.getDetails(ids)` gives you each item's title, description, and price, which you show in your own UI. To buy an item, show a `PaymentRequest` for the store's provider, with the item's ID as `sku`. After the store shows its purchase sheet, the response carries a purchase token:

```ts
const request = new PaymentRequest(
  [{ supportedMethods: provider, data: { sku: "coins" } }],
  { total: { label: "Total", amount: { currency: "USD", value: "0" } } },
);
const response = await request.show();
await response.complete("success");
const { purchaseToken } = response.details;
```

Send the token to your server. Grant the item only after the server verifies the token with the store. On iOS, the token is the transaction signed by the App Store as a JWS. On Android, it's the Google Play purchase token. Google Play refunds the purchase if your server doesn't acknowledge it within three days.

When the user has used up a consumable item, call `store.consume(purchaseToken)` so they can buy it again.

To restore purchases at launch, call `store.listPurchases()` to see what the user owns. On iOS, `store.listPurchaseHistory()` lists the latest purchase of each item. On Android, it returns an empty list, as in Chrome.

To try purchases on a simulator without an App Store Connect account, create a StoreKit configuration file in Xcode and specify it in your Vite config. `nativium dev` passes the file to the app, which uses the items in the file instead of the App Store:

```ts
/// file: vite.config.ts
export default defineConfig({
  plugins: [nativium({ native: { ios: { storeKit: "Products.storekit" } } })],
});
```

Because purchases on Android need an app that Google Play knows, try them with a build from an internal testing track and a license tester's account. In headless tests, `app.digitalGoods` stands in for the store.

## Links and windows

A link to a page of your app navigates the app. A link to another origin opens either in the app that handles that address or in the browser. `window.open()` does the same, except for sign-in pages.

Clicking a link with `download` opens the platform's save dialog.

### Addresses on your server

A full page load starts the app again at the new address. A plain link, `location.assign()`, and a plain form each cause one. If your build has a page there and its path has no parameters, the app starts right away.

For any other address on your app's origin, the app first sends your server the request that a browser would, with the app's cookies. The response decides what happens next:

- A redirect to a page of your app starts the app on that page.
- A redirect to another origin opens that page, as a link to it would.
- A file opens the platform's save dialog, and the app stays on the page.
- With status 204 or 205, the app stays on the page.
- An HTML page of your server's own, such as a sign-in form that your server renders, is shown in the app, with the headers and status it came with. If a framework runs your app, the framework doesn't start on that page. The page's scripts and links work as usual, and a link to a page of your app starts the app there.
- Any other response starts the app at that address. That includes the start page of your web build, which many servers send for every address they don't know.

HTML that your origin serves runs with the app's rights, and that includes files that people upload. Serve uploads as downloads (`Content-Disposition: attachment`) or from another origin.

An app without a framework's router can't tell its own addresses from your server's, so it always starts at the address. To show one of your server's pages there, load it in an [`<iframe>`](#iframes).

This way, a sign-in address that sends people to a provider, the address they come back to, and a sign-out address work as they do on the web.

A page that your speculation rules prerendered keeps the data it loaded at that time, even if the person signs out before opening it. After signing out with `fetch()`, reload the page or start a full page load of an address that isn't prerendered, or have your server answer with `Clear-Site-Data: "prerenderCache"`, as on the web. Have that answer expire the session cookie itself, with `Max-Age=0`, because the header [doesn't delete cookies in the app](known-differences).

If your build has a page at the address, the app starts there even when the server can't be reached, answers with a 5xx status, or takes longer than 10 seconds. Otherwise, the app stays on the page and the console says why.

The current page stays on screen and keeps running until the server answers. To show that something is loading, listen for `navigate`, as you would in a browser. If the load fails, the app stays on the page and fires `navigateerror`. As in a browser, no event says that a file was saved or that the answer was empty:

```js
navigation.addEventListener("navigate", (event) => {
  bar.hidden = event.destination.sameDocument;
});
navigation.addEventListener("navigateerror", () => {
  bar.hidden = true;
});
```

When a page your build knows redirects only on the server, such as `/dashboard` to `/login` for someone who's signed out, the app doesn't see that redirect. Check the sign-in state when the page loads its data.

### Links that open the app

A link that opens your app from an email, a message, or another app works the same way. The app asks your server before it starts if your build has no page at the address, or only a page that matches every address under a path, such as `/docs/[...slug]`. A one-time sign-in link or the address that a provider sends people back to therefore reaches your server, with the headers of a link on another site: `SameSite=Lax` cookies go with it, and `SameSite=Strict` cookies don't. A page with a parameter, such as `/posts/[id]`, starts right away.

A page that matches every address asks for its own data after that first request, so handle a one-time code in a server route, not in such a page. Opening the app from its icon or a home screen shortcut isn't a link.

The app sends that request once. If the server doesn't answer within 10 seconds, the app starts at the address. If the framework can't show that address without the server (Next.js and Astro), the app opens its first page. When the system ends the app and later restores it, the app opens on the page it was on. If Android has no saved state to restore, such as after the phone restarts, opening the app from the list of recent apps shows its first page. A restored page that comes from your server (with Astro and the Next.js Pages Router, every page) is asked for again, as when a browser reloads a tab. So once a server route has used a one-time code, let it redirect to a page that people can open twice.

A link with your app's own scheme, such as `web+myapp:`, opens the URL that your manifest's `protocol_handlers` gives for it, on your app's origin. The whole link replaces `%s` in that URL, and the app then treats the URL like any other link.

### Content security policies

The app holds its pages to the `Content-Security-Policy` and `Content-Security-Policy-Report-Only` headers in your Vite config: `server.headers` in development and `preview.headers` in a release build. They always apply, to every page.

If your framework's server sends a policy, the app holds the page to that one too, as a browser does with two headers. With Astro and the Next.js Pages Router, the app gets each page's HTML, and the policy with it. With the other frameworks, it shows a page without asking for the HTML, so the policy comes from one of these places:

- For a page without parameters, the release build asks your server for the HTML and records its policy. If the policy comes only with the HTML, the app asks for it again at each start, after the first page is displayed, and uses a new one from the next start on.
- With the Next.js App Router, React Router, and SvelteKit, the app also reads the policy from the response with the page's data, if your server sends the same header with every response. That also covers a page with parameters, such as `/posts/[id]`. If the policy changes on your server, the app uses the new one from the next start on.
- After a full page load that your server answered, the policy of that response applies.

A page with parameters runs without a policy that your server sends only with HTML. So does a page whose HTML the build can't get, such as one that redirects to a sign-in. In development, the console warns about the first, and `nativium build` warns about the second. The build also can't see a policy that a CDN or a proxy in front of your server adds. To cover all of these, set the policy in your Vite config.

If your server puts its own address into the policy, the build records your app's origin in its place.

In development, the app asks your server for the page's HTML after it starts, and applies the policy from the next reload on.

If a recorded policy has a nonce, the app replaces it with a new random one at each start.

### Sign-in popups and redirects

OAuth and OpenID Connect sign-ins work in a popup or with a redirect, as they do in a browser. When the app opens a page on another origin, the system's sign-in browser displays it if the query includes both a `client_id` and a `redirect_uri` that points to the app's origin.

On iOS, the sign-in browser is `ASWebAuthenticationSession`. On Android, it's Chrome's Auth Tab, or a Custom Tab if the browser doesn't support Auth Tab.

Sign-in ends when the provider redirects back to the app:

- `window.open()` returns the popup's window. When the provider redirects, the popup loads the redirect page with `window.opener` set to the app. The page's script can then send the result back with `postMessage()` and close the popup. Alternatively, the app can read the popup's location. Closing the sign-in sheet also closes the popup. On iOS, `popup.close()` also closes the sheet. Libraries such as oidc-client-ts and MSAL work unchanged.
- If you navigate to the sign-in page with `location.assign()` or another navigation method, the app navigates to the redirect URL when sign-in ends.

The sign-in browser shares cookies with Safari on iOS or Chrome on Android, so anyone already signed in to the provider in that browser doesn't have to sign in again. Because the cookies are shared, iOS first asks whether the app may use the provider's domain to sign in. The provider's cookies stay in the browser and aren't sent with the app's own `fetch()` requests.

A release app can receive the redirect only on a domain associated with the app. If the web app manifest has an `https` scope, the build adds the `webcredentials` associated domain on iOS and a verified app link on Android. Your domain must serve the matching `apple-app-site-association` and `assetlinks.json` files. During development, sign-in works at the dev server's own address without either file.

Some providers post the result to `window.opener` from their own page instead of redirecting. The result never reaches the app because the system's sign-in browser has no opener. Use redirect mode instead of Auth0's popup mode, the popup mode of Google Identity Services, or Firebase's `signInWithPopup()`.

In headless tests, `app.auth` stands in for the sign-in browser.

### Sign in with Apple

`appleSignIn` from `@nativium/core/native` signs the person in with their Apple Account. It resolves with the same response as Sign in with Apple JS. `authorization` contains the `code`, the `id_token`, and the `state` you passed. The first time the person signs in to your app, `user` contains their name and email.

```ts
import { appleSignIn } from "@nativium/core/native";

const { authorization, user } = await appleSignIn.signIn({
  clientId: "com.example.web",
  redirectURI: "https://example.com/apple/callback",
  scope: "name email",
  nonce,
});
```

On iOS, enable Sign in with Apple for your App ID. The build adds the Sign in with Apple entitlement, and the system shows the Sign in with Apple sheet. Apple issues the `id_token` for the app's bundle ID. Your server redeems the `code` using the bundle ID as the client ID, so it must accept both the bundle ID and your Services ID.

For Android, register the return URL (`redirectURI`) with Apple for your Services ID (`clientId`). The Android sign-in browser opens Apple's sign-in page with those values. Apple posts the result to the return URL.

Have your server respond to that POST with a 303 redirect to `<app id>.auth://apple?`, passing along the form fields it received. The app reads the result from that redirect:

```ts
export async function POST(request: Request): Promise<Response> {
  const fields = new URLSearchParams(await request.text());
  return new Response(null, {
    status: 303,
    headers: { location: `com.example.app.auth://apple?${fields}` },
  });
}
```

On the web, the page's domain must be one of the Services ID's domains. `signIn()` loads Sign in with Apple JS from Apple and opens its popup.

When the person cancels, `signIn()` rejects with an `AbortError`. To cancel a sign-in from your code, pass an `AbortSignal` as `signal`.

In headless tests, `app.appleSignIn` stands in for the iOS sheet and `app.auth` for the sign-in browser on Android.

### FedCM

`navigator.credentials.get()` with `identity` signs the person in through an identity provider that supports FedCM, as it does in Chrome. The app fetches the provider's well-known file, its config file, and the person's accounts with the provider's cookies from the app's own cookie jar. It then shows the account chooser in a sheet. When the person picks an account, the app posts to the provider's ID assertion endpoint and resolves with an `IdentityCredential` that holds the token. A returning account that already shared its details with the app signs in again without the chooser. `IdentityCredential.disconnect()` and `navigator.login.setStatus()` work as they do in Chrome.

When the person isn't signed in to the provider, the chooser offers to continue. The app then opens the provider's `login_url` in a web view that shares the app's cookies. The provider's page reports the result with `navigator.login.setStatus()` and `IdentityProvider.close()`. When the assertion endpoint answers with `continue_on`, the app opens that URL the same way. The page then finishes with `IdentityProvider.resolve(token)`. Some providers refuse to show their sign-in page in a web view, so for those providers the person has to be signed in already.

On Android, when Google is the only provider (`https://accounts.google.com/gsi/fedcm.json`), the request goes through Sign in with Google in Credential Manager instead. The token is then a Google ID token for the `clientId`, which has to be your web client ID.

In headless tests, `app.identity` stands in for the chooser and the sign-in web view, and `app.credentials.google` stands in for Credential Manager.

## Back gestures

On iOS, swipe from the left edge of the screen to go back, as in Safari. The page follows your finger over a picture of the previous page. If you let go before the page has moved halfway or flick it back toward the edge, the page returns and no events fire. If you let go past halfway or flick to the right, the page slides off with the system's spring animation and the app goes back one entry in its session history.

On Android, the back gesture is predictive. If the app has a previous history entry, the page follows the gesture over a picture of the previous page, and the app goes back when the gesture ends. Otherwise, Android previews the home screen and closes the app.

An open `<dialog>`, popover, fullscreen element, or `CloseWatcher` handles the gesture first, just as it handles the Android back button in Chrome. The gesture closes it instead of navigating back.

When the gesture animates the navigation, `hasUAVisualTransition` is `true` on both the `navigate` event and the `popstate` event it fires, as in Safari and Chrome. If your app starts a view transition on navigation, skip it when this flag is set so the page doesn't animate twice:

```js
navigation.addEventListener("navigate", (event) => {
  if (event.hasUAVisualTransition) return;
  // start your view transition
});
```

The flag is `false` for `history.back()`, for the Android back button with three-button navigation, and for a back gesture at a dialog.

## Iframes

An `<iframe>` that loads a URL on another origin is a web view placed in the page like any other element. Use it for an embedded video or a payment form. `postMessage()` works in both directions, and the frame shares its cookies with `fetch`.

Nativium renders an `<iframe>` itself if it has a `srcdoc`, has no `src`, or has a `src` on your app's own origin. Your code can then access the frame's `contentDocument`. Its `location`, `history`, and `navigation` load new documents as they do in Chromium.

A frame with a `sandbox` attribute that leaves out `allow-same-origin` is always a web view, and its `contentDocument` is `null`, as in a browser. In a release build, such a frame can't load a page from your app's bundled files, so give it a `srcdoc`.

## Permissions

A call that needs permission prompts the user for it, as in a browser. On iOS, the prompt must explain why the app needs the permission. Write the reason in your Vite config:

```ts
nativium({ permissions: { geolocation: "Show stores near you" } });
```

`navigator.permissions.query()` tells you the state, and its `change` event fires when the user changes it in the settings. The build adds a permission to the app only if your code uses it. See [native settings](building-for-release#native-settings).

### Devices on the local network

An app may reach a device on the phone's own network, such as a printer or a server at `http://192.168.1.20`, only if the user allows it. The build can't always tell from an address that a device is nearby, so declare it, and say why your app needs it:

```ts
nativium({
  capabilities: { include: ["local-network"] },
  permissions: { "local-network": "Find your printer" },
});
```

On Android 17 and later, the system asks the user the first time the app connects to a nearby device. `fetch`, `WebSocket`, images, video, audio, and background fetch wait for the answer; a synchronous request doesn't. If the user refuses, or the app doesn't declare the local network, a request to a nearby device fails at once, and the `cause` of the error from `fetch` says why. The app doesn't ask again, and the user can change the answer in the app's settings.

On iOS, the system asks by itself and doesn't tell the app the answer, so `navigator.permissions.query({ name: "local-network" })` always says `prompt`. A request can fail while the question is still on the screen, so try it again.

An app that declares the local network can also use `http` and `ws` without encryption, but only with these devices: a request to any other server still has to use `https` or `wss`. On Android, a page in a web view, such as an `<iframe>` from another origin, isn't held to this and can load any `http` address.

## Push notifications

On iOS, an app extension runs your `push` handler while the app isn't in front. If the handler fails or doesn't finish within 30 seconds, iOS shows the notification that the handler had already shown, or else one that says "This site has been updated in the background."

If the handler finishes and shows nothing, nothing appears, but only if your app has Apple's [`com.apple.developer.usernotifications.filtering`](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.developer.usernotifications.filtering) entitlement. Without it, iOS shows that same text. Once Apple approves the entitlement, add it to the `NativiumPush` target in [`hooks.ios`](nativium-vite#iosproject).
