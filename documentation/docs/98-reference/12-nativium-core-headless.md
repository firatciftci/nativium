---
title: "@nativium/core/headless"
---

The harness that [headless tests](headless-tests) use.

<!-- generated: headless -->

```ts
import {
  HeadlessData,
  installWindow,
  launch,
  walk,
} from "@nativium/core/headless";
```

<!-- end generated -->

## launch

Starts an app on the headless host and returns the harness that drives it. `start` receives `document.body`. If it returns a function, `destroy` calls it to stop the app.

<!-- generated: headless-launch -->

```ts
export function launch(
  start: HeadlessStart,
  options?: HeadlessOptions,
): Headless;
```

<!-- end generated -->

## installWindow

Defines `window`, `document`, and the other browser globals that the harness provides, for libraries that read them as they load. Call it in a Vitest setup file.

<!-- generated: headless-installWindow -->

```ts
export function installWindow(): void;
```

<!-- end generated -->

## walk

Iterates over an accessibility node and all of its descendants, depth first, as in `[...walk(app.a11y())]`.

<!-- generated: headless-walk -->

```ts
export function walk(node: HeadlessAXNode): Generator<HeadlessAXNode>;
```

<!-- end generated -->

## Types

### Headless

`launch` returns a harness whose methods wait for the app to settle before returning.

<!-- generated: headless-Headless -->

```ts
export interface Headless {
  readonly permissions: HeadlessPermissions;
  readonly device: HeadlessDevice;
  readonly sensors: HeadlessSensors;
  readonly geolocation: HeadlessGeolocation;
  readonly notifications: HeadlessNotifications;
  readonly backgroundFetch: HeadlessBackgroundFetch;
  readonly push: HeadlessPush;
  readonly mediaSession: HeadlessMediaSession;
  readonly audioSession: HeadlessAudioSession;
  readonly secureStorage: HeadlessSecureStorage;
  readonly haptics: HeadlessHaptics;
  readonly appleSignIn: HeadlessAppleSignIn;
  readonly appReview: HeadlessAppReview;
  readonly auth: HeadlessAuth;
  readonly digitalGoods: HeadlessDigitalGoods;
  readonly extensionStorage: HeadlessExtensionStorage;
  readonly crashReports: HeadlessCrashReports;
  readonly launches: HeadlessLaunch;
  readonly contacts: HeadlessContacts;
  readonly speech: HeadlessSpeech;
  readonly credentials: HeadlessCredentials;
  readonly identity: HeadlessIdentity;
  readonly gamepads: HeadlessGamepads;
  profile: "android" | "ios";
  readonly natives: HeadlessNativeTools;
  settle(): void;
  now(): number;
  advance(milliseconds: number): void;
  find<Match extends HTMLElement>(
    isMatch: (element: HTMLElement) => element is Match,
  ): Match;
  find(isMatch: (element: HTMLElement) => boolean): HTMLElement;
  elements(): Generator<HTMLElement>;
  byTag<Tag extends keyof HTMLElementTagNameMap>(
    tag: Tag,
  ): HTMLElementTagNameMap[Tag];
  byTag<Tag extends keyof SVGElementTagNameMap>(
    tag: Tag,
  ): SVGElementTagNameMap[Tag];
  byText(text: string): HTMLElement;
  text(element?: Element): string;
  rect(element: Element): HeadlessRect;
  rects(element: Element): Array<HeadlessRect>;
  textRects(element: Element): Array<HeadlessRect>;
  style(element: Element, property: string): string | null;
  themeColor(): string | null;
  tap(element: Element): void;
  drag(element: Element, path: Array<{ x: number; y: number }>): void;
  focused(): HTMLElement;
  type(element: Element, text: string): void;
  compose(element: Element, text: string, marked: Array<string>): void;
  press(element: Element, key: string): boolean;
  keyboard(inset: number): void;
  blur(): void;
  scroll(element: Element, x: number, y: number): void;
  release(
    element: Element,
    x: number,
    y: number,
    dx?: number,
    dy?: number,
  ): void;
  surfaces(): Array<HeadlessSurface>;
  dismiss(reason?: "outside" | "escape"): boolean;
  select(title: string): void;
  longPress(element: Element): void;
  tapHighlightAt(
    x: number,
    y: number,
  ): {
    color: [number, number, number, number];
    stroke: number;
    radii: Array<number>;
    rects: Array<{ x: number; y: number; width: number; height: number }>;
  } | null;
  tapAt(x: number, y: number, surface?: Element): HTMLElement | null;
  dragAt(path: Array<{ x: number; y: number }>): void;
  longPressAt(x: number, y: number): boolean;
  dragHandle(
    handle: "start" | "end",
    path: Array<{ x: number; y: number }>,
  ): void;
  activate(): void;
  back(options?: { animated?: boolean }): boolean;
  backAction(): { step: number; action: "none" | "close" | "history" };
  setHidden(isHidden: boolean): void;
  setOnline(isOnline: boolean): void;
  setLanguages(languages: Array<string>): void;
  editor(): {
    text: string;
    start: number;
    end: number;
    composition: [number, number] | null;
    inputmode?: string | null;
    enterkeyhint?: string | null;
    autocapitalize?: string | null;
    autocorrect?: string | null;
    spellcheck?: string | null;
  } | null;
  ime(op: string, detail?: Record<string, unknown>): unknown;
  textMenu(action: string): void;
  textSelection(): {
    pieces: Array<{ x: number; y: number; width: number; height: number }>;
    handles: [[number, number, number], [number, number, number]] | null;
    menu: Array<string> | null;
    text: string;
    caret?: [number, number, number, number, string];
  } | null;
  selectionPaint(): Array<{
    kind: "background" | "text";
    x: number;
    y: number;
    width: number;
    height: number;
    color: string;
  }>;
  copied(): { text: string; html: string } | null;
  setClipboard(items: Record<string, string | Uint8Array>): void;
  denyPaste(isDenied: boolean): void;
  paste(element: Element): boolean;
  a11y(): HeadlessAXNode;
  focusOrder(): Array<HTMLElement>;
  act(
    target: Element | HeadlessAXNode,
    action: HeadlessAction,
    value?: string,
  ): boolean;
  tab(isBackward?: boolean): boolean;
  hardwareKey(
    key: string,
    options?: { shiftKey?: boolean | undefined },
  ): boolean;
  prefer(changes: Partial<HeadlessViewport>): void;
  destroy(): Promise<void>;
}
```

