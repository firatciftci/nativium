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

When you call a method on the harness that `launch` returns, the app settles before the method returns.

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
- `find(isMatch)` returns the first element that matches, `byText(text)` the first element whose trimmed text is `text`, and `byTag(tag)` the first element with that tag (each throws when nothing matches). `elements()` iterates over every element
- `text(element)` returns the text of an element, or of the whole page without one
- `rect(element)` returns the border box of an element, `rects(element)` one box per fragment (one per line for an inline element), and `textRects(element)` one box per line of its own text
- `style(element, property)` returns a computed value, serialized as `getComputedStyle` would
- Use `tap(element)` to fire the whole tap sequence from `pointerdown` to `click`, `longPress(element)` to open the context menu of an element, and `drag(element, path)` to move a touch along a path
- `type(element, text)` types into a text field, where `\n` presses the return key
- `compose(element, text, marked)` composes text in a text field the way a Japanese, Chinese, or Korean keyboard does, where each `marked` string replaces the marked text in turn, and then `text` commits the composition
- `press(element, key)` fires the `keydown` and `keyup` of a key, and returns `false` when a listener prevented its default action
- Use `keyboard(inset)` to show the on-screen keyboard at that height, and `keyboard(0)` to hide it
- Use `focused()` to return the focused element, `tab(isBackward)` to move focus as the Tab key would and return whether it moved, and `blur()` to remove focus
- `scroll(element, x, y)` scrolls a container to an offset
- `tapAt(x, y, surface)` hit-tests a point through the core, inside `surface` when you pass one, and taps and returns the element there
- `surfaces()` lists the native sheets, dialogs, alerts, popovers, and menus that `@nativium/ui` has presented. `dismiss(reason)` dismisses the topmost one, as a tap outside it or the Escape key would, and returns whether it agreed to close. `select(title)` picks the item with that title in the topmost menu
- `a11y()` returns the accessibility tree, with `focusOrder()` listing the elements in the order that Tab reaches them
- `act(target, action, value)` performs an accessibility action on an element or an accessibility node, as a screen reader would, and returns whether the app handled it
- `prefer(changes)` changes the viewport and the user's preferences, and fires the events that a device would
- `destroy()` unmounts the app and destroys its native views

### HeadlessAction

The actions that `act` performs: the accessibility actions, plus `escape`, which is the gesture that dismisses with a screen reader.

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

A node of the accessibility tree. `role` is the ARIA role, with `kind` the native control that the hosts present the node as. `rect` is relative to the page, or to the surface for a node inside a native surface (`surface` marks the root of one).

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

An entry of `natives.log`: a call from the app to a native module or view.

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

`app.contacts` stands in for the contact picker in a headless test. When the app calls `navigator.contacts.select()`, `isOpen` turns `true` and `request` holds what the app asked for. `choose(contacts)` hands contacts to the app, `cancel()` closes the picker the way a user does (so `select()` resolves with an empty list), and `fail()` makes `select()` reject the way it does when the picker can't open.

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

A crash in `app.crashReports.crashes` has the `reason`. Its other details are whether the app was `visible`, the page's `url`, the crash report `data`, the `time` of the crash (in milliseconds since the epoch), and the `trace` that the host sampled from JavaScript when the app stopped responding (a Hermes sampling-profiler trace, or an empty string).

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

`app.crashReports` stands in for the crash records that the host keeps between launches. `url` and `data` hold what the page last wrote for a crash report. `crash()` records a crash of the current session (with an optional `reason`, `visible`, and `trace`). After its next startup, the page sends it to the endpoint in the `reportingEndpoints` launch option. When the `documentPolicy` launch option includes `include-js-call-stacks-in-crash-reports`, an `unresponsive` report carries the trace's stack. `crashes` lists the crashes that the page hasn't taken yet.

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

