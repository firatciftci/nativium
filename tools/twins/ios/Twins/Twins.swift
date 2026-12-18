import SwiftUI

@main
struct Twins: App {
  var body: some Scene {
    WindowGroup { Twin(name: UserDefaults.standard.string(forKey: "twin") ?? "") }
  }
}

struct Page<Content: View>: View {
  @ViewBuilder var content: Content

  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      Text("Twins").font(.largeTitle).accessibilityAddTraits(.isHeader)
      content
      Spacer()
    }
    .padding(16)
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

struct Twin: View {
  let name: String
  @State private var isOpen = true
  @State private var text = ""

  var body: some View {
    switch name {
    case "dialog":
      Page { Button("Edit") { isOpen = true } }
        .sheet(isPresented: $isOpen) {
          VStack(alignment: .leading, spacing: 16) {
            Text("Edit profile").font(.title2).accessibilityAddTraits(.isHeader)
            TextField("Name", text: $text)
            Button("Save") { isOpen = false }
          }
          .padding(24)
          .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
    case "menu":
      Page {
        Menu("Options") {
          Button("Profile") {}
          Button("Billing") {}
        }
      }
    case "navigation-bar":
      NavigationStack {
        Text("Mail")
          .padding(16)
          .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
          .navigationTitle("Inbox")
          .navigationSubtitle("3 unread")
          .navigationBarTitleDisplayMode(.inline)
          .toolbar {
            ToolbarItem(placement: .topBarLeading) { Button("Edit", systemImage: "pencil") {} }
            ToolbarItem(placement: .topBarTrailing) { Button("Compose", systemImage: "square.and.pencil") {} }
          }
      }
    default:
      Page { Text("No twin named \(name)") }
    }
  }
}