<!-- end generated -->

- `natives` holds the tools for testing [native modules](native-modules) and [native views](native-views)
- `settle()` flushes Svelte's updates into the core, loads images, and runs animation frames until nothing is left to do
- `now()` returns the harness clock in milliseconds, and `advance(milliseconds)` moves it forward one frame at a time
- `find(isMatch)` returns the first matching element. `byText(text)` returns the first element whose trimmed text is `text`, and `byTag(tag)` returns the first element with that tag. All three throw if nothing matches. `elements()` iterates over every element
- `text(element)` returns the element's text. Omit the element to get the text of the whole page
- `rect(element)` returns the element's border box. `rects(element)` returns one box per fragment (one per line for an inline element), and `textRects(element)` returns one box per line of the element's own text
- `style(element, property)` returns a computed value, serialized as `getComputedStyle` would
- Use `tap(element)` to fire the whole tap sequence from `pointerdown` to `click`, `longPress(element)` to open the context menu of an element, and `drag(element, path)` to move a touch along a path
- `type(element, text)` types into a text field. Each `\n` presses the return key
- `compose(element, text, marked)` composes text in a text field the way a Japanese, Chinese, or Korean keyboard does. Each `marked` string replaces the marked text in turn, and then `text` commits the composition
- `press(element, key)` fires the `keydown` and `keyup` events for a key and returns `false` if a listener prevented the key's default action
- Use `keyboard(inset)` to show the on-screen keyboard at that height, and `keyboard(0)` to hide it
- `focused()` returns the focused element. `tab(isBackward)` moves focus as the Tab key would and returns whether focus moved. `blur()` removes focus
- `scroll(element, x, y)` scrolls a container to an offset
- `tapAt(x, y, surface)` uses the core to hit-test a point, then taps and returns the element at that point. If you pass `surface`, the hit test runs inside it
- `surfaces()` lists the native sheets, dialogs, alerts, popovers, and menus that `@nativium/ui` has presented. `dismiss(reason)` requests dismissal of the topmost surface, as a tap outside it or the Escape key would, and returns whether the surface agreed to close. `select(title)` picks the item with that title in the topmost menu
- `a11y()` returns the accessibility tree. `focusOrder()` lists elements in the order the Tab key reaches them
- `act(target, action, value)` performs an accessibility action on an element or an accessibility node, as a screen reader would, and returns whether the app handled it
- `prefer(changes)` changes the viewport and the user's preferences, and fires the events that a device would
- `destroy()` unmounts the app and destroys its native views

### HeadlessAction

`act` supports the accessibility actions plus `escape`, the screen reader's dismissal gesture.

<!-- generated: headless-HeadlessAction -->

```ts
export type HeadlessAction =
  | "click"
  | "focus"
  | "blur"
  | "collapse"
  | "expand"
  | "customAction"
  | "decrement"
  | "increment"
  | "hideTooltip"
  | "showTooltip"
  | "replaceSelectedText"
  | "scrollDown"
  | "scrollLeft"
  | "scrollRight"
  | "scrollUp"
  | "scrollIntoView"
  | "scrollToPoint"
  | "setScrollOffset"
  | "setTextSelection"
  | "setSequentialFocusNavigationStartingPoint"
  | "setValue"
  | "showContextMenu"
  | "escape";
```

<!-- end generated -->

### HeadlessAXNode

A node in the accessibility tree. `role` is the node's ARIA role, and `kind` identifies the native control the hosts use to present it.

`rect` is relative to the page unless the node is inside a native surface. In that case, it's relative to the surface. `surface` marks the root of a native surface.

<!-- generated: headless-HeadlessAXNode -->

```ts
export type HeadlessAXNode = {
  checked?: "true" | "false" | "mixed";
  pressed?: "true" | "false" | "mixed";
  expanded?: boolean;
  selected?: boolean;
  disabled?: true;
  readonly?: true;
  required?: true;
  busy?: true;
  modal?: true;
  multiselectable?: true;
  atomic?: true;
  focusable?: true;
  invalid?: "true" | "grammar" | "spelling";
  live?: "off" | "polite" | "assertive";
  relevant?: string;
  nameFrom?:
    | "none"
    | "related"
    | "attribute"
    | "value"
    | "contents"
    | "title"
    | "placeholder"
    | "caption";
  ariaRole?: true;
  listItem?: true;
  editable?: true;
  defaultAction?: true;
  current?: string;
  haspopup?: string;
  roledescription?: string;
  orientation?: "horizontal" | "vertical";
  level?: number;
  posinset?: number;
  setsize?: number;
  valuenow?: number;
  valuemin?: number;
  valuemax?: number;
  valuestep?: number;
  id: number;
  role: string;
  name?: string;
  description?: string;
  value?: string;
  placeholder?: string;
  url?: string;
  actions?: Array<string>;
  controls?: Array<number>;
  rect?: HeadlessRect;
  offscreen?: true;
  scroll?: { x: number; y: number; maxX: number; maxY: number };
  surface?: true;
  kind?:
    | "none"
    | "text"
    | "button"
    | "link"
    | "heading"
    | "image"
    | "checkbox"
    | "radio"
    | "switch"
    | "textField"
    | "searchField"
    | "adjustable"
    | "progress"
    | "popupButton"
    | "tab"
    | "option"
    | "menuItem"
    | "embedded";
  customActions?: Array<{ id: number; name: string }>;
  children?: Array<HeadlessAXNode>;
};
```

<!-- end generated -->

### HeadlessBattery

The battery reading that `app.device` reports to `navigator.getBattery()`.

<!-- generated: headless-HeadlessBattery -->

```ts
export type HeadlessBattery = {
  charging: boolean;
  chargingTime: number;
  dischargingTime: number;
  level: number;
};
```

<!-- end generated -->

### HeadlessCall

An entry in `natives.log`: a call from the app to a native module or view.

<!-- generated: headless-HeadlessCall -->

```ts
export type HeadlessCall = {
  name: string;
  method: string;
  args: Array<unknown>;
};
```

