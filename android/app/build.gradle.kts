import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

/* The web app in the repository root is the source of truth.
   It is copied into the APK at build time, so there is one copy of every file. */
val repoRoot: File = rootProject.projectDir.parentFile
val webAssets = layout.buildDirectory.dir("generated/webAssets")

val syncWebAssets = tasks.register<Sync>("syncWebAssets") {
    group = "build"
    description = "Copies the FinalCheck web app into the Android assets folder."
    from(repoRoot) {
        include(
            "index.html", "app.css", "app.js", "boot.js", "native.js",
            "engine.js", "rules.js", "research.js", "keys.js", "license-pub.js",
            "jszip.min.js", "pdf-lib.min.js", "pdf.min.mjs", "pdf.worker.min.mjs",
            "pdfjs-init.mjs", "manifest.webmanifest", "sw.js",
            "icon-192.png", "icon-512.png", "icon-maskable-512.png", "apple-touch-icon.png",
            "guide.html", "site.html", "guide-*.jpg"
        )
    }
    into(webAssets)
}

android {
    namespace = "com.finalcheck.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.finalcheck.app"
        minSdk = 24
        targetSdk = 35
        versionCode = 11
        versionName = "1.1.0"

        /* One ABI only: 64-bit ARM, which is every phone this ships to. */
        ndk {
            abiFilters += listOf("arm64-v8a")
        }
        resourceConfigurations += listOf("en")
    }

    buildTypes {
        debug {
            isMinifyEnabled = false
            isDebuggable = true
            /* Signed with the standard debug key. No release key is expected or used. */
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            /* Left unsigned on purpose: release signing is not configured. */
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    sourceSets["main"].assets.srcDir(webAssets)

    buildFeatures {
        buildConfig = true
    }

    packaging {
        resources.excludes += setOf("/META-INF/{AL2.0,LGPL2.1}")
    }

    lint {
        abortOnError = false
        checkReleaseBuilds = false
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_17)
    }
}

tasks.named("preBuild") {
    dependsOn(syncWebAssets)
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.webkit:webkit:1.11.0")
    implementation("androidx.browser:browser:1.8.0")
}
