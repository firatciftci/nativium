plugins {
  id("com.android.library")
  `maven-publish`
}

group = "dev.sveltenative"
version = rootProject.version

val hermesVersion = providers.gradleProperty("hermesVersion").get()
val abis = providers.gradleProperty("sveltenativeAbis").getOrElse("arm64-v8a,x86_64").split(",")
val repoRoot: File = rootDir.resolve("../..").canonicalFile
val nativeDir: File = layout.buildDirectory.dir("sveltenative-native").get().asFile
val dawnDir: File = File(System.getProperty("user.home"), ".cache/sveltenative/gpu-dawn")

android {
  namespace = "dev.sveltenative.gpu"
  compileSdk = 37
  ndkVersion = "29.0.14206865"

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
          "-DSN_GPU_DIR=${repoRoot.resolve("crates/gpu").invariantSeparatorsPath}",
          "-DSN_DAWN_DIR=${dawnDir.invariantSeparatorsPath}",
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

val buildGPU = tasks.register<Exec>("buildSvelteNativeGPU") {
  workingDir = repoRoot
  executable = "node"
  args("scripts/build-android-core.ts", "--package=sveltenative-gpu", nativeDir.path, hermesVersion, *abis.toTypedArray())
  environment("ANDROID_NDK_ROOT", androidComponents.sdkComponents.sdkDirectory.get().dir("ndk/${android.ndkVersion}").asFile.path)
}

val fetchDawn = tasks.register<Exec>("fetchDawn") {
  workingDir = repoRoot
  executable = "node"
  args("scripts/gpu/dawn.ts", *abis.map { "android-$it" }.toTypedArray())
}

tasks.configureEach {
  if (name.startsWith("configureCMake") || name.startsWith("buildCMake")) dependsOn(buildGPU, fetchDawn)
}
