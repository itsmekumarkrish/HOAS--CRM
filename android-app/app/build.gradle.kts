plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

fun quoteBuildConfig(value: String): String {
    val escaped = value.replace("\\", "\\\\").replace("\"", "\\\"")
    return "\"$escaped\""
}

fun gradleProp(name: String, fallback: String = ""): String {
    return (project.findProperty(name) as String?)?.trim()?.takeIf { it.isNotEmpty() } ?: fallback
}

android {
    namespace = "com.keyown.hoascrm"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.keyown.hoascrm"
        minSdk = 26
        targetSdk = 34
        versionCode = 17
        versionName = "1.8.4"

        buildConfigField("String", "CRM_CLIENT_KEY", quoteBuildConfig(gradleProp("CRM_CLIENT_KEY", "")))
    }

    flavorDimensions += "client"
    productFlavors {
        // Primary HOAS deployment
        create("hoas") {
            dimension = "client"
            applicationId = "com.keyown.hoascrm"
            resValue("string", "app_name", "HOAS- CRM")
            buildConfigField("boolean", "SHOW_BRAND_SPLASH", "false")
            buildConfigField(
                "String",
                "CRM_BASE_URL",
                quoteBuildConfig(gradleProp("CRM_BASE_URL", "https://crm.oyehq.com"))
            )
        }

        // Dynamic white-label flavor configured via -PCRM_APP_NAME=... -PCRM_APP_ID=... -PCRM_BASE_URL=... -PCRM_CLIENT_KEY=...
        create("clientCustom") {
            dimension = "client"
            applicationId = gradleProp("CRM_APP_ID", "com.keyown.crm.client")
            resValue("string", "app_name", gradleProp("CRM_APP_NAME", "Sales CRM"))
            buildConfigField("boolean", "SHOW_BRAND_SPLASH", "true")
            buildConfigField(
                "String",
                "CRM_BASE_URL",
                quoteBuildConfig(gradleProp("CRM_BASE_URL", "https://example.vercel.app"))
            )
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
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
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.activity:activity-ktx:1.9.2")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.work:work-runtime-ktx:2.9.1")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")
}
