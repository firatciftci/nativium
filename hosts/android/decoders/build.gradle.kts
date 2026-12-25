plugins {
  id("com.android.library")
  `maven-publish`
}

group = "dev.nativium"
version = rootProject.version

val abis = providers.gradleProperty("nativiumAbis").getOrElse("arm64-v8a,x86_64").split(",")
val repoRoot: File = rootDir.resolve("../..").canonicalFile
val nativeDir: File = layout.buildDirectory.dir("nativium-native").get().asFile

android {
  namespace = "dev.nativium.decoders"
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
        )
      }
    }
  }

  sourceSets.getByName("main") {
    java.srcDir(nativeDir.resolve("decoders/media3/decoder_vp9/src/main/java"))
    java.srcDir(nativeDir.resolve("decoders/media3/decoder_av1/src/main/java"))
  }

  packaging {
    jniLibs {
      excludes += listOf("**/libc++_shared.so")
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

dependencies {
  implementation("androidx.media3:media3-exoplayer:1.11.1")
  implementation("androidx.media3:media3-exoplayer-hls:1.11.1")
  implementation("androidx.media3:media3-ui:1.11.1")
  compileOnly("androidx.annotation:annotation:1.11.0")
  constraints {
    implementation("com.google.guava:guava:33.8.0-android") {
      because("Media3 asks for 33.3.1, which GHSA-xxph-c9ww-hj94 affects")
    }
  }
}

val buildDecoders = tasks.register<Exec>("buildNativiumDecoders") {
  workingDir = repoRoot
  executable = "node"
  args("scripts/build-android-decoders.ts", nativeDir.path, *abis.toTypedArray())
  environment("ANDROID_NDK_ROOT", androidComponents.sdkComponents.sdkDirectory.get().dir("ndk/${android.ndkVersion}").asFile.path)
}

tasks.configureEach {
  if (name == "preBuild" || name.startsWith("configureCMake") || name.startsWith("buildCMake")) dependsOn(buildDecoders)
}
