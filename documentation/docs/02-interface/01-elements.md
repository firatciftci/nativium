---
title: Elements
---

You build the interface with HTML elements, the only ones you need to learn. The core lays them out the way Chromium does, using Chromium's default styles. On a phone, each element becomes a native view:

| Element                                    | On iOS                                           | On Android                              |
| ------------------------------------------ | ------------------------------------------------ | --------------------------------------- |
| `<div>`, `<button>`, and most others       | `UIView`                                         | `View`                                  |
| text                                       | Core Text                                        | Android's text engine                   |
| `<input>`                                  | `UITextField`                                    | `EditText`                              |
| `<textarea>` and `contenteditable`         | `UITextView`                                     | `EditText`                              |
| `<select>`                                 | a menu                                           | Chrome's list dialog                    |
| `<input type="date">`, `time`, and `color` | `UIDatePicker` and color picker                  | Android's date, time, and color dialogs |
| `<input type="file">`                      | photo picker or document picker                  | photo picker or document picker         |
| `<img>`                                    | image view                                       | image view                              |
| `<video>` and `<audio>`                    | AVPlayer                                         | ExoPlayer                               |
| `<canvas>`                                 | drawn by the core, or Metal for WebGL and WebGPU | drawn by the core, or GLES and Vulkan   |
| `<iframe>` with a URL on another origin    | `WKWebView`                                      | `WebView`                               |
| an element that scrolls                    | `UIScrollView`                                   | a native scroll view                    |

Your code works with elements through a DOM that behaves as it does in a browser. You never interact with the native views directly.

The semantics carry over too: VoiceOver and TalkBack recognize a `<button>` as a button, and a `<label>` names its field. See [Accessibility](accessibility) for details.

## When HTML isn't enough

Use [Native views](native-views) to add a platform-only control, such as a map, a camera preview, or a control from a vendor's SDK, to the page as an element you can size with CSS. Use [Native modules](native-modules) to call Swift and Kotlin from your code.

With [Native components](native-components), you can use the platform's own dialogs, sheets, menus, and popovers in any framework.

[HTML elements](html-elements) lists every element, input type, and attribute that Nativium supports.