<!-- end generated -->

### HeadlessContact

A contact that `app.contacts.choose()` hands to the app. Each field is optional, and an address takes only the `ContactAddress` fields you set, with the rest left empty.

<!-- generated: headless-HeadlessContact -->

```ts
export type HeadlessContact = {
  name?: string;
  email?: Array<string>;
  tel?: Array<string>;
  address?: Array<{
    city?: string;
    country?: string;
    dependentLocality?: string;
    organization?: string;
    phone?: string;
    postalCode?: string;
    recipient?: string;
    region?: string;
    sortingCode?: string;
    addressLine?: Array<string>;
  }>;
  icon?: Array<Blob>;
};
```

<!-- end generated -->

### HeadlessContacts

`app.contacts` stands in for the contact picker in a headless test. When the app calls `navigator.contacts.select()`, `isOpen` becomes `true` and `request` holds what the app asked for.

Use `choose(contacts)` to pass contacts to the app. `cancel()` simulates the user closing the picker, so `select()` resolves with an empty list. `fail()` makes `select()` reject as it would if the picker couldn't open.

<!-- generated: headless-HeadlessContacts -->

```ts
export interface HeadlessContacts {
  request: {
    isMultiple: boolean;
    hasNames: boolean;
    hasEmails: boolean;
    hasNumbers: boolean;
    hasAddresses: boolean;
    hasIcons: boolean;
  } | null;
  readonly isOpen: boolean;
  choose(contacts: Array<HeadlessContact>): void;
  cancel(): void;
  fail(): void;
  stubs(): Record<string, (...args: Array<never>) => unknown>;
}
```

<!-- end generated -->

### HeadlessCrash

Each crash in `app.crashReports.crashes` records the `reason`, whether the app was `visible`, the page's `url`, the crash report `data`, and the `time` of the crash in milliseconds since the epoch.

`trace` is the Hermes sampling-profiler trace the host sampled from JavaScript when the app stopped responding, or an empty string.

<!-- generated: headless-HeadlessCrash -->

```ts
export type HeadlessCrash = {
  reason: "" | "oom" | "unresponsive";
  visible: boolean;
  url: string;
  data: string;
  time: number;
  trace: string;
};
```

<!-- end generated -->

### HeadlessCrashReports

`app.crashReports` stands in for the crash records the host keeps between launches. `url` and `data` hold what the page last wrote for a crash report.

Use `crash()` to record a crash in the current session. You can specify `reason`, `visible`, and `trace`. `crashes` lists the crashes the page hasn't taken yet.

After its next startup, the page sends the report to the endpoint in the `reportingEndpoints` launch option. If the `documentPolicy` launch option includes `include-js-call-stacks-in-crash-reports`, an `unresponsive` report includes the stack from the trace.

<!-- generated: headless-HeadlessCrashReports -->

```ts
export interface HeadlessCrashReports {
  url;
  data;
  readonly crashes: Array<HeadlessCrash>;
  crash(options?: {
    reason?: HeadlessCrash["reason"];
    visible?: boolean;
    trace?: string;
  }): void;
  stubs(): Record<string, (...args: Array<never>) => unknown>;
}
```

<!-- end generated -->

### HeadlessCredentials

`app.credentials` stands in for the passkey provider and the SMS inbox in a headless test.

It creates and uses ES256 passkeys in memory, the way Chromium's virtual authenticator does, so `navigator.credentials.create()` and `get()` work without a device. `passkeys` lists the stored passkeys. Set `isAvailable` to `false` to make `PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()` resolve with `false`.

For one-time codes, `isWaitingForSms` is `true` while a `get()` request with `otp` waits for a message. Use `sms(message)` to deliver an SMS the user agreed to share or `declineSms()` to decline one. Set `hasSmsBackend` to `false` to make those requests fail as they would on a phone without Google Play services.

With the `android` profile, `google` handles FedCM requests whose only provider is Google, the way Credential Manager does. It receives the client ID, the nonce, and the two Sign in with Google options and resolves with the ID token. By default, it rejects as it would if the phone had no Google account.

<!-- generated: headless-HeadlessCredentials -->

```ts
export interface HeadlessCredentials {
  isAvailable;
  hasSmsBackend;
  google: (request: {
    clientId: string;
    nonce: string;
    isAutoSelect: boolean;
    isAuthorizedOnly: boolean;
  }) => Promise<string>;
  readonly isWaitingForSms: boolean;
  sms(message: string): void;
  declineSms(): void;
  readonly passkeys: Array<{
    id: string;
    rpId: string;
    userId: string;
    isDiscoverable: boolean;
  }>;
  stubs(): Record<string, (...args: Array<never>) => unknown>;
}
```

<!-- end generated -->

### HeadlessIdentity

`app.identity` stands in for the FedCM account chooser and the provider's sign-in web view in a headless test. `sheets` lists every chooser the app showed, and `answer` determines how the user responds to each one.

`signIn` simulates the provider's sign-in page. It receives the `login_url` or `continue_on` URL and resolves with the login status and token the page reported. `signIns` lists the URLs it opened.

<!-- generated: headless-HeadlessIdentity -->

```ts
export interface HeadlessIdentity {
  readonly sheets: Array<HeadlessIdentitySheet>;
  readonly signIns: Array<string>;
  answer: (sheet: HeadlessIdentitySheet) => HeadlessIdentityAnswer;
  signIn: (url: string) => Promise<{ status?: string; token?: string }>;
  stubs(): Record<string, (...args: Array<never>) => unknown>;
}
```

<!-- end generated -->

### HeadlessIdentityAnswer

The user's response to a FedCM account chooser. `{ select: n }` picks the account at index `n`, and `"continue"` opens the provider's sign-in page. `"dismiss"` closes the chooser, while `"wait"` leaves it open so the test can abort the request.

<!-- generated: headless-HeadlessIdentityAnswer -->

```ts
export type HeadlessIdentityAnswer =
  | "dismiss"
  | "continue"
  | "wait"
  | { select: number };
```

<!-- end generated -->

### HeadlessIdentitySheet

The FedCM account chooser as the app displayed it. It includes the title, accounts, button and disclosure text, the message and button for signed-out users, and the provider's branding colors.

<!-- generated: headless-HeadlessIdentitySheet -->

