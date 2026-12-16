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

android {
  namespace = "dev.nativium.recorder"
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
        )
      }
    }
  }

  buildFeatures {
    prefab = true
  }

  packaging {
    jniLibs {
      excludes += listOf("**/libjsi.so", "**/libc++_shared.so", "**/libhermesvm.so")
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

dependencies {
  implementation("com.facebook.hermes:hermes-android:$hermesVersion")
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

val buildRecorder = tasks.register<Exec>("buildNativiumRecorder") {
  workingDir = repoRoot
  executable = "node"
  args("scripts/build-android-core.ts", "--package=nativium-recorder", nativeDir.path, hermesVersion, *abis.toTypedArray())
  environment("ANDROID_NDK_ROOT", androidComponents.sdkComponents.sdkDirectory.get().dir("ndk/${android.ndkVersion}").asFile.path)
}

tasks.configureEach {
  if (name.startsWith("configureCMake") || name.startsWith("buildCMake")) dependsOn(buildRecorder)
}
