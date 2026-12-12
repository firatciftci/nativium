---
title: Native views
---

A native view puts a map, a camera preview, or any other UIKit, SwiftUI, Android, or Compose view in the page. It fills an element that you place and size with CSS.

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

## Size and methods

The element takes the natural size of the native view, unless you give it a `width` or a `height` in CSS. If the natural size changes on its own, the native side calls `events.invalidateSize()`.

Everything in a view runs on the main thread, its asynchronous methods included.

## On the web

A view needs a web version, because a browser has no native code to run. Export a function that fills the element and returns the same three things as `mount()`:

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
