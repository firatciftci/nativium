// swift-tools-version: 6.2

import Foundation
import PackageDescription

func exists(_ path: String) -> Bool {
  FileManager.default.fileExists(atPath: Context.packageDirectory + "/" + path)
}

let angle = exists("Frameworks/libGLESv2.xcframework") ? ["libEGL", "libGLESv2"] : []

let optional = ["NativiumAudio", "NativiumGPU", "NativiumRecorder", "NativiumSubtle", "NativiumWasm", "NativiumWebP", "NativiumWebRTC"].filter {
  exists("Frameworks/\($0).xcframework")
}

let cdp = exists("CDP")

let isPrebuilt = !exists("Sources")

let units: [(name: String, frameworks: [String])] = [
  ("NativiumGeolocation", ["CoreLocation"]),
  ("NativiumSpeech", ["Speech"]),
  ("NativiumCapture", ["AVFoundation", "CoreMedia", "CoreVideo"]),
  ("NativiumContacts", ["Contacts", "ContactsUI"]),
  ("NativiumCredentials", ["AuthenticationServices"]),
  ("NativiumReview", ["StoreKit"]),
  ("NativiumAppleSignIn", ["AuthenticationServices"]),
  ("NativiumPurchases", ["StoreKit"]),
]

let shared: [Target] = [
  .binaryTarget(name: "NativiumCore", path: "Frameworks/NativiumCore.xcframework"),
  .binaryTarget(
    name: "hermesvm",
    path: cdp ? "Frameworks/hermes-cdp/hermesvm.xcframework" : "Frameworks/hermesvm.xcframework"
  ),
  .binaryTarget(name: "NativiumGL", path: "Frameworks/NativiumGL.xcframework"),
] + (angle + optional).map { .binaryTarget(name: $0, path: "Frameworks/\($0).xcframework") }

let sources: [Target] = [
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
    dependencies: ["NativiumEngine", "NativiumCore"],
    swiftSettings: [.treatAllWarnings(as: .error)],
    linkerSettings: [.linkedLibrary("sqlite3"), .linkedFramework("UserNotifications")]
  ),
  .target(name: "NativiumShareExtension", swiftSettings: [.treatAllWarnings(as: .error)]),
  .target(
    name: "Nativium",
    dependencies: ["NativiumEngine", "NativiumCore", "NativiumServiceExtension", .product(name: "Nuke", package: "Nuke")],
    swiftSettings: [.treatAllWarnings(as: .error)],
    linkerSettings: [.linkedLibrary("sqlite3")]
  ),
] + units.map { unit in
  .target(
    name: unit.name,
    dependencies: unit.name == "NativiumCapture" ? ["Nativium", "NativiumCore"] : ["Nativium"],
    swiftSettings: [.treatAllWarnings(as: .error)],
    linkerSettings: unit.frameworks.map { .linkedFramework($0) }
  )
}

let host = ["NativiumEngine", "NativiumCrypto", "NativiumServiceExtension", "NativiumShareExtension", "Nativium", "Nuke"]
  + units.map(\.name)
let engine = ["NativiumEngine", "NativiumCrypto", "NativiumCore", "hermesvm"]

let prebuilt: [Target] = host.map {
  .binaryTarget(name: $0, path: "Frameworks/Host/\(cdp ? "Debug" : "Release")/\($0).xcframework")
}

func product(_ name: String, _ closure: [String]) -> Product {
  .library(name: name, targets: isPrebuilt ? closure : [name])
}

let package = Package(
  name: "Nativium",
  platforms: [.iOS(.v26)],
  products: [
    product("Nativium", ["Nativium", "NativiumServiceExtension", "Nuke"] + engine),
    product("NativiumServiceExtension", ["NativiumServiceExtension"] + engine),
    product("NativiumShareExtension", ["NativiumShareExtension"]),
    .library(name: "NativiumGL", targets: ["NativiumGL"] + angle),
  ] + units.map { product($0.name, [$0.name]) } + optional.map { .library(name: $0, targets: [$0]) },
  dependencies: isPrebuilt ? [] : [.package(url: "https://github.com/kean/Nuke", exact: "14.0.0")],
  targets: shared + (isPrebuilt ? prebuilt : sources),
  cxxLanguageStandard: .cxx20
)
