---
title: Native views
---

A native view puts a map, a camera preview, or any other UIKit, SwiftUI, Android, or Compose view in the page. The view fills an element, which you place and size with CSS.

You declare a view the same way as a [native module](native-modules). This page builds a slider.

## Declare it

```ts
/// file: src/slider.native.ts
import { type Bindable, defineView, type Event } from "@nativium/core/native";

export interface Slider {
  props: { value: Bindable<number>; min: number; max: number; label: string };
  events: { change: Event<{ value: number }> };
  methods: { reset(): void };
}

export default defineView<Slider>("Slider", {
  ios: { swiftui: "SliderContent" },
  android: { compose: "SliderContent" },
  web: () => import("./slider.web.ts"),
});
```

`ios` names a SwiftUI view with `swiftui` or a `UIView` with `uikit`. `android` names a Compose object with `compose` or an Android `View` with `view`.

`Bindable` marks a prop that the native side can change, so that the framework knows which prop to update when `change` fires.

## Write it for iOS

In SwiftUI, conform to the generated `SliderContentSpec`:

```swift
/// file: ios/SliderContent.swift
import Nativium
import SwiftUI

struct SliderContent: SliderContentSpec {
  let props: SliderObservableProps
  let events: SliderEvents

  var body: some View {
    let value = Binding(
      get: { props.value },
      set: { next in
        props.value = next
        events.change(SliderChangeDetail(value: next))
      })
    Slider(value: value, in: props.min...max(props.min, props.max))
      .accessibilityLabel(props.label)
  }

  static func reset(props: SliderObservableProps, events: SliderEvents) {
    props.value = props.min
    events.change(SliderChangeDetail(value: props.min))
  }
}
```

The body redraws when a prop changes.

To use UIKit, name the class with `ios: { uikit: "SliderView" }`. Write a `UIView` that conforms to `SliderViewSpec` and takes `events` in its initializer. Nativium calls `update(_:changed:)` with the new props.

## Write it for Android

In Compose, write an `object` that implements the interface with the same name:

```kotlin
/// file: android/com/example/SliderContent.kt
package com.example

import androidx.compose.material3.Slider
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics

object SliderContent : SliderContentSpec {
  @Composable
  override fun Content(props: SliderProps, events: SliderEvents) {
    Slider(
      value = props.value.toFloat(),
      onValueChange = { events.change(SliderChangeDetail(it.toDouble())) },
      valueRange = props.min.toFloat()..props.max.toFloat(),
      modifier = Modifier.semantics { contentDescription = props.label },
    )
  }

  override fun reset(props: SliderProps, events: SliderEvents) {
    events.change(SliderChangeDetail(props.min))
  }
}
```

Set the namespace and add the Compose libraries in `vite.config.ts`:

```ts
/// file: vite.config.ts
nativium({
  native: {
    android: {
      namespace: "com.example",
      dependencies: ["androidx.compose.material3:material3:1.5.0"],
    },
  },
});
```

To use an Android `View` instead, name the class with `android: { view: "SliderView" }`. Write a class that takes `(context: Context, events: SliderEvents)` in its constructor and implements `SliderViewSpec`.

## Show it

`mount()` puts the view in an element:

```ts
import slider from "./slider.native.ts";

const props = {
  value: 40,
  min: 0,
  max: 100,
  label: "Volume",
  onchange: ({ value }: { value: number }) => console.log(value),
};

const view = slider.mount(document.querySelector("#volume")!, props);
view?.update({ ...props, value: 50 });
view?.methods.reset();
view?.close();
```

If the app doesn't contain the view, `mount()` returns `null`. In a Svelte app, the view is a [component](svelte#native-views) instead.

## Make it an element

To use the view as an HTML element in any framework, extend `NativeElement` from `@nativium/ui` and give it a tag:

```ts
/// file: src/volume-slider.ts
import { NativeElement } from "@nativium/ui/element";
import slider, { type Slider } from "./slider.native.ts";

export class VolumeSlider extends NativeElement<Slider> {
  static override readonly view = slider;
  static override readonly props = { value: 0, min: 0, max: 100, label: "" };

  #input = document.createElement("input");
  declare value: number;

  protected override skeleton(root: ShadowRoot): void {
    this.#input.type = "range";
    this.#input.oninput = () =>
      this.emit("change", { value: this.#input.valueAsNumber });
    root.append(this.#input);
  }

  protected override updated(): void {
    this.#input.value = `${this.value}`;
  }
}

customElements.define("volume-slider", VolumeSlider);
```