```ts
export type HeadlessIdentitySheet = {
  title: string;
  accounts: Array<{ name: string; email: string; picture: string }>;
  button: string;
  disclosure: string;
  message: string;
  login: string;
  background: string;
  color: string;
};
```

<!-- end generated -->

### HeadlessGamepad

The gamepad that `app.gamepads.connect()` plugs in. Each field is optional; by default, it is a standard gamepad with 17 buttons, four axes at rest, and a dual-rumble actuator.

<!-- generated: headless-HeadlessGamepad -->

```ts
export type HeadlessGamepad = {
  id?: string;
  isStandard?: boolean;
  axes?: Array<number>;
  buttons?: number;
  vibration?: "none" | "dual-rumble" | "trigger-rumble";
};
```

<!-- end generated -->

### HeadlessGamepads

`app.gamepads` stands in for the controllers connected to the device during a headless test. `connect()` returns the new gamepad's index. Use `press()`, `move()`, and `disconnect()` to change the gamepad's state.

As in Chromium, `navigator.getGamepads()` reports no gamepads until a button is pressed or an axis moves past half its range. `isActive` tells you whether the app is reading gamepads, and `vibrations` lists every vibration the app requested.

<!-- generated: headless-HeadlessGamepads -->

```ts
export interface HeadlessGamepads {
  isActive;
  readonly vibrations: Array<{
    index: number;
    strong: number;
    weak: number;
    leftTrigger: number;
    rightTrigger: number;
  }>;
  connect(gamepad?: HeadlessGamepad): number;
  disconnect(index: number): void;
  press(index: number, button: number, value?: number): void;
  move(index: number, axis: number, value: number): void;
  stubs(): Record<string, (...args: Array<never>) => unknown>;
}
```

<!-- end generated -->

### HeadlessData

Holds the IndexedDB databases and Cache Storage for the `data` option. To reuse data from an earlier launch, pass the same instance to a second `launch`.

Specify a `path` to store the data in a SQLite file instead of in memory. `close()` closes the file.

<!-- generated: headless-HeadlessData -->

```ts
export class HeadlessData {
  constructor(path?: string);
  close(): void;
}
```

<!-- end generated -->

### HeadlessDevice

`app.device` stands in for the device in a headless test. It records vibration patterns, whether a wake lock keeps the screen on, the orientation lock, and the app badge (a count, or `"flag"` after `setAppBadge()` with no number). It also changes the battery and network readings the app sees.

<!-- generated: headless-HeadlessDevice -->

```ts
export interface HeadlessDevice {
  readonly vibrations: Array<Array<number>>;
  isAwake;
  fullscreen: "off" | "hidden" | "navigation";
  locked: string | null;
  badge: number | "flag";
  battery: HeadlessBattery;
  network: HeadlessNetwork;
  setBattery(changes: Partial<HeadlessBattery>): void;
  setNetwork(changes: Partial<HeadlessNetwork>): void;
  stubs(): Record<string, (...args: Array<never>) => unknown>;
}
```

<!-- end generated -->

### HeadlessFrame

For an `<iframe>`, `natives.frame(element)` returns a frame that stands in for the page inside it because nothing loads in the headless host.

`url` and `attributes` describe the frame. `loads` counts its loads, `policies` lists the content security policies its pages are held to, `sandbox` is the sandbox its current page loaded with, and `messages` holds what the app posted to it.

From the frame, use `reply(data, origin)` to post a message to the app or `open(url)` to open a new window.

<!-- generated: headless-HeadlessFrame -->

```ts
export type HeadlessFrame = {
  readonly url: string;
  readonly attributes: Map<string, string>;
  readonly messages: Array<{ data: unknown; targetOrigin: string }>;
  readonly policies: Array<string>;
  readonly sandbox: string | null;
  readonly loads: number;
  readonly origin: string;
  reply: (data: unknown, origin?: string) => void;
  open: (url: string) => void;
};
```

<!-- end generated -->

### HeadlessExtensionStorage

`app.extensionStorage` stands in for the storage the app shares with its extensions. `values` holds what the app stored. For each `reloadWidgets()` call, `reloads` lists the widget kind the app specified, or an empty string for all widgets.

<!-- generated: headless-HeadlessExtensionStorage -->

```ts
export interface HeadlessExtensionStorage {
  readonly values;
  readonly reloads: Array<string>;
  stubs(): Record<string, (...args: Array<never>) => unknown>;
}
```

<!-- end generated -->

### HeadlessHaptics

`app.haptics` records the haptic feedback the app plays in a headless test. `played` lists the effects in order (for example, `"impact medium"`, `"notification error"`, or `"selection"`).

<!-- generated: headless-HeadlessHaptics -->

```ts
export interface HeadlessHaptics {
  readonly played: Array<string>;
  stubs(): Record<string, (...args: Array<never>) => unknown>;
}
```

<!-- end generated -->

### HeadlessGeolocation

`app.geolocation` stands in for the device's location in a headless test. Once the app starts watching, it receives `position`. `move(position)` updates the position and reports it again. `fail(message)` sends a `POSITION_UNAVAILABLE` error.

`isRunning` tells you whether the app is watching, and `isHighAccuracy` tells you whether it requested high accuracy.

The app receives a position only after you grant the `geolocation` permission through `app.permissions`.

<!-- generated: headless-HeadlessGeolocation -->

```ts
export interface HeadlessGeolocation {
  position: HeadlessPosition | null;
  isRunning;
  isHighAccuracy;
  move(position: HeadlessPosition): void;
  fail(message: string, isDenied?: boolean): void;
  stubs(): Record<string, (...args: Array<never>) => unknown>;
}
```

<!-- end generated -->

### HeadlessAppleSignIn

`app.appleSignIn` stands in for the iOS Sign in with Apple sheet in a headless test with the `ios` profile. `request` holds the scopes, state, and nonce of the open request. `approve()` completes it with the fields you give, `cancel()` rejects it with an `AbortError`, and `fail()` rejects it with a `NotAllowedError`.

<!-- generated: headless-HeadlessAppleSignIn -->

