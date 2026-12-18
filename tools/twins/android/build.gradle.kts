plugins {
  id("com.android.application") version "9.5.3"
  id("org.jetbrains.kotlin.plugin.compose") version "2.5.0"
}

android {
  namespace = "dev.nativium.twins"
  compileSdk = 37
  compileSdkMinor = 1

  defaultConfig {
    applicationId = "dev.nativium.twins"
    minSdk = 28
    targetSdk = 37
    versionCode = 1
    versionName = "1.0"
  }

  buildFeatures { compose = true }

  compileOptions {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
  }
}

dependencies {
  implementation(platform("androidx.compose:compose-bom:2026.11.01"))
  implementation("androidx.activity:activity-compose:1.13.0")
  implementation("androidx.compose.material3:material3")
}