`app.credentials` stands in for the passkey provider and the SMS inbox in a headless test. It creates and uses ES256 passkeys in memory, the way Chromium's virtual authenticator does, so that `navigator.credentials.create()` and `get()` work without a device. `passkeys` lists the passkeys it holds, and setting `isAvailable` to `false` makes `PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()` resolve with `false`. For one-time codes, `isWaitingForSms` is `true` while a `get()` with `otp` waits for a message. `sms(message)` hands it an SMS that the user agreed to share, and `declineSms()` declines one. Setting `hasSmsBackend` to `false` makes those requests fail the way they do on a phone without Google Play services. With the `android` profile, `google` answers a FedCM request whose only provider is Google, the way Credential Manager does: It gets the client ID, the nonce, and the two Sign in with Google options, and resolves with the ID token. By default, it rejects, as it does when no Google account is on the phone.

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

`app.identity` stands in for the FedCM account chooser and the provider's sign-in web view in a headless test. `sheets` lists every chooser the app showed, and `answer` decides what the person does with each one. `signIn` plays the provider's sign-in page: it gets the `login_url` or `continue_on` URL and resolves with the login status and the token that the page reported. `signIns` lists the URLs it opened.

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

What the person does with a FedCM account chooser: `{ select: n }` picks the account at index `n`, `"continue"` opens the provider's sign-in page, `"dismiss"` closes the chooser, and `"wait"` leaves it open so that the test can abort the request.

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

The FedCM account chooser, as the app showed it, has the title, the accounts, the button and disclosure text, the message and button for a person who's signed out, and the provider's branding colors.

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

`app.gamepads` stands in for the controllers connected to the device during a headless test. `connect()` returns the new gamepad's index, and `press()`, `move()`, and `disconnect()` change it. As in Chromium, `navigator.getGamepads()` reports no gamepads until a button is pressed or an axis moves past half its range. `isActive` tells you whether the app is reading gamepads, and `vibrations` lists every vibration the app asked for.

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

Holds the IndexedDB databases and Cache Storage that the `data` option backs. To relaunch an app with the data of an earlier launch, pass the same instance to a second `launch`. A `path` keeps the data in a SQLite file instead of in memory; `close()` closes that file.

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

An `<iframe>`, as `natives.frame(element)` returns it. Because nothing loads in the headless host, the frame stands in for the page inside it. `url` and `attributes` describe the frame. `loads` counts its loads, `navigations` lists the URLs it navigated to, and `messages` holds what the app posted to it. From the frame, use `reply(data, origin)` to post a message to the app or `open(url)` to open a new window.

<!-- generated: headless-HeadlessFrame -->

```ts
export type HeadlessFrame = {
  readonly url: string;
  readonly attributes: Map<string, string>;
  readonly messages: Array<{ data: unknown; targetOrigin: string }>;
  readonly navigations: Array<string>;
  readonly loads: number;
  readonly origin: string;
  reply: (data: unknown, origin?: string) => void;
  open: (url: string) => void;
};
```

<!-- end generated -->

### HeadlessExtensionStorage

`app.extensionStorage` stands in for the storage that the app shares with its extensions. `values` holds what the app stored. `reloads` lists each `reloadWidgets()` call by the kind it named (an empty string for all widgets).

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

`app.haptics` records the haptic feedback the app plays in a headless test. `played` lists each one in order (for example, `"impact medium"`, `"notification error"`, or `"selection"`).

<!-- generated: headless-HeadlessHaptics -->

```ts
export interface HeadlessHaptics {
  readonly played: Array<string>;
  stubs(): Record<string, (...args: Array<never>) => unknown>;
}
```

<!-- end generated -->

### HeadlessGeolocation

`app.geolocation` stands in for the device's location in a headless test. Once the app starts watching, it reports `position` to the app, and `move(position)` changes the position and reports it again. `fail(message)` sends a `POSITION_UNAVAILABLE` error. `isRunning` and `isHighAccuracy` tell whether the app is watching and whether it asked for high accuracy. The app gets a position only after the `geolocation` permission is granted through `app.permissions`.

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