```ts
export interface HeadlessAppleSignIn {
  request: { scopes: Array<string>; state: string; nonce: string } | null;
  approve(
    record?: Partial<{
      code: string;
      idToken: string;
      state: string;
      email: string;
      givenName: string;
      familyName: string;
    }>,
  ): void;
  cancel(): void;
  fail(message: string): void;
  stubs(): Record<string, (...args: Array<never>) => unknown>;
}
```

<!-- end generated -->

### HeadlessAppReview

`app.appReview` stands in for the store's review prompt in a headless test. `requests` counts the times the app asked for a review. To test a device where the store can't show the prompt, set `available` to `false`.

<!-- generated: headless-HeadlessAppReview -->

```ts
export interface HeadlessAppReview {
  available;
  requests;
  stubs(): Record<string, (...args: Array<never>) => unknown>;
}
```

<!-- end generated -->

### HeadlessAuth

`app.auth` stands in for the system's sign-in browser in a headless test. Each sign-in the app starts appears in `sessions`.

The browser follows the provider's HTTP redirects until it reaches the redirect URL. A local OAuth or OpenID Connect server that approves the request immediately therefore completes sign-in automatically.

To stop at the provider's page instead, set `followsRedirects` to `false`. Then call `finish()` with the redirect URL or `cancel()` on the session.

`scheme` is the URL scheme the app reports for redirects back to it. On a device, the scheme is `<app id>.auth`.

<!-- generated: headless-HeadlessAuth -->

```ts
export interface HeadlessAuth {
  readonly sessions: Array<HeadlessAuthSession>;
  followsRedirects;
  scheme;
  stubs(): Record<string, (...args: Array<never>) => unknown>;
}
```

<!-- end generated -->

### HeadlessAuthSession

A sign-in session in `app.auth.sessions`. `url` is the page the app opened, and `callback` is the redirect that ends the sign-in. `visited` lists the URLs the browser loaded. `state` is `"pending"`, `"done"`, or `"canceled"`.

<!-- generated: headless-HeadlessAuthSession -->

```ts
export type HeadlessAuthSession = {
  readonly url: string;
  readonly callback: string;
  readonly visited: Array<string>;
  state: "pending" | "done" | "canceled";
  finish: (url: string) => void;
  cancel: () => void;
};
```

<!-- end generated -->

### HeadlessLaunch

Use `app.launches` to simulate the system launching the app with a share or a file in a headless test.

`file()` writes a file to the folder where the host keeps launched files and returns the file. `record()` builds a launch record for a URL with files and, for a share, the share's title, text, and share target.

To test a cold launch, push a record onto `pending` before the app starts. To test a warm `focus-existing` launch, pass the record to `focus()` to deliver it to the running page.

<!-- generated: headless-HeadlessLaunch -->

```ts
export interface HeadlessLaunch {
  readonly pending: Array<HeadlessLaunchRecord>;
  file(
    name: string,
    type: string,
    contents: string | Uint8Array,
  ): HeadlessLaunchFile;
  record(
    url: string,
    options?: {
      files?: Array<HeadlessLaunchFile>;
      share?: { title?: string; text?: string; target: object } | null;
      isLink?: boolean;
    },
  ): HeadlessLaunchRecord;
  focus(record: HeadlessLaunchRecord): void;
  stubs(): Record<string, (...args: Array<never>) => unknown>;
}
```

<!-- end generated -->

### HeadlessLaunchFile

A launched file that `app.launches.file()` returns. `path` is where the host stored it (relative to the launch folder).

<!-- generated: headless-HeadlessLaunchFile -->

```ts
export type HeadlessLaunchFile = { path: string; name: string; type: string };
```

<!-- end generated -->

### HeadlessLaunchRecord

A launch record built by `app.launches.record()`. `files` lists the launched files, and `target` holds the share target as JSON. `isShare` is `true` for a share.

<!-- generated: headless-HeadlessLaunchRecord -->

```ts
export type HeadlessLaunchRecord = {
  url: string;
  isShare: boolean;
  isLink: boolean;
  title: string;
  text: string;
  files: Array<HeadlessLaunchFile>;
  target: string;
};
```

<!-- end generated -->

### HeadlessDigitalGoods

`app.digitalGoods` stands in for the store in a headless test. Put the items for sale in `items`. To test the App Store, set `provider` to `"https://apps.apple.com/billing"`. To simulate a store failure, set `failure` to a result name such as `"clientAppUnavailable"`.

When the app shows a `PaymentRequest`, `isOpen` becomes `true` and `request` holds the item and options the app requested.

`approve()` completes the purchase and returns its token, which then appears in `owned` and `history`. `cancel()` simulates the user closing the sheet, so `show()` rejects with `AbortError`.

<!-- generated: headless-HeadlessDigitalGoods -->

```ts
export interface HeadlessDigitalGoods {
  provider;
  isAvailable;
  failure: string | null;
  items: Array<HeadlessItem>;
  readonly owned: Array<{ itemId: string; purchaseToken: string }>;
  readonly history: Array<{ itemId: string; purchaseToken: string }>;
  request: {
    itemId: string;
    oldItemId: string | null;
    oldPurchaseToken: string | null;
    replacementMode: string | null;
    accountId: string | null;
    profileId: string | null;
  } | null;
  readonly isOpen: boolean;
  approve(): string;
  cancel(): void;
  stubs(): Record<string, (...args: Array<never>) => unknown>;
}
```

<!-- end generated -->

### HeadlessItem

For an item for sale in `app.digitalGoods.items`, `getDetails()` returns every optional field you set and omits any you leave unset.

<!-- generated: headless-HeadlessItem -->

```ts
export type HeadlessItem = {
  itemId: string;
  title: string;
  price: { currency: string; value: string };
  type?: "product" | "subscription";
  description?: string;
  subscriptionPeriod?: string;
  freeTrialPeriod?: string;
  introductoryPrice?: { currency: string; value: string };
  introductoryPricePeriod?: string;
  introductoryPriceCycles?: number;
  iconURLs?: Array<string>;
};
```

<!-- end generated -->

### HeadlessAudioSession

`app.audioSession` stands in for the system's audio session in a headless test. `types` lists, in order, each type that the app applied through `navigator.audioSession.type`. Use `interrupt()` to interrupt the session the way a phone call does. To end the interruption, use `resume()`.

<!-- generated: headless-HeadlessAudioSession -->

