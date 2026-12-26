# Nativium

The mobile web platform, implemented natively: apps written with HTML elements, CSS, and TypeScript run as native iOS and Android apps and on the web, from one codebase. The engine doesn't depend on a framework; Svelte and SvelteKit are integrations on top of it. This file is the contract for anyone, human or agent, working in this repo. Decisions and deferred bugs live in [NOTES.md](NOTES.md).

## Axioms

1. **HTML and CSS are the vocabulary.** Templates use standard HTML elements, styled with `class`, `style`, and `<style>`. Tailwind is just CSS. No style props, no native-named elements.
2. **The browser is the spec for primitives.** Within the declared supported subset, Chromium's engine is correct and native differences are bugs: layout, CSS, paint, the DOM, and events are checked against Chromium emulating a phone. Platform-shaped behavior (editing, selection, form-control UI, and the keyboard) follows each platform's mobile browser: Chrome on Android, Safari on iOS. Chromium's user-agent stylesheet applies. Anything outside the subset is a compile-time warning, never a silent difference. This covers the app's own pages and code. Other people's pages (a bank, a sign-in, an ad, an embed) run in a real web view or the system browser, away from the app's data and native features, and what we can't place or don't support is refused with a message that says what to do instead. A browser feature enters the engine only when several real apps use it and a web view can't do the job.
3. **Three tiers of UI.** Tier 1: HTML primitives. Tier 2: `@nativium/ui`, framework-free custom elements that render each platform's stock controls (UIKit/SwiftUI, Views/Compose) and a headless skeleton on the web; `appearance: base` makes one headless everywhere. Tier 3: any native view or API.
4. **Nothing on the UI thread waits on JavaScript.** JavaScript, the DOM, style, and layout run on their own thread and commit each frame to the platform UI thread, as Blink's main thread commits to Chromium's compositor. The UI thread scrolls, plays compositor animations, recognizes gestures, and hit-tests on the last committed tree, so a long task never stops them. Reads that need an answer stay synchronous on the JavaScript thread. If JavaScript can cancel an event, the native gesture it covers waits, but the UI thread does not.
5. **iOS, Android, and web from the first slice.** Nothing lands that works on only one platform.
6. **Integrate first.** Adopt permissively licensed, maintained projects; build only the parts specific to Nativium.
7. **Priorities when they conflict:** behave like the web, then performance (match or beat the native twin), then breadth.

## Architecture

- **Seam:** the DOM. An app's entry module runs against the engine's own `document` and `window`, so a framework that renders to the DOM runs unchanged. `packages/core` and `packages/vite` never import a framework; what a framework needs beyond the DOM lives in its own package, on `@nativium/core/integration` and `@nativium/vite/integration`.
- **Engine and threads:** Hermes V1 on every platform, app code as bytecode. On iOS, JavaScript, the DOM, style, and layout run on their own thread; on Android they still run on the UI thread until the same move lands there. Heavy work goes to Web Workers.
- **Core (`crates/core`):** Rust behind a C ABI. It owns the element tree, CSS matching and cascade, computed styles, layout (Taffy), and native-driven transitions and animations.
- **Views:** UIKit and Android Views draw the primitives; SwiftUI and Compose host the rich Tier 2 controls. Text uses each platform's own text engine; the headless host uses Ahem-style test metrics.
- **Bridge:** the DOM (`packages/core/src/renderer.ts`) keeps a light JS mirror of the tree and writes mutations into a binary op buffer that flushes into the core synchronously at the end of every event, after each framework applies its pending updates. Reads that need an answer are direct calls.
- **Units:** `px` is a point (iOS) or dp (Android); `rem` follows the system text size; viewport units and `env(safe-area-inset-*)` work as on the web.
- **Minimum OS:** iOS 26, Android 9 (API 28).

## Layout

| Path                      | What                                                                |
| ------------------------- | ------------------------------------------------------------------- |
| `crates/core`             | The Rust core: tree, CSS, cascade, layout                           |
| `crates/node`             | Node binding of the core, used by the headless host and the oracle  |
| `packages/core`           | `@nativium/core`: DOM, web APIs, native modules, dev client         |
| `packages/vite`           | `@nativium/vite`: the Vite plugin                                   |
| `packages/svelte`         | `@nativium/svelte`: the Svelte integration                          |
| `packages/sveltekit`      | `@nativium/sveltekit`: the SvelteKit integration                    |
| `packages/react-router`   | `@nativium/react-router`: the React Router integration              |
| `packages/tanstack-start` | `@nativium/tanstack-start`: the TanStack Start integration          |
| `packages/next`           | `@nativium/next`: the Next.js integration, through vinext           |
| `packages/nuxt`           | `@nativium/nuxt`: the Nuxt integration                              |
| `packages/astro`          | `@nativium/astro`: the Astro integration                            |
| `packages/create`         | `create-nativium`: the project starter                              |
| `packages/ui`             | `@nativium/ui`: Tier 2 components                                   |
| `packages/cli`            | The `nativium` CLI: dev, drive, oracle, verify                      |
| `hosts/ios`               | Swift package: the iOS host                                         |
| `hosts/android`           | Gradle library: the Android host                                    |
| `hermes`                  | Our patches to Hermes, built by `scripts/hermes.ts` (`pnpm hermes`) |
| `apps/*`                  | The ladder apps                                                     |
| `frameworks/*`            | One small app per framework, tested headless and on devices         |
| `tools/oracle`            | The Chromium differential oracle                                    |

