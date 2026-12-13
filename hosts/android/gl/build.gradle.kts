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
val angleDir: File = File(System.getProperty("user.home"), ".cache/nativium/gpu")
val jniDir: File = layout.buildDirectory.dir("angle").get().asFile
val angleTargets = mapOf("arm64-v8a" to "android-arm64", "x86_64" to "android-x64")

android {
  namespace = "dev.nativium.gl"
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
          "-DSN_GL_DIR=${repoRoot.resolve("crates/gl").invariantSeparatorsPath}",
        )
      }
    }
  }

  sourceSets.getByName("main") {
    jniLibs.srcDir(jniDir)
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

val buildGL = tasks.register<Exec>("buildNativiumGL") {
  workingDir = repoRoot
  executable = "node"
  args("scripts/build-android-core.ts", "--package=nativium-gl", nativeDir.path, hermesVersion, *abis.toTypedArray())
  environment("ANDROID_NDK_ROOT", androidComponents.sdkComponents.sdkDirectory.get().dir("ndk/${android.ndkVersion}").asFile.path)
}

val copyAngle = tasks.register("copyAngle") {
  doLast {
    for (abi in abis) {
      val source = angleDir.resolve(angleTargets[abi] ?: "")
      if (!source.resolve("libGLESv2_angle.so").exists()) {
        logger.warn("ANGLE isn't built for $abi, so WebGL contexts are null there; run pnpm gpu:angle")
        continue
      }
      copy {
        from(source)
        include("*.so")
        into(jniDir.resolve(abi))
      }
    }
  }
}

tasks.configureEach {
  if (name.startsWith("configureCMake") || name.startsWith("buildCMake")) dependsOn(buildGL)
  if (name == "preBuild") dependsOn(copyAngle)
}