```html
<volume-slider aria-label="Volume" max="10"></volume-slider>
```

`props` sets the default value for each prop. Each prop becomes both a property and an attribute, so `max="10"` and `slider.max = 10` do the same thing. The attribute is the prop's name in lowercase, as in HTML: `maxValue` is `maxvalue`. A boolean prop must be `false` by default, because leaving out an attribute turns it off. A `Bindable` prop, such as `value`, works like an input's `value`: the attribute sets the initial value, and the property holds the current selection.

Each event fires on the element as a DOM event, with details in `event.detail`, after `value` updates. You can cancel an event whose result is `boolean`: if a listener calls `preventDefault()`, the native side gets `false`.

If you don't set the `label` prop, it takes the text of `aria-label` or `aria-labelledby`.

On iOS and Android, the element shows the native view. On the web, it calls `skeleton()` to build its content in its shadow root. The skeleton can call `emit()` to fire an event as the native side would.

To use the skeleton on iOS and Android too, set `appearance: base` in CSS. This gives the element the same look on all platforms. The element reads `appearance` when it enters the page and when its `class` or `style` attribute changes. `updated()` runs each time a prop changes.

The element is `inline-block` by default. Set `display: block` to make it fill its row.

## Style it

Three CSS properties on the element reach the native view:

- `accent-color` tints the control. Set it to `auto` to keep the platform's tint.
- `color-scheme` controls whether the native view uses a light or dark appearance. The view follows the element's used color scheme, just like a form control in a browser. If the page doesn't set `color-scheme`, the control stays light even in dark mode.
- `font-size` scales the control's text. At `medium` (which follows the system text size), the control matches the system's own controls.

On iOS, the view gets these settings as its `tintColor`, its `overrideUserInterfaceStyle`, and the Dynamic Type size closest to the element's font size. UIKit controls and SwiftUI views follow these settings automatically.

On Android, Compose content gets these values from the composition. `isSystemInDarkTheme()` follows the element's color scheme, `LocalDensity` carries the font scale, and `LocalNativeStyle.current.accent` (from `dev.nativium.compose`) holds the accent color (or `null` for `auto`).

Material 3 controls take their colors from `MaterialTheme`, so pass the accent to the theme:

```kotlin
val scheme = if (isSystemInDarkTheme()) darkColorScheme() else lightColorScheme()
val accent = LocalNativeStyle.current.accent
MaterialTheme(colorScheme = if (accent == null) scheme else scheme.copy(primary = Color(accent))) {
  Slider(/* ... */)
}
```

An Android `View` that implements `NativeStyled` gets the same values in a `NativeStyle`.

The skeleton names its parts with the `part` attribute and stores any state that no attribute shows in `data-state` on the element. A page can style those parts with `::part()` selectors.

Use those selectors in a separate stylesheet for the skeleton's appearance. Keep only the styles the skeleton needs to work in the shadow root. That way, an app can omit the stylesheet and still get a working skeleton.

## Size and methods

During layout, the page measures the native view at the width allocated to the element. This lets the view's height depend on its width. Setting `width` or `height` in CSS overrides the corresponding measurement. If the view's size changes on its own, the native side calls `events.invalidateSize()`.

Everything in a view runs on the main thread, including asynchronous methods. On iOS, the main thread measures the view while the page waits for its size on the JavaScript thread.

## HTML inside a native view

Use a prop typed `HTMLElement | null` to pass an element from the page to the native view. The view draws the element and everything inside it. While the view holds the element, the element leaves the page's flow. Taps, focus, and the screen reader still reach it inside the view as they do on the page.

Native code gets a `NativeSurface`, which is a `UIView` on iOS and a `View` on Android. The surface takes its width from the native layout and its height from the element's content. When the height changes, the surface calls `onResize`. Pass it `events.invalidateSize()`:

```ts
/// file: src/card.native.ts
import { defineView } from "@nativium/core/native";

export interface Card {
  props: { content: HTMLElement | null };
}

export default defineView<Card>("Card", {
  ios: { swiftui: "CardContent" },
  android: { compose: "CardContent" },
});
```

```kotlin
/// file: android/com/example/CardContent.kt
object CardContent : CardContentSpec {
  @Composable
  override fun Content(props: CardProps, events: CardEvents) {
    val surface = props.content ?: return
    Card {
      AndroidView(
        factory = { surface.apply { onResize = { events.invalidateSize() } } },
        modifier = Modifier.fillMaxWidth().padding(12.dp),
      )
    }
  }
}
```