## The ladder

Work is ordered by a ladder of real apps, each running on iOS, Android, the web, and the headless host: (1) a counter, (2) a todo app with persistence, (3) a feed with a long list and images, (4) the proof app. A rung gets a side-by-side comparison against a hand-written native twin only when it raises a performance question. Each rung ends with a stop for the owner's review.

## Working here

- **What counts:** a fix or feature on `main` that a real app needs. Reproduce first, prove it with a test that fails without the change, land it, and stop. A bug you find on the way is filed, not fixed.
- **Trunk:** `main`, linear, one commit per change with a conventional subject (`feat:`, `fix:`, `perf:`, `refactor:`, `test:`, `docs:`, `chore:`, `build:`). Our own work goes through the merge gate, not PRs: it runs the fast suite on macOS and Linux and compiles both hosts, then lands the exact tree it tested. Nobody pushes to `main` directly. A test file that fails in the gate and passes when it's rerun alone is filed as flaky and doesn't stop the landing.
- **On commit:** a hook runs `eslint --fix` (the owner's `@antfu/eslint-config` setup) and the formatters on staged files only.
- **While you work:** run only what the change touches (one test file, one oracle fixture, one device suite). Before landing, run the fast suite once, `pnpm compile-hosts` when hosts, crates, or Hermes changed, and the device suites that guard what you changed. The daily check runs the rest.
- **Fast suite (`pnpm fast`):** `svelte-check`, `cargo clippy`, the Rust tests, the JS tests, and the oracle fixtures. It runs vitest through `scripts/test-cache.ts`, which skips a test file whose inputs (modules, files, folder listings, paths outside the repo, and environment variables, traced by `scripts/test-trace.ts`) match a pass recorded in the machine's shared store (`~/.cache/nativium/test-results`, shared by every checkout), and fills idle workers by rerunning the least recently audited of the skipped files (`NATIVIUM_TEST_AUDIT` sets a random share instead; `1` reruns everything). A test that reaches something the tracer can't see always runs, except the scheduler's own tests, which run again only when the scheduler, a script it uses, or `package.json` changes (`SCHEDULER_INPUTS` in `scripts/test-store.ts`). In a fast part (`NATIVIUM_FAST_PART`), a file that skips every test fails the part: move it to the part that can run it. `pnpm exec vitest run` still runs everything.
- **Once a day on `main`, and before a release:** what the gate leaves out, namely `pnpm lint` over the whole repo, `knip`, every test without the cache, every device suite, and a release build on real phones. `pnpm checkpoint` adds the size report, the Khronos tests, and the corpus at the end of a rung.
- **Tooling is frozen.** The gate, the scheduler, the test cache, and the device scripts change only when they stop a landing or pass something broken, and then by the smallest fix. No coverage thresholds, budgets, or new bots. A benchmark runs only to decide an architecture question.
- **Device checks:** `pnpm device <suite...> [--on sn-ios,sn-android] [-- args]` submits each suite on each device as a scheduler device job, which leases that device, and prints one line per suite; `node scripts/device-run.ts run --on <device> -- <command>` runs any other command in a device job. Suites: a11y, a11y-apps, apps, paint, selection, text, twins, typing, updates, wasm, webrtc, windows. A suite script starts its app through `startDev()` in `scripts/device.ts`, never through `pnpm nativium drive`. Suites are declared in `scripts/device-suites.ts` with what each guards, its inputs, and its negative control. Each suite ends ok (exit 0), FAILED (exit 1, the code), or INFRASTRUCTURE (exit 2, a device, connection, machine, or lease, thrown as `InfraError`), and each result is recorded with the tree it tested. `pnpm device needs [<revision>]` lists every suite whose inputs a head changes, which for an engine change is nearly all of them (over two hours of device time), and whether each has a pass on that head's tree: choose from it. `pnpm device <suite> --control` plants the suite's fault and passes only when the suite prints `control detected:`; run it when you change the suite.
- **Commands written into the repo** (scripts, docs) use pnpm.
- **Machines:** headless, off the owner's screens, and through the scheduler. Simulators are named `sn-<purpose>`: `sn-ios` and `sn-ios-2` on the latest iOS, `sn-ios-26` on the minimum. `sn-android-serok`, an arm64 Android emulator on the build Mac, runs typing, selection, text, paint, and single scripts; it takes the slot host builds use, so the two wait for each other, and `apps` and `wasm` need more memory than it has.
- **Public text** never mentions the proof app by name or any private project.
