plugins {
    id("com.android.application")
    kotlin("plugin.compose")
    id("io.github.takahirom.roborazzi")
}

// Номер версии один на всё: version.txt. 1.2.3 превращается в versionCode 10203.
val ver = (findProperty("hkVersion") as String?) ?: rootProject.file("version.txt").readText().trim()
val code = ver.split('.').map(String::toInt).let { (a, b, c) -> a * 10000 + b * 100 + c }

android {
    namespace = "site.healk.app"
    compileSdk { version = release(37) { minorApiLevel = 1 } }
    defaultConfig {
        applicationId = "site.healk.patient"   // то же имя, что у оболочки из android/: настоящая сборка однажды встанет поверх неё
        minSdk = 26
        targetSdk = 36
        versionCode = code
        versionName = ver
        buildConfigField("String", "SERVER", "\"${project.findProperty("hkServer") ?: "https://healk.site"}\"")
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        ndk { abiFilters += listOf("arm64-v8a", "armeabi-v7a", "x86_64") }
    }
    buildFeatures { compose = true; buildConfig = true }
    buildTypes {
        // Проверочная сборка ставится рядом с настоящей и подписана временным ключом.
        // Временный ключ у каждой сборки свой, обновить её нечем, поэтому новые версии она не ищет. Адрес -PhkUpdates нужен проверке на эмуляторе.
        debug { applicationIdSuffix = ".native"; buildConfigField("String", "UPDATES", "\"${project.findProperty("hkUpdates") ?: ""}\"") }
        release { buildConfigField("String", "UPDATES", "\"https://github.com/renbeku/hk-dev/releases/download/android-native/\""); isMinifyEnabled = true; isShrinkResources = true; proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro") }
    }
    sourceSets { for (t in listOf("test", "androidTest")) getByName(t).kotlin.srcDir("src/uiTest/kotlin") }   // один путь по экранам для компьютера и эмулятора
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    packaging { resources.excludes += setOf("META-INF/{AL2.0,LGPL2.1}", "META-INF/versions/9/OSGI-INF/MANIFEST.MF") }
    lint { abortOnError = true; checkDependencies = false; disable += "UnusedResources" }   // значки собираются из сайта все сразу, лишние убирает сборка релиза
    testOptions { unitTests { isIncludeAndroidResources = true; all { it.maxHeapSize = "3g"; it.systemProperty("robolectric.pixelCopyRenderMode", "hardware"); it.systemProperty("robolectric.dependency.repo.url", "https://maven-central.storage-download.googleapis.com/maven2"); it.environment("HK_TEST_URL", System.getenv("HK_TEST_URL") ?: "http://127.0.0.1:8787") } } }
}

dependencies {
    implementation(project(":core"))
    implementation(platform("androidx.compose:compose-bom:2026.12.00"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.activity:activity-compose:1.13.1")
    implementation("androidx.core:core-ktx:1.20.0")
    implementation("androidx.lifecycle:lifecycle-process:2.11.1")
    implementation("androidx.biometric:biometric:1.4.0")
    implementation("androidx.exifinterface:exifinterface:1.4.2")
    implementation("androidx.media3:media3-exoplayer:1.11.2")
    implementation("androidx.media3:media3-ui:1.11.2")
    implementation("androidx.media3:media3-datasource-okhttp:1.11.2")
    implementation("io.coil-kt.coil3:coil-compose:3.7.0")
    implementation("io.coil-kt.coil3:coil-network-okhttp:3.7.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.11.0")
    implementation("io.getstream:stream-webrtc-android:1.3.10")
    implementation("org.unifiedpush.android:connector:3.3.6")
    implementation("org.unifiedpush.android:embedded-fcm-distributor:3.1.0")

    testImplementation(kotlin("test-junit"))
    testImplementation("org.robolectric:robolectric:4.18.1")
    testImplementation("androidx.compose.ui:ui-test-junit4")
    testImplementation("io.github.takahirom.roborazzi:roborazzi:1.84.0")
    testImplementation("io.github.takahirom.roborazzi:roborazzi-compose:1.84.0")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
    androidTestImplementation(platform("androidx.compose:compose-bom:2026.12.00"))
    androidTestImplementation("androidx.compose.ui:ui-test-junit4")
    androidTestImplementation("androidx.test:runner:1.7.0")
    androidTestImplementation("androidx.test.ext:junit:1.3.0")
    androidTestImplementation(kotlin("test-junit"))
}
