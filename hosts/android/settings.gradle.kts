pluginManagement {
  repositories {
    google()
    mavenCentral()
    gradlePluginPortal()
  }
}

dependencyResolutionManagement {
  repositories {
    exclusiveContent {
      forRepository { maven { url = uri(settingsDir.resolve("hermes")) } }
      filter { includeGroup("com.facebook.hermes") }
    }
    google()
    mavenCentral()
  }
}

rootProject.name = "nativium"
include(":gl")
include(":gpu")
include(":wasm")
include(":audio")
include(":recorder")
include(":subtle")
include(":decoders")
include(":webrtc")
include(":push")
include(":credentials")
include(":review")
include(":billing")