```ts
export interface HeadlessAudioSession {
  readonly types: Array<string>;
  interrupt(): void;
  resume(): void;
  stubs(): Record<string, (...args: Array<never>) => unknown>;
}
```

<!-- end generated -->

### HeadlessAudioSessionState

The state of the system's audio session that `app.audioSession` reports to the app: `inactive`, `active`, or `interrupted`.

<!-- generated: headless-HeadlessAudioSessionState -->

```ts
export type HeadlessAudioSessionState = "inactive" | "active" | "interrupted";
```

<!-- end generated -->

### HeadlessMediaSession

`app.mediaSession` stands in for the system's media controls on the lock screen and in the notification shade in a headless test. `states` lists the updates the app sends while audible media plays, in the order it sends them.

`act(command)` simulates a user pressing a control. For example, `act({ action: "nexttrack", seekTime: 0, seekOffset: 0 })` runs the `nexttrack` handler the app registered with `navigator.mediaSession.setActionHandler()`.

<!-- generated: headless-HeadlessMediaSession -->

```ts
export interface HeadlessMediaSession {
  readonly states: Array<HeadlessMediaSessionState>;
  act(command: HeadlessMediaSessionCommand): void;
  stubs(): Record<string, (...args: Array<never>) => unknown>;
}
```

<!-- end generated -->

### HeadlessNotification

A notification the app showed through `registration.showNotification()`, as the system received it. Use `id` to identify the notification in `click()` and `dismiss()`. `key` is the tag used to replace an earlier notification. `buttons` holds the actions the system shows, up to `Notification.maxActions`.

<!-- generated: headless-HeadlessNotification -->

```ts
export type HeadlessNotification = {
  id: string;
  key: string;
  title: string;
  body: string;
  isSilent: boolean;
  isRenotify: boolean;
  icon: string;
  image: string;
  badge: string;
  vibrate: Array<number>;
  buttons: Array<{ action: string; title: string; icon: string }>;
  timestamp: number;
  showAt: number;
  record: string;
};
```

<!-- end generated -->

### HeadlessNotifications

`app.notifications` stands in for the system's notification center in a headless test. Before the app can show a notification, grant the `notifications` permission through `app.permissions`.

`shown` lists the notifications on screen, oldest first. `scheduled` lists notifications waiting for their `showTrigger` time. Once that time has passed, call `trigger()` to move all due notifications into `shown`.

`click(id, action)` taps the notification or, if `action` names a button, that button. The app's service worker receives a `notificationclick` event. `dismiss(id)` swipes the notification away and sends the worker a `notificationclose` event.

<!-- generated: headless-HeadlessNotifications -->

```ts
export interface HeadlessNotifications {
  readonly shown: Array<HeadlessNotification>;
  readonly scheduled: Array<HeadlessNotification>;
  permission;
  click(id: string, action?: string): void;
  trigger(now?: number): void;
  dismiss(id: string): void;
  stubs(): Record<string, (...args: Array<never>) => unknown>;
}
```

<!-- end generated -->

### HeadlessBackgroundFetch

`app.backgroundFetch` stands in for the system's download service in a headless test. When a page calls `registration.backgroundFetch.fetch()`, the service uses Node's `fetch` to download the requests one at a time. The page and service worker receive the same progress updates and events as on a device.

`jobs` lists the background fetches the app still keeps, with the title and icon the system shows for each. `click(key)` taps a fetch's download notification and sends the service worker a `backgroundfetchclick` event.

<!-- generated: headless-HeadlessBackgroundFetch -->

```ts
export interface HeadlessBackgroundFetch {
  readonly jobs: Array<HeadlessBackgroundFetchJob>;
  click(key: string): void;
  stubs(): Record<string, (...args: Array<never>) => unknown>;
}
```

<!-- end generated -->

### HeadlessBackgroundFetchJob

A background fetch as the system sees it. It includes the `key`, `downloadTotal`, requests, and the `title` and `icon` shown in the notification. A worker can change the title and icon with `updateUI()`.

<!-- generated: headless-HeadlessBackgroundFetchJob -->

```ts
export type HeadlessBackgroundFetchJob = {
  key: string;
  title: string;
  icon: string;
  downloadTotal: number;
  requests: Array<{
    url: string;
    method: string;
    headers: Array<Array<string>>;
    body: ArrayBuffer | null;
  }>;
};
```

<!-- end generated -->

### HeadlessPush

`app.push` stands in for the push service in a headless test. When a page subscribes through `pushManager.subscribe()`, the subscription's endpoint starts with `headless:push`. `isRegistered` tells you whether the app has a registration with the push service. Set `isAvailable` to `false` to make `subscribe()` fail as it would on a device with no push service linked.

To send a push message, pass the result of `subscription.toJSON()` as the first argument to `send(subscription, data)`. The method encrypts `data` for that subscription as a push server would (RFC 8291, `aes128gcm`), delivers it, and resolves once the service worker's `push` event has finished. If you omit `data`, the event's `data` is `null`.

<!-- generated: headless-HeadlessPush -->

```ts
export interface HeadlessPush {
  isAvailable;
  isRegistered;
  send(
    subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
    data?: string | Uint8Array,
  ): Promise<void>;
  deliver(subscription: string, payload: string): Promise<void>;
  stubs(): Record<string, (...args: Array<never>) => unknown>;
}
```

<!-- end generated -->

### HeadlessMediaSessionCommand

The control that `app.mediaSession.act()` presses. `seekTime` applies to `seekto`, and `seekOffset` applies to `seekbackward` and `seekforward`.

<!-- generated: headless-HeadlessMediaSessionCommand -->

```ts
export type HeadlessMediaSessionCommand = {
  action: string;
  seekTime: number;
  seekOffset: number;
};
```

<!-- end generated -->

### HeadlessMediaSessionState

An update the app sent to the system's media controls. It reports whether the session is active and playing and includes the session's metadata and artwork, the actions the app handles, and the playback position.

<!-- generated: headless-HeadlessMediaSessionState -->

```ts
export type HeadlessMediaSessionState = {
  isActive: boolean;
  isPlaying: boolean;
  title: string;
  artist: string;
  album: string;
  artwork: Array<{ src: string; sizes: string; type: string }>;
  actions: Array<string>;
  duration: number;
  position: number;
  rate: number;
};
```

