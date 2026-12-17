plugins {
  id("com.android.library")
  `maven-publish`
}

group = "dev.nativium"
version = rootProject.version

android {
  namespace = "dev.nativium.credentials"
  compileSdk = 37

  defaultConfig {
    minSdk = 28
    consumerProguardFiles("consumer-rules.pro")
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
  compileOnly(project(":"))
  implementation("androidx.credentials:credentials:1.6.0")
  implementation("androidx.credentials:credentials-play-services-auth:1.6.0")
  implementation("com.google.android.gms:play-services-auth-api-phone:18.3.1")
  implementation("com.google.android.libraries.identity.googleid:googleid:1.2.1")
  implementation("com.google.android.material:material:1.14.0")
}
