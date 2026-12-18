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
  web: () => import("./slider.web.ts"),
});
```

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

The body draws again when a prop changes. To use UIKit, write a `UIView` that conforms to `SliderViewSpec` and takes `events` in its initializer. Nativium calls `update(_:changed:)` with the new props.

## Write it for Android

In Compose, implement the interface with the same name:

```kotlin
/// file: android/com/example/SliderContent.kt
package com.example

import androidx.compose.material3.Slider
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import dev.nativium.specs.SliderChangeDetail
import dev.nativium.specs.SliderContentSpec
import dev.nativium.specs.SliderEvents
import dev.nativium.specs.SliderProps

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

Add Compose's libraries in `package.json`:

```json
/// file: package.json
{
  "nativium": {
    "android": {
      "dependencies": ["androidx.compose.material3:material3:1.5.0"]
    }
  }
}
```

An Android `View` works too if you write a class that takes `(context: Context, events: SliderEvents)` and implements `SliderViewSpec`.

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

`props` gives each prop its default. Because each prop becomes a property and an attribute, `max="10"` and `slider.max = 10` do the same thing. A `Bindable` prop, such as `value`, works like an input's `value`: the attribute sets where it starts, and the property holds what the person picked.

Each event fires on the element as a DOM event, with the detail in `event.detail`, after `value` has taken the new value. An event whose result is `boolean` can be canceled: when a listener calls `preventDefault()`, the native side gets `false`. A `label` prop gets the text of `aria-label` or `aria-labelledby` unless you set it.

On iOS and Android, the element shows the native view. On the web, it calls `skeleton()` to build its content in its shadow root (`emit()` fires an event as the native side would). Give the element `appearance: base` in CSS to use the skeleton on iOS and Android too, so that the design looks the same everywhere. The element reads `appearance` when it enters the page and when its `class` or `style` attribute changes. `updated()` runs each time a prop changes. Because the element is `inline-block`, give it `display: block` to fill its row.

## Style it

Three CSS properties on the element reach the native view:

- `accent-color` tints the control, but with `auto` the control keeps the platform's tint.
- `color-scheme` picks the light or dark look of the control. Because the view takes the element's used color scheme, the control stays light in dark mode on a page that doesn't set `color-scheme`, the way form controls do in a browser.
- `font-size` scales the control's text. At `medium` (which follows the system text size), the control matches the system's own controls.

On iOS, the view gets them as its `tintColor`, its `overrideUserInterfaceStyle`, and the Dynamic Type size nearest to the element's font size, which UIKit controls and SwiftUI views follow without any code of yours. On Android, Compose content gets them from the composition: `isSystemInDarkTheme()` follows the element, `LocalDensity` carries the font scale, and `LocalNativeStyle.current.accent` holds the accent color (or `null` for `auto`). Material 3 controls take their colors from `MaterialTheme`, so pass the accent to the theme:

```kotlin
val scheme = if (isSystemInDarkTheme()) darkColorScheme() else lightColorScheme()
val accent = LocalNativeStyle.current.accent
MaterialTheme(colorScheme = if (accent == null) scheme else scheme.copy(primary = Color(accent))) {
  Slider(/* ... */)
}
```

An Android `View` that implements `NativeStyled` gets the same values in a `NativeStyle`.

The skeleton names its pieces with the `part` attribute and keeps its state in `data-state` on the element, so that a page can style it with `::part()` selectors. Put the skeleton's look in a stylesheet of its own, written with those selectors, so that an app can leave it out and still get a working skeleton. The shadow root keeps only the styles that the skeleton needs to work.

## Size and methods

Because the page measures the native view during layout, with the width that the element gets, a view whose height depends on its width comes out right. A `width` or a `height` in CSS wins over the measured size. If the size changes on its own, the native side calls `events.invalidateSize()`.

Everything in a view runs on the main thread, its asynchronous methods included. On iOS, the main thread measures the view while the page waits for its size on the JavaScript thread.