<!-- end generated -->

### HeadlessMenuEntry

A native menu entry reported by `surfaces()` in `items`.

<!-- generated: headless-HeadlessMenuEntry -->

```ts
export type HeadlessMenuEntry =
  | {
      kind: "section";
      title?: string | undefined;
      children: Array<HeadlessMenuEntry>;
    }
  | {
      kind: "item" | "checkbox" | "radio";
      id: string;
      title: string;
      disabled?: boolean;
      destructive?: boolean;
      checked?: boolean;
      shortcut?: string;
      icon?: Element;
    }
  | {
      kind: "submenu";
      id: string;
      title: string;
      disabled?: boolean;
      icon?: Element;
      children: Array<HeadlessMenuEntry>;
    };
```

<!-- end generated -->

### HeadlessNetwork

The raw network reading that `app.device` gives `navigator.connection`, which rounds `rtt` and `downlink` the way Chromium does.

<!-- generated: headless-HeadlessNetwork -->

```ts
export type HeadlessNetwork = {
  type: string;
  rtt: number;
  downlink: number;
  downlinkMax: number;
  saveData: boolean;
};
```

<!-- end generated -->

### HeadlessNativeTools

In `natives`, `log` records every call to a native module or view. `isObserved(name, event)` tells you whether anything listens for a module's event. `emit(target, type, detail)` sends an event to a view or to every user of a module and returns what the handler returned.

`view(name)` returns a mounted native view. Headless views have no size, so use `resize(view, width, height)` to give a view the natural size a device would report. `frame(element)` returns the frame of an `<iframe>`.

<!-- generated: headless-HeadlessNativeTools -->

```ts
export type HeadlessNativeTools = {
  readonly log: Array<HeadlessCall>;
  view: (name: string) => HeadlessView;
  emit: (
    target: string | HeadlessView | object,
    type: string,
    detail?: unknown,
  ) => unknown;
  isObserved: (target: string | object, event: string) => boolean;
  resize: (view: HeadlessView, width: number, height: number) => void;
  frame: (target: Element) => HeadlessFrame;
};
```

<!-- end generated -->

### HeadlessOptions

Options for `launch`. `viewport` describes the screen. `prerendering` starts the app as a prerendered page. The page stays hidden until the test calls `activate()` on the harness, simulating navigation to the page.

The `localStorage` option backs `localStorage` so a test can start with saved data and read what the app wrote. `data` backs IndexedDB and Cache Storage.

The harness doesn't download images. Use `images` to give each `src` a natural size, or `null` for an image that fails to load.

`cssImages` supplies the bytes of each image CSS requests by URL, such as a `shape-outside` image. Return `undefined` while the image is loading and `null` if it fails. The harness asks again on every `settle`.

`modules` and `views` hold stubs that answer calls to native modules and views.

<!-- generated: headless-HeadlessOptions -->

```ts
export type HeadlessOptions = {
  url?: string;
  viewport?: HeadlessViewport;
  profile?: "android" | "ios";
  localStorage?: Map<string, string>;
  data?: HeadlessData;
  images?: (src: string) => [width: number, height: number] | null;
  cssImages?: (url: string) => Uint8Array | null | undefined;
  modules?: Record<string, HeadlessStub>;
  views?: Record<string, HeadlessStub>;
  crossOriginIsolated?: boolean;
  contentSecurityPolicy?: string;
  contentSecurityPolicyReportOnly?: string;
  reportingEndpoints?: string;
  documentPolicy?: string;
  prerendering?: boolean;
};
```

<!-- end generated -->

### HeadlessPermissions

`app.permissions` answers the app's permission checks and requests in a headless test.

<!-- generated: headless-HeadlessPermissions -->

```ts
export interface HeadlessPermissions {
  readonly prompted: Array<string>;
  settingsOpened;
  changed: ((name: string | null) => void) | null;
  set(name: string, state: "granted" | "denied" | "prompt"): void;
  state(
    name: string,
    fallback: "granted" | "denied" | "prompt",
  ): "granted" | "denied" | "prompt";
  request(
    name: string,
    fallback: "granted" | "denied" | "prompt",
  ): "granted" | "denied" | "prompt";
  openSettings(): void;
}
```

<!-- end generated -->

### HeadlessPosition

The position that `app.geolocation` reports, with values in degrees, meters, and meters per second. If you don't set them, `accuracy` is 20 and `timestamp` is the time of the report.

<!-- generated: headless-HeadlessPosition -->

```ts
export type HeadlessPosition = {
  latitude: number;
  longitude: number;
  altitude?: number | null;
  accuracy?: number;
  altitudeAccuracy?: number | null;
  heading?: number | null;
  speed?: number | null;
  timestamp?: number;
};
```

<!-- end generated -->

### HeadlessRect

A box in `px`, relative to the top left of the page.

<!-- generated: headless-HeadlessRect -->

```ts
export type HeadlessRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};
```

<!-- end generated -->

### HeadlessSecureStorage

`app.secureStorage` stands in for the keychain and the keystore in a headless test. `isProtected(key)` tells you whether a value requires authentication. `prompts` lists the prompt for each read that required authentication.

Set `canAuthenticate` to `false` to simulate a device without biometrics. Set `authentication` to `"cancel"` to simulate the user canceling the prompt. `changeEnrollment()` drops protected values, as a phone does when the user adds a fingerprint.

<!-- generated: headless-HeadlessSecureStorage -->

```ts
export interface HeadlessSecureStorage {
  canAuthenticate;
  authentication: "allow" | "cancel";
  readonly prompts: Array<string>;
  isProtected(key: string): boolean;
  changeEnrollment(): void;
  stubs(): Record<string, (...args: Array<never>) => unknown>;
}
```

<!-- end generated -->

### HeadlessSensorKind

A motion sensor that `app.sensors` can stand in for.

<!-- generated: headless-HeadlessSensorKind -->

```ts
export type HeadlessSensorKind =
  | "accelerometer"
  | "linear-acceleration"
  | "gravity"
  | "gyroscope"
  | "absolute-orientation"
  | "relative-orientation";
```

<!-- end generated -->

### HeadlessSensors

