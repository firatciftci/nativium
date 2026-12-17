// swift-tools-version: 6.2

import Foundation
import PackageDescription

let angle = FileManager.default.fileExists(atPath: Context.packageDirectory + "/Frameworks/libGLESv2.xcframework")
  ? ["libEGL", "libGLESv2"]
  : []

let optional = ["NativiumAudio", "NativiumGPU", "NativiumRecorder", "NativiumWasm", "NativiumWebRTC"].filter {
  FileManager.default.fileExists(atPath: Context.packageDirectory + "/Frameworks/\($0).xcframework")
}

let cdp = FileManager.default.fileExists(atPath: Context.packageDirectory + "/CDP")

let package = Package(
  name: "Nativium",
  platforms: [.iOS(.v26)],
  products: [
    .library(name: "Nativium", targets: ["Nativium"]),
    .library(name: "NativiumGeolocation", targets: ["NativiumGeolocation"]),
    .library(name: "NativiumSpeech", targets: ["NativiumSpeech"]),
    .library(name: "NativiumCapture", targets: ["NativiumCapture"]),
    .library(name: "NativiumContacts", targets: ["NativiumContacts"]),
    .library(name: "NativiumCredentials", targets: ["NativiumCredentials"]),
    .library(name: "NativiumReview", targets: ["NativiumReview"]),
    .library(name: "NativiumAppleSignIn", targets: ["NativiumAppleSignIn"]),
    .library(name: "NativiumPurchases", targets: ["NativiumPurchases"]),
    .library(name: "NativiumServiceExtension", targets: ["NativiumServiceExtension"]),
    .library(name: "NativiumShareExtension", targets: ["NativiumShareExtension"]),
    .library(name: "NativiumGL", targets: ["NativiumGL"] + angle),
  ] + optional.map { .library(name: $0, targets: [$0]) },
  dependencies: [
    .package(url: "https://github.com/kean/Nuke", exact: "14.0.0")
  ],
  targets: [
    .binaryTarget(name: "NativiumCore", path: "Frameworks/NativiumCore.xcframework"),
    .binaryTarget(
      name: "hermesvm",
      path: cdp ? "Frameworks/hermes-cdp/hermesvm.xcframework" : "Frameworks/hermesvm.xcframework"
    ),
    .binaryTarget(name: "NativiumGL", path: "Frameworks/NativiumGL.xcframework"),
    .target(name: "NativiumCrypto"),
    .target(
      name: "NativiumEngine",
      dependencies: ["NativiumCore", "NativiumCrypto", "hermesvm"],
      cSettings: [.define("SN_TOUCHES", .when(configuration: .debug))],
      cxxSettings: [.headerSearchPath("../../Frameworks/hermes/include")] + (cdp ? [.define("NATIVIUM_CDP")] : []),
      linkerSettings: [.linkedFramework("Security"), .linkedLibrary("compression"), .linkedLibrary("icucore")]
    ),
    .target(
      name: "NativiumServiceExtension",
      dependencies: ["NativiumEngine"],
      swiftSettings: [.treatAllWarnings(as: .error)],
      linkerSettings: [.linkedLibrary("sqlite3"), .linkedFramework("UserNotifications")]
    ),
    .target(
      name: "NativiumShareExtension",
      swiftSettings: [.treatAllWarnings(as: .error)]
    ),
    .target(
      name: "Nativium",
      dependencies: ["NativiumEngine", "NativiumCore", "NativiumServiceExtension", .product(name: "Nuke", package: "Nuke")],
      swiftSettings: [.treatAllWarnings(as: .error)],
      linkerSettings: [.linkedLibrary("sqlite3")]
    ),
    .target(
      name: "NativiumGeolocation",
      dependencies: ["Nativium"],
      swiftSettings: [.treatAllWarnings(as: .error)],
      linkerSettings: [.linkedFramework("CoreLocation")]
    ),
    .target(
      name: "NativiumSpeech",
      dependencies: ["Nativium"],
      swiftSettings: [.treatAllWarnings(as: .error)],
      linkerSettings: [.linkedFramework("Speech")]
    ),
    .target(
      name: "NativiumCapture",
      dependencies: ["Nativium", "NativiumCore"],
      swiftSettings: [.treatAllWarnings(as: .error)],
      linkerSettings: [.linkedFramework("AVFoundation"), .linkedFramework("CoreMedia"), .linkedFramework("CoreVideo")]
    ),
    .target(
      name: "NativiumContacts",
      dependencies: ["Nativium"],
      swiftSettings: [.treatAllWarnings(as: .error)],
      linkerSettings: [.linkedFramework("Contacts"), .linkedFramework("ContactsUI")]
    ),
    .target(
      name: "NativiumCredentials",
      dependencies: ["Nativium"],
      swiftSettings: [.treatAllWarnings(as: .error)],
      linkerSettings: [.linkedFramework("AuthenticationServices")]
    ),
    .target(
      name: "NativiumAppleSignIn",
      dependencies: ["Nativium"],
      swiftSettings: [.treatAllWarnings(as: .error)],
      linkerSettings: [.linkedFramework("AuthenticationServices")]
    ),
    .target(
      name: "NativiumReview",
      dependencies: ["Nativium"],
      swiftSettings: [.treatAllWarnings(as: .error)],
      linkerSettings: [.linkedFramework("StoreKit")]
    ),
    .target(
      name: "NativiumPurchases",
      dependencies: ["Nativium"],
      swiftSettings: [.treatAllWarnings(as: .error)],
      linkerSettings: [.linkedFramework("StoreKit")]
    ),
  ] + (angle + optional).map { .binaryTarget(name: $0, path: "Frameworks/\($0).xcframework") },
  cxxLanguageStandard: .cxx20
)
