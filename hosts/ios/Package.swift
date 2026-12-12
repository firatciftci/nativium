// swift-tools-version: 6.2

import Foundation
import PackageDescription

let angle = FileManager.default.fileExists(atPath: Context.packageDirectory + "/Frameworks/libGLESv2.xcframework")
  ? ["libEGL", "libGLESv2"]
  : []

let gpu = FileManager.default.fileExists(atPath: Context.packageDirectory + "/Frameworks/SvelteNativeGPU.xcframework")
  ? ["SvelteNativeGPU"]
  : []

let package = Package(
  name: "SvelteNative",
  platforms: [.iOS(.v26)],
  products: [
    .library(name: "SvelteNative", targets: ["SvelteNative"]),
    .library(name: "SvelteNativeGeolocation", targets: ["SvelteNativeGeolocation"]),
    .library(name: "SvelteNativeGL", targets: ["SvelteNativeGL"] + angle),
  ] + gpu.map { .library(name: $0, targets: [$0]) },
  dependencies: [
    .package(url: "https://github.com/kean/Nuke", exact: "14.0.0")
  ],
  targets: [
    .binaryTarget(name: "SvelteNativeCore", path: "Frameworks/SvelteNativeCore.xcframework"),
    .binaryTarget(name: "hermesvm", path: "Frameworks/hermesvm.xcframework"),
    .binaryTarget(name: "SvelteNativeGL", path: "Frameworks/SvelteNativeGL.xcframework"),
    .target(name: "SvelteNativeCrypto"),
    .target(
      name: "SvelteNativeEngine",
      dependencies: ["SvelteNativeCore", "SvelteNativeCrypto", "hermesvm"],
      cSettings: [.define("SN_TOUCHES", .when(configuration: .debug))],
      cxxSettings: [.headerSearchPath("../../Frameworks/hermes/include")],
      linkerSettings: [.linkedFramework("Security"), .linkedLibrary("compression"), .linkedLibrary("icucore")]
    ),
    .target(
      name: "SvelteNative",
      dependencies: ["SvelteNativeEngine", "SvelteNativeCore", .product(name: "Nuke", package: "Nuke")],
      swiftSettings: [.treatAllWarnings(as: .error)],
      linkerSettings: [.linkedLibrary("sqlite3")]
    ),
    .target(
      name: "SvelteNativeGeolocation",
      dependencies: ["SvelteNative"],
      swiftSettings: [.treatAllWarnings(as: .error)],
      linkerSettings: [.linkedFramework("CoreLocation")]
    ),
  ] + (angle + gpu).map { .binaryTarget(name: $0, path: "Frameworks/\($0).xcframework") },
  cxxLanguageStandard: .cxx20
)
