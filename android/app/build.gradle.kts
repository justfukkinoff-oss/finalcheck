plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.finalcheck.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.finalcheck.app"
        minSdk = 26
        targetSdk = 35
        versionCode = 3
        versionName = "1.1.0"

        // The release APK is arm64 only.
        ndk {
            abiFilters += listOf("arm64-v8a")
        }
    }

    buildTypes {
        debug {
            isMinifyEnabled = false
            // Debug builds use the standard Android debug key. No signing
            // secret or keystore is expected until a release version exists.
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            // Intentionally unsigned: release builds are not distributed yet.
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        buildConfig = true
    }

    packaging {
        resources {
            excludes += setOf("META-INF/*.version", "META-INF/LICENSE*", "META-INF/NOTICE*")
        }
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.webkit:webkit:1.12.1")
}

/* The app UI lives at the repository root so the same files are reviewed in one place.
   They are copied into the APK at build time. */
val repoRoot = rootProject.projectDir.parentFile

val syncWebAssets by tasks.registering(Copy::class) {
    from(repoRoot) {
        include(
            "index.html",
            "boot.js",
            "app.css",
            "app.js",
            "engine.js",
            "rules.js",
            "research.js",
            "ai.js",
            "keys.js",
            "pdf-lib.min.js",
            "pdf.min.mjs",
            "pdf.worker.min.mjs",
            "pdfjs-init.mjs",
            "jszip.min.js",
            "icon-192.png",
            "icon-512.png",
            "apple-touch-icon.png",
            "guide.html",
            "site.html",
            "guide-*.jpg",
            "ocr/**"
        )
    }
    into(layout.projectDirectory.dir("src/main/assets/www"))
    doFirst {
        /* Start clean so a renamed or deleted file cannot linger in the APK. */
        layout.projectDirectory.dir("src/main/assets/www").asFile.deleteRecursively()
    }
}

tasks.named("preBuild") {
    dependsOn(syncWebAssets)
}
