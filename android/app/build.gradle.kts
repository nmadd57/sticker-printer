plugins {
    id("com.android.application")
}

// Release builds take their version from the tag (android-vX.Y.Z).
val appVersion = System.getenv("APP_VERSION")?.takeIf { it.isNotBlank() } ?: "0.0.1"
val (major, minor, patch) = appVersion.split(".").map { it.toInt() }
val keystore: String? = System.getenv("ANDROID_KEYSTORE")

android {
    namespace = "build.sticker.app"
    compileSdk = 36

    defaultConfig {
        applicationId = "build.sticker.app"
        minSdk = 29
        targetSdk = 36
        versionCode = major * 10000 + minor * 100 + patch
        versionName = appVersion
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    signingConfigs {
        if (keystore != null) {
            create("release") {
                storeFile = file(keystore)
                storeType = "pkcs12"
                storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("ANDROID_KEY_ALIAS")
                keyPassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
                enableV2Signing = true
                // v3 allows the signing key to be rotated later.
                enableV3Signing = true
            }
        }
    }

    buildTypes {
        release {
            // No shrinking: the code is small and what is tested is what ships.
            isMinifyEnabled = false
            signingConfig = signingConfigs.findByName("release")
        }
    }

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    // Google's encrypted list of dependencies is only readable by Google Play.
    dependenciesInfo {
        includeInApk = false
        includeInBundle = false
    }

    lint {
        abortOnError = true
        // Newer versions are reported by Dependabot, not by failing the build.
        disable += setOf("GradleDependency", "NewerVersionAvailable", "AndroidGradlePluginVersion", "OldTargetApi")
    }
}

// The web app is copied in by scripts/build-android-assets.py.
val checkWebAssets by tasks.registering {
    val index = layout.projectDirectory.file("src/main/assets/www/index.html").asFile
    doLast {
        require(index.isFile) { "Web assets are missing. Run: python3 scripts/build-android-assets.py" }
    }
}
tasks.named("preBuild") { dependsOn(checkWebAssets) }

dependencies {
    implementation("androidx.activity:activity-ktx:1.13.0")
    implementation("androidx.webkit:webkit:1.18.0")

    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test:runner:1.7.0")
    androidTestImplementation("androidx.test.ext:junit:1.3.0")
}
