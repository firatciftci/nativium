# Nativium

The mobile web platform, implemented natively: apps written with HTML elements, CSS, and TypeScript run as native iOS and Android apps and on the web, from one codebase. The engine doesn't depend on a framework; Svelte and SvelteKit are integrations on top of it. This file is the contract for anyone, human or agent, working in this repo. Decisions and deferred bugs live in [NOTES.md](NOTES.md).

## Axioms

1. **HTML and CSS are the vocabulary.** Templates use standard HTML elements, styled with `class`, `style`, and `<style>`. Tailwind is just CSS. No style props, no native-named elements.
2. **The browser is the spec for primitives.** Within the declared supported subset, Chromium's engine is correct and native differences are bugs: layout, CSS, paint, the DOM, and events are checked against Chromium emulating a phone. Platform-shaped behavior (editing, selection, form-control UI, and the keyboard) follows each platform's mobile browser: Chrome on Android, Safari on iOS. Chromium's user-agent stylesheet applies. Anything outside the subset is a compile-time warning, never a silent difference.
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

- **Trunk:** `main`, direct commits with conventional subjects (`feat:`, `fix:`, `perf:`, `refactor:`, `test:`, `docs:`, `chore:`, `build:`). No branches, PRs, or bots for our own work. The merge gate tests a batch of merges in one run, bisects a red batch to name the merge that broke it, and lands the green ones.
- **On commit:** a hook runs `eslint --fix` (the owner's `@antfu/eslint-config` setup) and the formatters on staged files only.
- **Fast suite (`pnpm fast`, about a minute on Karger when most test files are cached, about two and a half minutes cold):** `svelte-check`, `cargo clippy`, the Rust tests, the JS tests, and the oracle fixtures. Run it before committing anything non-trivial. It runs vitest through `scripts/test-cache.ts`, which skips a test file whose inputs (modules, files, folder listings, paths outside the repo, and environment variables, traced by `scripts/test-trace.ts`) match a pass recorded in the machine's shared store (`~/.cache/nativium/test-results`, shared by every checkout), and fills idle workers by rerunning the least recently audited of the skipped files (`NATIVIUM_TEST_AUDIT` sets a random share instead). A test that reaches something the tracer can't see always runs. In a fast part (`NATIVIUM_FAST_PART`), a file that skips every test fails the part: move it to the part that can run it. `pnpm exec vitest run` still runs everything.
- **Rung checkpoints only:** `pnpm lint` over the whole repo, `knip`, and a size report.
- **No:** coverage thresholds, budgets, landing scripts, scheduled suites, or bisect bots. A benchmark runs only to decide an architecture question.
- **Bugs outside the current rung** get one line in NOTES.md, not a fix.
- **Device checks:** `pnpm device <suite...> [--on sn-ios,sn-android] [-- args]` submits each suite on each device as a scheduler device job, which leases that device, and prints one line per suite; `node scripts/device-run.ts run --on <device> -- <command>` runs any other command in a device job. Suites: a11y, a11y-apps, apps, paint, selection, text, twins, typing, wasm, webrtc, windows. A suite script starts its app through `startDev()` in `scripts/device.ts`, never through `pnpm nativium drive`. Suites are declared in `scripts/device-suites.ts` with what each guards, its inputs, and its negative control. Each suite ends ok (exit 0), FAILED (exit 1, the code), or INFRASTRUCTURE (exit 2, a device, connection, machine, or lease, thrown as `InfraError`), and each result is recorded with the tree it tested. `pnpm device needs [<revision>]` lists the suites whose inputs a head changes and whether each has a pass on that head's tree; a merge-ready report quotes it. `pnpm device <suite> --control` plants the suite's fault and passes only when the suite prints `control detected:`.
- **Commands written into the repo** (scripts, docs) use pnpm.
- **Machines:** local first, headless, off the owner's screens. Simulators are named `sn-<purpose>`: `sn-ios` and `sn-ios-2` on the latest iOS, `sn-ios-26` on the minimum.
- **Public text** never mentions the proof app by name or any private project.
