---
title: Web APIs
---

On a phone, your code gets the `document`, `window`, and `navigator` it gets in a browser. Nativium implements them with the same behavior as Chromium. An API that is missing is `undefined`, so the feature detection you write for browsers works here too.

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

[Web API support](web-api-support) lists every interface and member that Chromium has and shows whether Nativium has each one.

## Checking the platform

Most code shouldn't ask which platform it runs on. Check for the feature you need first, the way you would in a browser. A [native component](native-components) already looks right on each platform. Container queries and viewport-segment queries fit a layout to the space it has. When the app still has to tell the phone apps from the web, it can read two constants:

```ts
if (!import.meta.env.NATIVIUM_NATIVE) showInstallBanner();
if (import.meta.env.NATIVIUM_PLATFORM === "ios") showRestorePurchases();
```

`NATIVIUM_NATIVE` is `true` in the iOS and Android apps, and `NATIVIUM_PLATFORM` is `"ios"`, `"android"`, or `"web"`. Check the operating system last, for store rules and for text that names the platform.

A release build for one platform and the web build replace the constants with their values, so the code for the other platforms drops out of the build. In development, the app reads the values while it runs, because one dev server serves every device at once. In the headless host, they follow the host's profile.

For the types, add `@nativium/vite/client` to `types` in `tsconfig.json`, next to `vite/client`. Apps that `create-nativium` makes already have it.

## The document

Elements have the attributes, properties, and methods you know, and lists such as `children` are live. Reading a size with `getBoundingClientRect()` or `getComputedStyle()` gives you an up-to-date answer, at about the same cost as in a browser.

When the app moves to the background, `visibilitychange` fires, and `document.visibilityState` is `hidden`.

If the system ends the app's process while it's in the background, the app comes back where the user left it, the way a discarded tab does in Chrome: the URL, the scroll position, the form fields, and `sessionStorage` stay as they were. On that launch, `document.wasDiscarded` is `true`.

## Crash reports

When the app crashes, Nativium sends a crash report to your server the next time the app starts, the same way Chrome does. Declare the endpoint with the `Reporting-Endpoints` header in your Vite config. Reports go to the endpoint named `crash-reporting` (or to `default` if there's none) and carry the data that the app set with `window.crashReport`.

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

Each report is a `POST` of `application/reports+json`, with the body that Chrome sends. `reason` is `oom` when the app ran out of memory, including when the JavaScript heap is full, and `unresponsive` when the app ended while JavaScript had kept it busy for two seconds or more. On Android, `oom` also covers a low-memory kill while the app was in front. Because iOS doesn't tell the app why it ended, Nativium sends `oom` there only when the system warned about memory before it ended the app in front. For any other kill while the app is in front, the report has no reason.

When the document opts in with `Document-Policy: include-js-call-stacks-in-crash-reports`, as in Chrome, an `unresponsive` report also carries `stack`: the JavaScript stack that was running when the app stopped responding, in the same form as `error.stack`. In a release build, its frames point into the Hermes bytecode, and `nativium symbolicate` maps them back to your source files.

## In-app purchases

To sell digital items, such as coins, a premium unlock, or a subscription, use the Digital Goods API. It's the API that Chrome gives web apps installed through Google Play. On iOS the App Store sells the items through StoreKit, and on Android Google Play sells them through Google Play Billing. You create the items in App Store Connect and in the Play Console, with the same IDs in both.

Each store has its own provider, and `getDigitalGoodsService()` rejects the other store's provider, so try both:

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

Send the token to your server, and grant the item only after the server checks it with the store. On iOS the token is the transaction signed by the App Store as a JWS; on Android it's the Google Play purchase token. Google Play refunds a purchase that your server doesn't acknowledge within three days.

When the user has used up a consumable item, call `store.consume(purchaseToken)` so that they can buy it again. Call `store.listPurchases()` at launch to restore purchases, because it lists what the user owns. `store.listPurchaseHistory()` lists the latest purchase of each item on iOS, but on Android it's empty, as in Chrome.

To try purchases on a simulator without an App Store Connect account, create a StoreKit configuration file in Xcode and name it in your Vite config. `nativium dev` then hands that file to the app, and purchases go through the file's items instead of the App Store:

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

### Sign-in popups and redirects

OAuth and OpenID Connect sign-ins work in a popup or with a redirect, as they do in a browser. When the app opens a page on another origin whose query has a `client_id` and a `redirect_uri` on the app's origin, the system's sign-in browser shows that page. On iOS, it's `ASWebAuthenticationSession`. On Android, it's Chrome's Auth Tab, or a Custom Tab when the browser has no Auth Tab. The sign-in ends when the provider redirects back to the app:

- `window.open()` returns the popup's window. When the provider redirects, the popup loads the redirect page with `window.opener` set to the app. The page's script can then post the result back with `postMessage()` and close itself. The app can also read the popup's location instead. If the person closes the sign-in sheet, the popup closes too (on iOS, `popup.close()` also closes the sheet). Libraries such as oidc-client-ts and MSAL work unchanged.
- A navigation to the sign-in page, such as `location.assign()`, navigates the app to the redirect URL when the sign-in ends.

A person who is already signed in to the provider in Safari on iOS or Chrome on Android doesn't have to sign in again, because the sign-in browser shares their cookies. Because of that, iOS first asks the person whether the app may use the provider's domain to sign in. The provider's cookies stay in the browser and aren't sent with the app's own `fetch()` requests.

A release app can catch the redirect only on a domain it's associated with. When the web app manifest has an `https` scope, the build adds the `webcredentials` associated domain on iOS and a verified app link on Android, so your domain has to serve the matching `apple-app-site-association` and `assetlinks.json` files. On the dev server, sign-in works at the dev server's own address without either file.

Some providers post the result to `window.opener` from their own page instead of redirecting. That never reaches the app, since the system's sign-in browser has no opener. Auth0's popup mode, the popup mode of Google Identity Services, and Firebase's `signInWithPopup()` work this way, so use their redirect modes instead. In headless tests, `app.auth` stands in for the sign-in browser.

### Sign in with Apple

`appleSignIn` from `@nativium/core/native` signs the person in with their Apple Account. It resolves with the same response as Sign in with Apple JS. `authorization` holds the `code`, the `id_token`, and the `state` you passed. `user` holds the person's name and email the first time they sign in to your app.

```ts
import { appleSignIn } from "@nativium/core/native";

const { authorization, user } = await appleSignIn.signIn({
  clientId: "com.example.web",
  redirectURI: "https://example.com/apple/callback",
  scope: "name email",
  nonce,
});
```

On iOS, the system's Sign in with Apple sheet shows. The build adds the Sign in with Apple entitlement, which your App ID needs to have turned on. Apple issues that `id_token` for the app's bundle ID. Because your server redeems that `code` with the bundle ID as the client ID, it has to accept both the bundle ID and your Services ID.

The Android sign-in browser opens Apple's sign-in page with your Services ID (`clientId`) and the return URL (`redirectURI`), which you registered for it with Apple. Apple posts the result to the return URL. Your server answers that POST with a 303 redirect to `<app id>.auth://apple?` and passes along the form fields it received. The app reads the result from that redirect:

```ts
export async function POST(request: Request): Promise<Response> {
  const fields = new URLSearchParams(await request.text());
  return new Response(null, {
    status: 303,
    headers: { location: `com.example.app.auth://apple?${fields}` },
  });
}
```

On the web, `signIn()` loads Sign in with Apple JS from Apple and opens its popup, which means the page's domain has to be one of the Services ID's domains.

When the person cancels, `signIn()` rejects with an `AbortError`. To cancel a sign-in from your code, pass an `AbortSignal` as `signal`. In headless tests, `app.appleSignIn` stands in for the iOS sheet and `app.auth` for the sign-in browser on Android.

### FedCM

`navigator.credentials.get()` with `identity` signs the person in through an identity provider that supports FedCM, as it does in Chrome. The app fetches the provider's well-known file, its config file, and the person's accounts with the provider's cookies from the app's own cookie jar. It then shows the account chooser in a sheet. When the person picks an account, the app posts to the provider's ID assertion endpoint and resolves with an `IdentityCredential` that holds the token. A returning account that already shared its details with the app signs in again without the chooser. `IdentityCredential.disconnect()` and `navigator.login.setStatus()` work as they do in Chrome.

When the person isn't signed in to the provider, the chooser offers to continue. The app then opens the provider's `login_url` in a web view that shares the app's cookies. The provider's page reports the result with `navigator.login.setStatus()` and `IdentityProvider.close()`. When the assertion endpoint answers with `continue_on`, the app opens that URL the same way. The page then finishes with `IdentityProvider.resolve(token)`. Some providers refuse to show their sign-in page in a web view, so for those providers the person has to be signed in already.

On Android, when Google is the only provider (`https://accounts.google.com/gsi/fedcm.json`), the request goes through Sign in with Google in Credential Manager instead. The token is then a Google ID token for the `clientId`, which has to be your web client ID.