`app.auth` stands in for the system's sign-in browser in a headless test. Each sign-in that the app starts appears in `sessions`. The browser follows the provider's HTTP redirects until it reaches the redirect URL, so a local OAuth or OpenID Connect server that approves the request at once completes the sign-in by itself. To stop at the provider's page instead, set `followsRedirects` to `false`, then call `finish()` with the redirect URL or `cancel()` on the session.

`scheme` is the URL scheme the app reports for redirects back to it; on a device it is `<app id>.auth`.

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

One sign-in in `app.auth.sessions`. `url` is the page the app opened, `callback` is the redirect that ends the sign-in, `visited` lists the URLs that the browser loaded, and `state` is `"pending"`, `"done"`, or `"canceled"`.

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

`app.launches` stands in for the system when it launches the app with a share or a file in a headless test. Use `file()` to write a file into the folder where the host keeps launched files. It returns the file. `record()` builds a launch at a URL, with files and, for a share, the share's title, text, and share target. To test a cold launch, push a record onto `pending` before the app starts. Pass it to `focus()` to deliver it to the running page, the way a warm `focus-existing` launch does.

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

One launch that `app.launches.record()` builds, with `files` listing the launched files and `target` holding the share target as JSON. `isShare` is `true` for a share.

<!-- generated: headless-HeadlessLaunchRecord -->

```ts
export type HeadlessLaunchRecord = {
  url: string;
  isShare: boolean;
  title: string;
  text: string;
  files: Array<HeadlessLaunchFile>;
  target: string;
};
```

<!-- end generated -->

### HeadlessDigitalGoods

`app.digitalGoods` stands in for the store in a headless test. Put the items for sale in `items`. When the app shows a `PaymentRequest`, `isOpen` turns `true` and `request` holds the item and the options the app asked for. `approve()` completes the purchase and returns its token, which then appears in `owned` and `history`, and `cancel()` closes the sheet the way a user does (so `show()` rejects with `AbortError`). To test a failing store, set `failure` to a result name such as `"clientAppUnavailable"`, and to test the App Store, set `provider` to `"https://apps.apple.com/billing"`.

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

If you set an optional field on an item for sale in `app.digitalGoods.items`, it shows up in `getDetails()`. Otherwise it doesn't.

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

`app.mediaSession` stands in for the system's media controls (the lock screen and the notification shade) in a headless test. `states` lists each update the app sends while audible media plays, in order. `act(command)` presses a control the way a user would, so `act({ action: "nexttrack", seekTime: 0, seekOffset: 0 })` runs the app's `nexttrack` handler from `navigator.mediaSession.setActionHandler()`.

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

One notification that the app showed through `registration.showNotification()`, as the system received it. `id` names the notification for `click()` and `dismiss()`. `key` is the tag that replaces an earlier notification, and `buttons` holds the actions the system shows (at most `Notification.maxActions` of them).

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

`app.notifications` stands in for the system's notification center in a headless test. `shown` lists the notifications on screen, oldest first, and `scheduled` lists the ones still waiting for their `showTrigger` time. `trigger()` moves every scheduled notification whose time has come into `shown`, so that a test can call it once that time has passed. When `click(id, action)` taps a notification, or one of its buttons (if `action` names it), the app's service worker gets a `notificationclick` event. When `dismiss(id)` swipes it away, the worker gets a `notificationclose` event. Showing a notification takes the `notifications` permission, which a test grants through `app.permissions`.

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

`app.backgroundFetch` stands in for the system's download service in a headless test. When a page calls `registration.backgroundFetch.fetch()`, the requests download one after another with Node's `fetch`, and the page and the service worker get the same progress and events that they get on a device. `jobs` lists the background fetches the app still keeps, with the title and icon the system shows for each. `click(key)` taps a fetch's download notification, which sends the service worker a `backgroundfetchclick` event.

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

