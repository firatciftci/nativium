# Agent notes

This is a Nativium app: HTML, CSS, and TypeScript that run as a native iOS and Android app and on the web. Write standard HTML elements and CSS; the browser's behavior is the spec, so check anything you're unsure of against Chrome.

## Run it

- `pnpm dev` starts the dev server. `pnpm dev:ios` and `pnpm dev:android` also launch the dev app on the running simulator or emulator, and `pnpm dev headless` runs the app with no device at all.
- One dev server per app. Before starting one, run `pnpm exec nativium ps --json`: if `servers` isn't empty, reuse that server instead of starting another.
- `pnpm exec nativium doctor --json` says what this machine is missing for iOS or Android builds, with the fix for each problem.

## See what the app does

- `pnpm exec nativium events --json` prints one JSON object per line while the dev server runs: devices connecting and disconnecting, console output, errors with source-mapped stacks, and hot updates. Watch it after an edit to confirm the update reached the device and nothing threw.
- `pnpm exec nativium drive <op> [args...]` operates the app on a connected device. Useful operations: `tree [selector]` for the element tree with boxes, `eval <code>`, `tap <selector>`, `type <selector> <text>`, `screenshot --out <file>`, `goto <url>`, `logs`, and `url`. Pick a device with `--on <name or platform>` when more than one is connected. `pnpm exec nativium --help` lists every operation.
- Chrome DevTools attaches to every connected app through `chrome://inspect` while the dev server runs.

## Check and build

- `pnpm check` type-checks the app.
- `pnpm exec nativium smoke` starts a dev server, waits for the app to load on the headless host, runs the checks of `nativium verify`, and stops. It exits with an error if the app doesn't load, logs an error, or fails a check. Name `ios` or `android` to check on the simulator or emulator instead. Use it when no dev server is running; with one running, use `nativium verify`.
- `pnpm build:ios` and `pnpm build:android` make release builds. The Android build stops without a signing key; `pnpm build:android --debug-key` signs with this computer's debug key instead, only to try the app. `pnpm exec nativium symbolicate <file>` maps a release stack trace back to source.
