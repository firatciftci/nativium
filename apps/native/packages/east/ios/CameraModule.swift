import Nativium

final class CameraModule: CameraSpec {
  func describe(options: Options) -> String {
    "east ios \(options.east)"
  }
}