As the system sees it, one background fetch has its `key`, the `title` and `icon` that its notification shows (a worker's `updateUI()` changes them), its `downloadTotal`, and its requests.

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

`app.push` stands in for the push service in a headless test. When a page subscribes through `pushManager.subscribe()`, the subscription's endpoint starts with `headless:push`. `send(subscription, data)` encrypts `data` for that subscription the way a push server does (RFC 8291, `aes128gcm`), delivers it, and resolves once the service worker's `push` event has finished. Pass the result of `subscription.toJSON()`. If you leave out `data`, the worker's event has `data` set to `null`. `isRegistered` tells you whether the app holds a registration with the push service. Set `isAvailable` to `false` to make `subscribe()` fail the way it does on a device that has no push service linked.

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

One update that the app sent to the system's media controls, which says whether a session is active and playing and carries the session's metadata and artwork, the actions the app handles, and the playback position.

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

An entry of a native menu, as `surfaces()` reports it in `items`.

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

Of the tools in `natives`, `log` records every call to a native module or view. `view(name)` returns a mounted native view. `emit(target, type, detail)` sends an event to a view or to every user of a module and returns what the handler returned. `isObserved(name, event)` tells whether anything listens to an event of a module. Because headless views have no size, `resize(view, width, height)` gives a view the natural size that a device would report. `frame(element)` returns the frame of an `<iframe>`.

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

The options of `launch`. `viewport` describes the screen, and `localStorage` backs `localStorage`, so that a test can start with saved data and read what the app wrote. `data` backs IndexedDB and Cache Storage. `images` gives each `src` a natural size (or `null` for an image that fails to load), since nothing is downloaded. `cssImages` gives the bytes of each image that CSS asks for by URL, such as a `shape-outside` image. Return `undefined` while the image is still loading and `null` when it fails; the harness asks again on every `settle`. `modules` and `views` hold stubs that answer the calls to native modules and views. `prerendering` starts the app as a prerendered page that stays hidden until the test calls `activate()` on the harness, the same way a navigation to the page would.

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

`app.secureStorage` stands in for the keychain and the keystore in a headless test. Set `canAuthenticate` to `false` to test a device without biometrics, and `authentication` to `"cancel"` to have the user cancel the prompt. `prompts` lists the prompt of each read that needed authentication, and `isProtected(key)` tells whether a value needs it. `changeEnrollment()` drops the protected values, as a phone does when the user adds a fingerprint.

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

`app.sensors` stands in for the motion sensors in a headless test, and a sensor is available only after you add its kind to `available`. `running` maps each sensor that the app started to the frequency it asked for. `sample(kind, values)` sends a reading from a running sensor. The reading is `[x, y, z]` (acceleration in m/s² or rotation in rad/s) or `[x, y, z, w]` (an orientation quaternion).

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

`app.speech` stands in for the platform's speech synthesizer and speech recognizer in a headless test. `voices` holds the voices that `speechSynthesis.getVoices()` returns, and `setVoices(voices)` replaces them and fires `voiceschanged`. `spoken` records every utterance that the app sent to the synthesizer, and `current` is the one being spoken. `word(charIndex, charLength)` fires a word boundary on it, `finish()` ends it, and `fail()` ends it with an error. `listening` is the recognition request that is running. `hear(stage, error)` reports a stage of it, such as `soundstart`, and `recognize(results)` sends results. `availability` maps a language to its on-device status, and a language that isn't in it is `unavailable`. The microphone permission comes from `app.permissions`.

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

A presented native surface: its `name` is `sheet`, `dialog`, `alert`, `popover`, or `menu`. `props` holds what its native view received, and `items` the entries of a menu.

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

The `this` of a view's method stub: the view's current `props` and `emit`, which fires one of the view's events and returns what the app's handler returned.

<!-- generated: headless-HeadlessViewContext -->

```ts
export type HeadlessViewContext = {
  readonly props: Record<string, unknown>;
  emit: (type: string, detail?: unknown) => unknown;
};
```

<!-- end generated -->

### HeadlessViewport

The screen in `px` (390 by 844 by default), the text size (`fontScale`), dark mode, reduced motion, increased contrast (`moreContrast`), reduced transparency, the safe-area insets, and the device pixel ratio (`scale`, 3 by default).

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
