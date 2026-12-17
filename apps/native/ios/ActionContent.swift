import Nativium
import SwiftUI

struct ActionContent: ActionContentSpec {
  let props: ActionObservableProps
  let events: ActionEvents

  var body: some View {
    Button(props.text) { events.press() }
      .buttonStyle(.borderedProminent)
  }
}
