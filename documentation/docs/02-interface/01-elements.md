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

You never touch those views. Your code works with the elements through a DOM that behaves as it does in a browser.

The semantics carry over too: A `<button>` is a button to VoiceOver and TalkBack, and a `<label>` names its field. [Accessibility](accessibility) has the details.

## When HTML isn't enough

Some controls exist only on the platform: a map, a camera preview, or a vendor's SDK. [Native views](native-views) put one in the page as an element that CSS can size. [Native modules](native-modules) let your code call Swift and Kotlin.

[Native components](native-components) gives you the platform's own dialogs, sheets, menus, and popovers in any framework.

[HTML elements](html-elements) lists every element, input type, and attribute that Nativium supports.
