plugins {
  id("com.android.library")
  `maven-publish`
}

group = "dev.nativium"
version = rootProject.version

android {
  namespace = "dev.nativium.billing"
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
  implementation("com.android.billingclient:billing:9.2.1")
}