## HTML inside a native view

A prop typed `HTMLElement | null` hands an element from the page to the native view, which draws that element and everything inside it. Native code gets a `NativeSurface`, which is a `UIView` on iOS and a `View` on Android. The element leaves the page's flow while the view holds it, and taps, focus, and the screen reader reach it inside the view as they do on the page. The surface takes the width that the native layout gives it and is as tall as the element's content. When that height changes, it calls `onResize`; pass it `events.invalidateSize()`.

```ts
/// file: src/card.native.ts
import { defineView } from "@nativium/core/native";

export interface Card {
  props: { content: HTMLElement | null };
}

export default defineView<Card>("Card");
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

A prop typed `Element | null` points at an element without taking it out of the page. Native code gets a `NativeNode`, and `nativeAnchor(node)` returns the element's frame in window coordinates and the view it's drawn in, for a popover or a menu to point at. `nativePresenter()` returns the view controller on iOS, or the activity on Android, from which a view presents its own controller, dialog, or popup window.

## Views that present

A view that presents its content somewhere else, such as a sheet, a popover, or a menu, takes no place in the page. Declare it `NativePresentingView` (a protocol on iOS, an interface on Android). The host never embeds it in its element's box, so the element keeps the look the page gives it. Mount such a view on an element that is `display: contents`, or on one that the page draws itself, as `<select>` does with its picker.

These hooks help a view present, and the host calls each of them on the main thread:

- If the view implements `NativeFrameObserver`, the host calls its `nativeFrame()` after it applies each frame from the page and after a native scroll. On Android, it also calls it after a relayout. In that call, move the view to follow its anchor or lay out its surface again.
- `layOut(width:insets:)` on a `NativeSurface` (`layOut(width, insets)` on Android) lays the surface out at a width you choose, for a sheet or a popover that no native layout sizes. `detach()` gives the width back to the page. `contentSize` (`contentWidth` and `contentHeight` on Android) and `canvasColor` return the size and the background color of the surface's last frame.
- A surface's `onEscape` handles the escape gesture and the screen reader's dismiss action. Return `true` when you have handled them.
- When the app reloads, the host calls `close()` on every view instance, so that a controller or a dialog a view presented goes away with the page.
- On iOS, the page's long press gives way to any `UIContextMenuInteraction` whose delegate returns a configuration at that point. `nativeHit(at:in:)` returns the node under a point along with its ancestors. On Android, `nativeLongPress(node, handler)` claims the long presses on a node and passes the handler the point in the window.
- On iOS, `nativeImage(node, size:)` draws an SVG element into an image, for example the icon of a menu item.
- On Android, a surface's `page` returns a `NativePage`, which gives the page's view, density, dark mode, reduced motion setting, and safe area.

To present from an element, set `static presents = true` on its `NativeElement` class. The element then keeps the shadow root that its constructor builds, because the content it presents lives there, and mounts the view beside that content instead of in its place. From `viewProps()`, return the props that the element works out for itself, such as the element to present and whether it's open. An `on` function in `viewProps()` takes the view's event instead of the DOM event. Call `refresh()` when one of those props changes. The same pattern builds `<nv-dialog>`, `<nv-popover>`, and `<nv-menu>` from `@nativium/ui`.

An element that presents mounts its view only once `wantsView()` returns `true`. Override it to return whether the element is open, so that a closed dialog creates no native view until it first opens, the same way browsers keep a closed `<dialog>` out of rendering. Reading `isNative`, `mounted`, or `methods` mounts the view when `wantsView()` allows it. Once mounted, the view stays until the element leaves the page. A context menu returns `true` from the start, because its native gesture has to be in place before the first long press.

## On the web

A view that you show with `mount()` needs a web version, because a browser has no native code to run. An element's skeleton takes that role, so a view that you only use in an element can leave out `web`. Export a function that fills the element and returns the same three things as `mount()`:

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
