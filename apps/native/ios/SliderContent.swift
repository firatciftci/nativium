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
        events.change(SliderChange(value: next))
      })
    let range = props.min...Swift.max(props.min, props.max)
    Group {
      if props.step > 0 {
        Slider(value: value, in: range, step: props.step)
      } else {
        Slider(value: value, in: range)
      }
    }
    .accessibilityLabel(props.label)
  }

  static func reset(props: SliderObservableProps, events: SliderEvents) {
    props.value = props.min
    events.change(SliderChange(value: props.min))
  }
}
