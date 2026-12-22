import Nativium

final class CameraModule: CameraSpec {
  func describe(options: Options) -> String {
    "west ios \(options.west)"
  }
}