In headless tests, `app.identity` stands in for the chooser and the sign-in web view, and `app.credentials.google` stands in for Credential Manager.

## Back gestures

On iOS, swiping from the left edge of the screen takes the app back, the way Safari does. The page follows your finger, with a picture of the previous page underneath it. If you let go before the page has moved halfway, or flick it back toward the edge, the page returns and nothing fires. If you let go past halfway, or flick toward the right, the page slides off with the system's spring and the app goes back one entry in its session history.

On Android, the back gesture is predictive. If the app has an entry to go back to, the page follows the gesture over a picture of the previous page, and the app goes back when the gesture ends. If it has none, Android shows its own preview of the home screen and closes the app.

An open `<dialog>`, popover, fullscreen element, or `CloseWatcher` takes the gesture first, the way the Android back button does in Chrome. The gesture then closes it instead of going back.

When the gesture animated the change, the `navigate` event and the `popstate` event that it fires have `hasUAVisualTransition` set to `true`, as in Safari and Chrome. If your app starts a view transition on navigation, skip it when that flag is set, so that the page doesn't animate twice:

```js
navigation.addEventListener("navigate", (event) => {
  if (event.hasUAVisualTransition) return;
  // start your view transition
});
```

The flag is `false` for `history.back()`, for the Android back button with three-button navigation, and for a back gesture at a dialog.

## Iframes

An `<iframe>` that loads a URL on another origin is a real web view, placed in the page like any other element; use it for an embedded video or a payment form. `postMessage()` works in both directions, and the frame shares its cookies with `fetch`.

Nativium draws an `<iframe>` itself when the frame has a `srcdoc`, has no `src`, or has a `src` on your app's own origin. Your code can then reach its `contentDocument`. Its `location`, `history`, and `navigation` load new documents as they do in Chromium.

## Permissions

A call that needs a permission asks for it, as it does in a browser. On iOS, the prompt needs a reason, which you write in the Vite config:

```ts
nativium({ permissions: { geolocation: "Show stores near you" } });
```

`navigator.permissions.query()` tells you the state, and its `change` event fires when the user changes it in the settings. The build adds a permission to the app only if your code uses it. See [native settings](building-for-release#native-settings).