In `NativeElement`, a prop whose default is `null` holds an element. Its attribute takes an id, as `popovertarget` does, so `<app-card content="note">` draws the element whose id is `note`.

To point to an element without taking it out of the page, use a prop typed `Element | null`. Native code gets a `NativeNode`. To anchor a popover or menu to the element, call `nativeAnchor(node)`. It returns the element's frame in window coordinates and the view the element is drawn in.

`nativePresenter()` returns the view controller on iOS or the activity on Android. The view presents its own controller, dialog, or popup window from that controller or activity.

## Views that present

If a view presents its content elsewhere, such as in a sheet, a popover, or a menu, declare it `NativePresentingView` (a protocol on iOS, an interface on Android). The view takes up no space in the page. The host never embeds it in its element's box, so the element keeps the appearance the page gives it.

Mount the view on an element with `display: contents` or on an element the page draws itself, as `<select>` does with its picker.

The host calls each of these hooks on the main thread:

- If the view implements `NativeFrameObserver`, the host calls `nativeFrame()` after applying each frame from the page and after a native scroll. On Android, the host also calls it after a relayout. Use this callback to move the view with its anchor or lay out its surface again.
- If no native layout sizes a sheet or popover, call `layOut(width:insets:)` on its `NativeSurface` (`layOut(width, insets)` on Android) to lay out the surface at a width you choose. Call `detach()` to let the page control the width again. `contentSize` (`contentWidth` and `contentHeight` on Android) returns the size of the surface's last frame, and `canvasColor` returns its background color.
- A surface's `onEscape` handles the escape gesture and the screen reader's dismiss action. Return `true` when you've handled the gesture or action.
- When the app reloads, the host calls `close()` on every view instance to dismiss any controller or dialog the view presented.
- On iOS, a `UIContextMenuInteraction` takes precedence over the page's long press if its delegate returns a configuration at the press location. `nativeHit(at:in:)` returns the node under a point and its ancestors. On Android, `nativeLongPress(node, handler)` claims long presses on a node and passes the press location to the handler in window coordinates.
- On iOS, `nativeImage(node, size:)` draws an SVG element into an image, for example the icon of a menu item.
- On Android, a surface's `page` returns a `NativePage`, which gives the page's view, density, dark mode, reduced motion setting, and safe area.

To present from an element, set `static presents = true` on its `NativeElement` class. The element then keeps the shadow root that its constructor builds, because the content it presents lives there, and mounts the view beside that content instead of in its place. From `viewProps()`, return the props that the element works out for itself, such as the element to present and whether it's open. An `on` function in `viewProps()` takes the view's event instead of the DOM event. Call `refresh()` when one of those props changes. The same pattern builds `<nv-dialog>`, `<nv-popover>`, and `<nv-menu>` from `@nativium/ui`.

An element that presents mounts its view only once `wantsView()` returns `true`. Override it to return whether the element is open, so that a closed dialog creates no native view until it first opens, the same way browsers keep a closed `<dialog>` out of rendering. Reading `isNative`, `mounted`, or `methods` mounts the view when `wantsView()` allows it. Once mounted, the view stays until the element leaves the page. A context menu returns `true` from the start, because its native gesture has to be in place before the first long press.

## On the web

A view you show with `mount()` needs a web version because a browser has no native code to run. If you use the view only in an element, the element's skeleton serves as the web version and you can omit `web`.

To provide a web version, export a function that fills the element and returns the same three things as `mount()`:

```ts
/// file: src/slider.web.ts
import type { MountedView, ViewProps } from "@nativium/core/native";
import type { Slider } from "./slider.native.ts";

export default function mount(
  element: HTMLElement,
  props: ViewProps<Slider>,
): MountedView<Slider> {
  const input = document.createElement("input");
  input.type = "range";

  const update = (next: ViewProps<Slider>) => {
    props = next;
    input.min = `${next.min}`;
    input.max = `${next.max}`;
    input.value = `${next.value}`;
    input.ariaLabel = next.label;
  };

  update(props);
  input.oninput = () => props.onchange?.({ value: input.valueAsNumber });
  element.append(input);

  return {
    methods: { reset: () => props.onchange?.({ value: props.min }) },
    update,
    close: () => input.remove(),
  };
}
```
