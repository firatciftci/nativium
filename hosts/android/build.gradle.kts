import groovy.json.JsonSlurper

plugins {
  id("com.android.library") version "9.5.3"
  id("org.jetbrains.kotlin.android") version "2.5.0" apply false
  `maven-publish`
}

group = "dev.nativium"
version = (JsonSlurper().parse(file("package.json")) as Map<*, *>)["version"] as String

val hermesVersion = providers.gradleProperty("hermesVersion").get()
val abis = providers.gradleProperty("nativiumAbis").getOrElse("arm64-v8a,x86_64").split(",")
val repoRoot: File = rootDir.resolve("../..").canonicalFile
val nativeDir: File = layout.buildDirectory.dir("nativium-native").get().asFile

android {
  namespace = "dev.nativium"
  compileSdk = 37
  ndkVersion = "30.0.16248370"

  defaultConfig {
    minSdk = 28
    consumerProguardFiles("consumer-rules.pro")
    ndk {
      abiFilters += abis
    }
    externalNativeBuild {
      cmake {
        arguments += listOf(
          "-DANDROID_STL=c++_shared",
          "-DSN_NATIVE_DIR=${nativeDir.invariantSeparatorsPath}",
          "-DSN_HERMES_VERSION=$hermesVersion",
          "-DSN_JS_THREAD=${providers.gradleProperty("nativiumJsThread").getOrElse("OFF")}",
          "-DSN_CORE_INCLUDE=${repoRoot.resolve("crates/core/include").invariantSeparatorsPath}",
        )
      }
    }
  }

  buildFeatures {
    prefab = true
  }

  packaging {
    jniLibs {
      excludes += "**/libhermesvm.so"
    }
  }

  externalNativeBuild {
    cmake {
      path = file("src/main/cpp/CMakeLists.txt")
      version = "4.1.2"
    }
  }

  compileOptions {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
  }

  publishing {
    singleVariant("release")
  }
}

kotlin {
  explicitApi()
  compilerOptions {
    allWarningsAsErrors = true
    optIn.add("dev.nativium.DevApi")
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
      url = uri(layout.projectDirectory.dir("maven"))
    }
  }
}

dependencies {
  implementation("com.facebook.hermes:hermes-android:$hermesVersion")
  implementation("com.facebook.soloader:nativeloader:0.12.1")
  implementation("androidx.core:core:1.19.1")
  implementation("androidx.browser:browser:1.10.0")
  implementation("androidx.webkit:webkit:1.17.0")
  api("androidx.activity:activity:1.13.0")
  api("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.11.0")
  api("com.squareup.okhttp3:okhttp:5.5.1")
  implementation("androidx.exifinterface:exifinterface:1.4.2")
  implementation("com.google.android.material:material:1.14.0")
  implementation("io.coil-kt.coil3:coil-core:3.6.3")
  implementation("io.coil-kt.coil3:coil-network-okhttp:3.6.3")
  compileOnly("androidx.media3:media3-exoplayer:1.11.1")
  compileOnly("androidx.media3:media3-exoplayer-hls:1.11.1")
  compileOnly("androidx.media3:media3-ui:1.11.1")
}

val buildCore = tasks.register<Exec>("buildNativiumCore") {
  workingDir = repoRoot
  executable = "node"
  args("scripts/build-android-core.ts", nativeDir.path, hermesVersion, *abis.toTypedArray())
  environment("ANDROID_NDK_ROOT", androidComponents.sdkComponents.sdkDirectory.get().dir("ndk/${android.ndkVersion}").asFile.path)
}

tasks.configureEach {
  if (name.startsWith("configureCMake") || name.startsWith("buildCMake")) dependsOn(buildCore)
}
