import NativiumCore
import UIKit

enum AppleColors {
  private static let colors: Array<(String, UIColor, Bool, CGFloat)> = [
    ("header-text", .label, false, 1),
    ("text-background", .systemBackground, false, 1),
    ("control-background", .systemBackground, false, 1),
    ("placeholder-text", .placeholderText, false, 1),
    ("label", .label, false, 1),
    ("secondary-label", .secondaryLabel, false, 1),
    ("tertiary-label", .tertiaryLabel, false, 1),
    ("quaternary-label", .quaternaryLabel, false, 1),
    ("grid", .separator, false, 1),
    ("separator", .separator, false, 1),
    ("container-border", .separator, false, 1),
    ("background", .systemBackground, false, 1),
    ("secondary-background", .secondarySystemBackground, false, 1),
    ("tertiary-background", .tertiarySystemBackground, false, 1),
    ("grouped-background", .systemGroupedBackground, false, 1),
    ("secondary-grouped-background", .secondarySystemGroupedBackground, false, 1),
    ("tertiary-grouped-background", .tertiarySystemGroupedBackground, false, 1),
    ("blue", .systemBlue, false, 1),
    ("brown", .systemBrown, false, 1),
    ("gray", .systemGray, false, 1),
    ("green", .systemGreen, false, 1),
    ("orange", .systemOrange, false, 1),
    ("pink", .systemPink, false, 1),
    ("purple", .systemPurple, false, 1),
    ("red", .systemRed, false, 1),
    ("yellow", .systemYellow, false, 1),
    ("indigo", .systemIndigo, false, 1),
    ("teal", .systemTeal, false, 1),
    ("opaque-fill", .systemFill, true, 1),
    ("opaque-secondary-fill", .secondarySystemFill, true, 1),
    ("opaque-secondary-fill-disabled", .secondarySystemFill, true, 0.75),
    ("opaque-tertiary-fill", .tertiarySystemFill, true, 1),
    ("opaque-separator", .separator, true, 1),
  ]

  static func apply(to core: OpaquePointer?) {
    let sRGB = CGColorSpace(name: CGColorSpace.sRGB)
    for (name, color, opaque, opacity) in colors {
      var values = [false, true].flatMap { contrast in
        [false, true].map { dark in
          let traits = UITraitCollection(mutations: {
            $0.userInterfaceStyle = dark ? .dark : .light
            $0.userInterfaceLevel = .base
            $0.accessibilityContrast = contrast ? .high : .normal
          })
          return rgba(color.resolvedColor(with: traits).cgColor, sRGB, opaque: opaque, dark: dark, opacity: opacity)
        }
      }
      var keyword = "-apple-system-\(name)"
      keyword.withUTF8 { bytes in
        sn_core_set_apple_color(core, SnStr(ptr: bytes.baseAddress, len: bytes.count), &values)
      }
    }
  }

  private static func rgba(_ color: CGColor, _ space: CGColorSpace?, opaque: Bool, dark: Bool, opacity: CGFloat) -> UInt32 {
    let components = space.flatMap { color.converted(to: $0, intent: .defaultIntent, options: nil) }?.components ?? [0, 0, 0, 1]
    let byte = { (value: CGFloat) in Int((min(max(value, 0), 1) * 255).rounded()) }
    let channels = components.count >= 4 ? components : [components[0], components[0], components[0], components.last ?? 1]
    var (r, g, b, a) = (byte(channels[0]), byte(channels[1]), byte(channels[2]), byte(channels[3]))
    if opacity < 1 { a = byte(CGFloat(a) / 255 * opacity) }
    if opaque && a < 255 && a > 0 {
      let backdrop = dark ? 0 : 255
      let blend = { (source: Int) in (backdrop * (255 - a) + a * source) / 255 }
      (r, g, b, a) = (blend(r), blend(g), blend(b), 255)
    } else if opaque && a == 0 {
      let backdrop = dark ? 0 : 255
      (r, g, b, a) = (backdrop, backdrop, backdrop, 255)
    }
    return UInt32(r) << 24 | UInt32(g) << 16 | UInt32(b) << 8 | UInt32(a)
  }
}
