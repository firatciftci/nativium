plugins {
  id("com.android.library")
  `maven-publish`
}

group = "dev.nativium"
version = rootProject.version

val hermesVersion = providers.gradleProperty("hermesVersion").get()
val abis = providers.gradleProperty("nativiumAbis").getOrElse("arm64-v8a,x86_64").split(",")
val repoRoot: File = rootDir.resolve("../..").canonicalFile
val nativeDir: File = layout.buildDirectory.dir("nativium-native").get().asFile
val webrtcDir: File = File(System.getProperty("user.home"), ".cache/nativium/webrtc")

android {
  namespace = "dev.nativium.webrtc"
  compileSdk = 37
  ndkVersion = "30.0.16248370"

  defaultConfig {
    minSdk = 28
    ndk {
      abiFilters += abis
    }
    externalNativeBuild {
      cmake {
        arguments += listOf(
          "-DANDROID_STL=c++_shared",
          "-DSN_NATIVE_DIR=${nativeDir.invariantSeparatorsPath}",
          "-DSN_HERMES_VERSION=$hermesVersion",
          "-DSN_REPO_DIR=${repoRoot.invariantSeparatorsPath}",
          "-DSN_WEBRTC_DIR=${webrtcDir.invariantSeparatorsPath}",
        )
      }
    }
  }

  packaging {
    jniLibs {
      excludes += listOf("**/libjsi.so", "**/libc++_shared.so")
    }
  }

  externalNativeBuild {
    cmake {
      path = file("src/main/cpp/CMakeLists.txt")
      version = "4.1.2"
    }
  }

  publishing {
    singleVariant("release")
  }
}

publishing {
  publications {
    register<MavenPublication>("release") {
      afterEvaluate { from(components["release"]) }
    }
  }
  repositories {
    maven {
      name = "package"
      url = uri(rootProject.layout.projectDirectory.dir("maven"))
    }
  }
}

val buildJSI = tasks.register<Exec>("prepareNativiumJSI") {
  workingDir = repoRoot
  executable = "node"
  args("scripts/build-android-core.ts", "--jsi-only", nativeDir.path, hermesVersion, *abis.toTypedArray())
  environment("ANDROID_NDK_ROOT", androidComponents.sdkComponents.sdkDirectory.get().dir("ndk/${android.ndkVersion}").asFile.path)
}

tasks.configureEach {
  if (name.startsWith("configureCMake") || name.startsWith("buildCMake")) dependsOn(buildJSI)
}
