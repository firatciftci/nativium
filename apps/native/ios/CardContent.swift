import Nativium
import SwiftUI
import UIKit

struct CardContent: CardContentSpec {
  let props: CardObservableProps
  let events: CardEvents

  var body: some View {
    if let surface = props.content {
      Surface(surface: surface) { events.invalidateSize() }
        .padding(12)
        .background(.thinMaterial, in: RoundedRectangle(cornerRadius: 12))
    }
  }
}

private struct Surface: UIViewRepresentable {
  let surface: NativeSurface
  let onResize: () -> Void

  func makeUIView(context: Context) -> NativeSurface {
    surface
  }

  func updateUIView(_ surface: NativeSurface, context: Context) {
    surface.onResize = onResize
  }
}
