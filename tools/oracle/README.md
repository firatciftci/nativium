# The Chromium oracle

Nativium treats Chromium on a phone as the specification for layout, CSS, paint, the DOM, and events. The oracle checks Nativium against that: it renders the same fixture twice, once in the Rust core through the headless host and once in headless Chromium, and compares every element.

## What it compares

- the tag of each element, so that both sides built the same tree
- the border box, and the box of each line or fragment of an inline element
- the box of each line of text
- the element that a hit test at the center of the box finds
- about 170 computed properties
- the boxes and computed styles of `::before`, `::after`, and `::marker`
- the bounding box and the transform matrix of SVG shapes

Boxes match when they're within 1/64px (the precision of Chromium's layout). Computed values must be the same strings.

Chromium runs as a phone, with a 390 by 844 viewport, touch input, a mobile user agent, and Android's editing behavior. Both sides measure text with Ahem (a font in which every character is a square as wide as the font size), so that text gives the same result on every machine.

Two smaller suites use the same setup. One seeks animations to a series of times and compares the values. The other compares the accessibility tree and the order in which Tab moves the focus.

## Fixtures

A fixture is a plain HTML file in `fixtures/`, named for what it covers (for example `Flex.html`). The oracle inserts the markup into `<body>` and moves the fixture's `<title>` and `<style>` elements into `<head>`. If a fixture needs script (to open a dialog, scroll a box, or attach a shadow root), it has a module of the same name beside it (`TopLayer.ts`), whose default export receives `<body>` after the markup is in place. The oracle runs every fixture in that folder, the accessibility fixtures in `a11y/`, and the `src/app.ts` of each app in `apps/`. Because `fetch` never resolves on either side, an app renders its loading state.

## Run it

`pnpm test` builds the Node binding of the core and runs every test. If the binding is built, you can run only the oracle:

```sh
pnpm exec vitest run tools/oracle
```

Each difference prints on one line, with the index of the element, its tag, and the value on each side:

```
#3 <button> rect: chromium 8, 8, 82, 34; core 8, 8, 82, 33
#3 <button> line-height: chromium normal; core 17px
```

## Platform captures

Editing, selection, form controls, and the keyboard follow each platform's own browser (Chrome on Android, Safari on iOS). Because desktop Chromium can't stand in for those, the repository keeps a capture of each.

A probe in `src/platform-probes.ts` builds a few elements, acts on them, and returns what it saw. This command runs every probe in both browsers and writes `platform/android.json` and `platform/ios.json`:

```sh
pnpm capture-platform
```

To capture only some probes, name them (`pnpm capture-platform printEvents`). The other probes in each file keep their old results.

It needs a running Android emulator and a booted iOS simulator. `platform.test.ts` runs the same probes in the headless host and compares the results with the captures. Take new captures after a browser update or after you add a probe.

Because Safari on the simulator can't take hardware keys from a script, the iOS keyboard probe runs in Playwright's WebKit instead. `platform/ios-source.json` lists each case where iOS takes another path in WebKit's code. `NOTES.md` cites the source.

`PLATFORM_SHAPED` in `src/properties.ts` lists the elements that the comparison with desktop Chromium leaves out, with the reason for each.

### Accessibility trees

Screen readers read what each platform's browser exposes, so the accessibility tree is compared with Safari on iOS and Chrome on Android too. The pages in `src/a11y-pages.ts` cover HTML elements and ARIA roles, states, and properties. This command opens each page in the browser on a device and writes the tree that the platform presents to `platform/a11y-ios.json` or `platform/a11y-android.json`:

```sh
node scripts/heavy.ts --device=sn-ios pnpm capture-a11y
node scripts/heavy.ts --device=sn-android pnpm capture-a11y
```

On iOS, a UI test bundle in `ax-snapshot/` reads Safari's tree through XCUITest, including the traits that VoiceOver uses. On Android, `uiautomator dump` reads Chrome's tree. Both trees go through the same normalization in `scripts/a11y-snapshot.ts`, which keeps what a screen reader announces and drops layout containers. To capture only some pages, name them (`pnpm capture-a11y table fields`).

Chrome sometimes leaves rows out of a dump of the same page. For each page, the capture takes the largest dump that stays the same for 30 seconds and saves it in `ax-snapshot/build/chrome-runs/`. The reference keeps the rows that at least two of the last three captures have, and the command prints each row that only one capture had. Thirteen pages take about eight minutes, so run it three times.

The capture starts Chrome with `--force-renderer-accessibility=complete`, which is the mode Chrome turns on for TalkBack. Without the flag, Chrome gives `uiautomator` a smaller tree that leaves out range values and checked states. Slider actions fail.

The flows in `src/a11y-pages.ts` script what a TalkBack user does on a page: they move focus, close dialogs, adjust sliders, jump between headings and links, and read by word. On Android, a small instrumentation app in `ax-actions/` performs each step through `UiAutomation` and records where accessibility focus lands, and the page logs the DOM events that follow. The capture writes them to `platform/a11y-flows-android.json`.

The app flows in the same file run the ladder apps the way a screen reader user does: read the screen from the top, tap controls by name, and type into fields. The capture starts each app's dev server, opens it in Safari or Chrome, and writes down what the screen reader reaches and where focus lands in `platform/a11y-apps-ios.json` or `platform/a11y-apps-android.json`. `pnpm device-a11y` runs the same flows in the app on the device. On Android, a read step moves the way TalkBack moves through web content. TalkBack asks Chrome, or the host, for the next element. On iOS, a read step lists the elements in the order VoiceOver visits them.

This command shows the same pages and flows in the lab app on the device and prints each difference from the capture:

```sh
node scripts/heavy.ts --device=sn-ios pnpm device-a11y
```

Raw trees from both runs go to `ax-snapshot/build/raw/`.

On Android, the comparison collapses each run of whitespace in an `EditText` value to one space and drops the whitespace at the end before it compares the value. Chrome builds the value of an editing host (an element with `contenteditable`) from its own line breaks, so it moves indentation to the end of the line above and leaves out the last newline, while the host keeps the line breaks that the DOM has. A word or character that differs still counts as a difference.

## Web gaps

The oracle checks how supported features behave. To find the features that Nativium doesn't support yet, `pnpm web-gaps` reads every CSS, HTML, and web API feature from the W3C's specifications and MDN's compatibility data, and asks Chromium and Nativium which of them they have.

The results are in `css-support.json`, `html-support.json`, and `api-support.json`, each with a scope file beside it that lists what Nativium leaves out on purpose and why. The reference pages in the docs and the compiler warnings are generated from these files. A test in `pnpm fast` fails when they're out of date.

Run it after you upgrade Playwright, the webref packages, or MDN's data.