`app.sensors` stands in for motion sensors in a headless test. A sensor is unavailable until you add its kind to `available`. `running` maps each sensor the app started to the frequency it requested.

Use `sample(kind, values)` to send a reading from a running sensor. Pass `[x, y, z]` for acceleration in m/s² or rotation in rad/s, or `[x, y, z, w]` for an orientation quaternion.

<!-- generated: headless-HeadlessSensors -->

```ts
export interface HeadlessSensors {
  readonly available;
  readonly running;
  sample(
    kind:
      | "accelerometer"
      | "linear-acceleration"
      | "gravity"
      | "gyroscope"
      | "absolute-orientation"
      | "relative-orientation",
    values: Array<number>,
  ): void;
  stubs(): Record<string, (...args: Array<never>) => unknown>;
}
```

<!-- end generated -->

### HeadlessSpeech

`app.speech` stands in for the platform's speech synthesizer and speech recognizer in a headless test.

`voices` holds the voices that `speechSynthesis.getVoices()` returns. `setVoices(voices)` replaces them and fires `voiceschanged`.

`spoken` records every utterance the app sent to the synthesizer, and `current` is the utterance being spoken. `word(charIndex, charLength)` fires a word boundary on the current utterance. `finish()` ends the utterance, and `fail()` ends it with an error.

For speech recognition, microphone permission comes from `app.permissions`. `availability` maps each language to its on-device status. A language not in the map is `unavailable`.

`listening` is the active recognition request. `hear(stage, error)` reports a stage of the request, such as `soundstart`, and `recognize(results)` sends results.

<!-- generated: headless-HeadlessSpeech -->

```ts
export interface HeadlessSpeech {
  voices: Array<{
    voiceURI: string;
    name: string;
    lang: string;
    isLocal: boolean;
    isDefault: boolean;
  }>;
  readonly spoken: Array<{
    id: number;
    text: string;
    lang: string;
    voiceURI: string;
    volume: number;
    rate: number;
    pitch: number;
  }>;
  current: {
    id: number;
    text: string;
    lang: string;
    voiceURI: string;
    volume: number;
    rate: number;
    pitch: number;
  } | null;
  isPaused;
  readonly listened: Array<{
    id: number;
    lang: string;
    isContinuous: boolean;
    hasInterimResults: boolean;
    maxAlternatives: number;
    isLocal: boolean;
    hasPunctuation: boolean;
    quality: "command" | "dictation" | "conversation";
    phrases: Array<{ phrase: string; boost: number }>;
  }>;
  listening: {
    id: number;
    lang: string;
    isContinuous: boolean;
    hasInterimResults: boolean;
    maxAlternatives: number;
    isLocal: boolean;
    hasPunctuation: boolean;
    quality: "command" | "dictation" | "conversation";
    phrases: Array<{ phrase: string; boost: number }>;
  } | null;
  availability: Record<string, string>;
  setVoices(
    voices: Array<{
      voiceURI: string;
      name: string;
      lang: string;
      isLocal: boolean;
      isDefault: boolean;
    }>,
  ): void;
  word(charIndex: number, charLength: number): void;
  finish(): void;
  fail(): void;
  hear(
    stage:
      | "start"
      | "audiostart"
      | "soundstart"
      | "soundend"
      | "audioend"
      | "result"
      | "error"
      | "end",
    error?: string,
  ): void;
  recognize(
    results: Array<{
      isFinal: boolean;
      alternatives: Array<{ transcript: string; confidence: number }>;
    }>,
  ): void;
  speechStubs(): Record<string, (...args: Array<never>) => unknown>;
  recognitionStubs(): Record<string, (...args: Array<never>) => unknown>;
}
```

<!-- end generated -->

### HeadlessStart

The function that `launch` calls to start the app.

<!-- generated: headless-HeadlessStart -->

```ts
export type HeadlessStart = (body: HTMLElement) => unknown;
```

<!-- end generated -->

### HeadlessStub

Functions that answer calls to a native module or view (by function name), and classes that stand in for a module's native classes (by class name).

<!-- generated: headless-HeadlessStub -->

```ts
export type HeadlessStub = Record<
  string,
  ((...args: Array<never>) => unknown) | (new (...args: Array<never>) => object)
>;
```

<!-- end generated -->

### HeadlessSurface

A native surface the app has presented. Its `name` is `sheet`, `dialog`, `alert`, `popover`, or `menu`. `props` holds what the native view received. For a menu, `items` holds the menu entries.

<!-- generated: headless-HeadlessSurface -->

```ts
export type HeadlessSurface = {
  readonly name: string;
  readonly props: Record<string, unknown>;
  readonly phase: "idle" | "presenting" | "presented" | "dismissing";
  readonly items: Array<HeadlessMenuEntry> | null;
};
```

<!-- end generated -->

### HeadlessView

A mounted native view has its `name`, the `element` it's attached to, and its current `props`.

<!-- generated: headless-HeadlessView -->

```ts
export type HeadlessView = {
  readonly name: string;
  readonly element: HTMLElement;
  readonly props: Record<string, unknown>;
};
```

<!-- end generated -->

### HeadlessViewContext

The value of `this` in a view's method stub. It provides the view's current `props` and an `emit` method that fires one of the view's events and returns what the app's handler returned.

<!-- generated: headless-HeadlessViewContext -->

```ts
export type HeadlessViewContext = {
  readonly props: Record<string, unknown>;
  emit: (type: string, detail?: unknown) => unknown;
};
```

<!-- end generated -->

### HeadlessViewport

The screen size in `px` (390 by 844 by default) and the device pixel ratio (`scale`, 3 by default). The viewport also includes the safe-area insets, text size (`fontScale`), dark mode, reduced motion, increased contrast (`moreContrast`), and reduced transparency.

<!-- generated: headless-HeadlessViewport -->

```ts
export type HeadlessViewport = {
  width: number;
  height: number;
  fontScale?: number;
  dark?: boolean;
  safeArea?: [top: number, right: number, bottom: number, left: number];
  reducedMotion?: boolean;
  moreContrast?: boolean;
  reducedTransparency?: boolean;
  invertedColors?: boolean;
  highDynamicRange?: boolean;
  anyHover?: boolean;
  anyFinePointer?: boolean;
  scale?: number;
};
```

<!-- end generated -->
