import java.io.File
import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

/**
 * Upload-key signing. The properties file (keys storeFile, storePassword, keyAlias, keyPassword) lives
 * outside the repo; its path comes from -PSWC_ANDROID_SIGNING_PROPERTIES, the SWC_ANDROID_SIGNING_PROPERTIES
 * environment variable, or ~/.config/specwithcode/specwithcode-android-upload.properties. When it is
 * missing or incomplete, release builds are unsigned so CI can still build them.
 */
val releaseSigning: Properties? = run {
    val home = System.getProperty("user.home")
    val raw = providers.gradleProperty("SWC_ANDROID_SIGNING_PROPERTIES").orNull
        ?: providers.environmentVariable("SWC_ANDROID_SIGNING_PROPERTIES").orNull
        ?: "$home/.config/specwithcode/specwithcode-android-upload.properties"
    val file = File(raw.replaceFirst(Regex("^~(?=/|$)"), home))
    if (!file.isFile) return@run null
    val props = Properties().apply { file.inputStream().use(::load) }
    val required = listOf("storeFile", "storePassword", "keyAlias", "keyPassword")
    if (required.any { props.getProperty(it).isNullOrBlank() }) {
        logger.warn("Signing properties at ${file.path} are missing a key; release builds will be unsigned.")
        return@run null
    }
    val store = File(props.getProperty("storeFile").replaceFirst(Regex("^~(?=/|$)"), home))
    val resolved = if (store.isAbsolute) store else File(file.parentFile, store.path)
    if (!resolved.isFile) {
        logger.warn("The keystore named in ${file.path} does not exist; release builds will be unsigned.")
        return@run null
    }
    props.setProperty("storeFile", resolved.absolutePath)
    props
}

/**
 * Firebase Cloud Messaging, read from the owner's `google-services.json`, which never goes in the
 * repo. Its path comes from -PSWC_ANDROID_FIREBASE_CONFIG, the SWC_ANDROID_FIREBASE_CONFIG
 * environment variable, or ~/.config/specwithcode/specwithcode-android-google-services.json. The
 * google-services plugin is not used, so a build without the file still works: push is off.
 */
val firebaseConfig: Map<String, String> = run {
    val home = System.getProperty("user.home")
    val raw = providers.gradleProperty("SWC_ANDROID_FIREBASE_CONFIG").orNull
        ?: providers.environmentVariable("SWC_ANDROID_FIREBASE_CONFIG").orNull
        ?: "$home/.config/specwithcode/specwithcode-android-google-services.json"
    val file = File(raw.replaceFirst(Regex("^~(?=/|$)"), home))
    if (!file.isFile) return@run emptyMap()
    val json = groovy.json.JsonSlurper().parse(file) as? Map<*, *> ?: return@run emptyMap()
    val project = json["project_info"] as? Map<*, *> ?: return@run emptyMap()
    val client = (json["client"] as? List<*>)?.filterIsInstance<Map<*, *>>()?.firstOrNull {
        ((it["client_info"] as? Map<*, *>)?.get("android_client_info") as? Map<*, *>)?.get("package_name") == "com.specwithcode.android"
    }
    val values = mapOf(
        "FIREBASE_APP_ID" to (client?.get("client_info") as? Map<*, *>)?.get("mobilesdk_app_id"),
        "FIREBASE_API_KEY" to ((client?.get("api_key") as? List<*>)?.firstOrNull() as? Map<*, *>)?.get("current_key"),
        "FIREBASE_PROJECT_ID" to project["project_id"],
        "FIREBASE_SENDER_ID" to project["project_number"],
    ).mapValues { (it.value as? String).orEmpty() }
    if (values.values.any { it.isBlank() }) {
        logger.warn("${file.path} has no complete Android client for com.specwithcode.android; push is off in this build.")
        return@run emptyMap()
    }
    values
}

/**
 * The release's version. -PswcVersionName=1.0.0 -PswcVersionCode=5 (or SWC_VERSION_NAME and
 * SWC_VERSION_CODE in the environment) set them; without them a build keeps the current values.
 * Google Play refuses a version code it has seen, so each upload needs a higher one.
 */
val swcVersionName: String = (providers.gradleProperty("swcVersionName").orNull ?: providers.environmentVariable("SWC_VERSION_NAME").orNull)
    ?.trim()?.takeIf { it.isNotEmpty() } ?: "0.2.2"
val swcVersionCode: Int = (providers.gradleProperty("swcVersionCode").orNull ?: providers.environmentVariable("SWC_VERSION_CODE").orNull)
    ?.trim()?.takeIf { it.isNotEmpty() }
    ?.let { raw -> raw.toIntOrNull()?.takeIf { it > 0 } ?: throw GradleException("swcVersionCode must be a positive whole number, not '$raw'.") }
    ?: 4

android {
    namespace = "com.specwithcode.android"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.specwithcode.android"
        minSdk = 26
        targetSdk = 36
        // The Expo app shipped as versionCode 1; this native app replaces it.
        versionCode = swcVersionCode
        versionName = swcVersionName
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        testInstrumentationRunnerArguments["clearPackageData"] = "true"

        // SpecWithCode Connect. Empty values use the hosted service (ConnectConfig.hosted);
        // override with -PconnectPublishableKey=pk_... -PconnectRelayUrl=https://... for staging.
        buildConfigField("String", "CONNECT_PUBLISHABLE_KEY", "\"${providers.gradleProperty("connectPublishableKey").getOrElse("")}\"")
        buildConfigField("String", "CONNECT_RELAY_URL", "\"${providers.gradleProperty("connectRelayUrl").getOrElse("")}\"")
        buildConfigField("String", "CONNECT_JWT_TEMPLATE", "\"${providers.gradleProperty("connectJwtTemplate").getOrElse("")}\"")
        buildConfigField("String", "CONNECT_OAUTH_PROVIDERS", "\"${providers.gradleProperty("connectOauthProviders").getOrElse("")}\"")

        // Push. Empty values mean the build has no Firebase project and never starts Firebase.
        for (key in listOf("FIREBASE_APP_ID", "FIREBASE_API_KEY", "FIREBASE_PROJECT_ID", "FIREBASE_SENDER_ID")) {
            buildConfigField("String", key, "\"${firebaseConfig[key].orEmpty()}\"")
        }
    }

    signingConfigs {
        releaseSigning?.let { props ->
            create("release") {
                storeFile = File(props.getProperty("storeFile"))
                storePassword = props.getProperty("storePassword")
                keyAlias = props.getProperty("keyAlias")
                keyPassword = props.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = if (releaseSigning != null) signingConfigs.getByName("release") else null
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    testOptions {
        unitTests.isReturnDefaultValues = true
        // Each instrumented test runs in its own process with cleared app data.
        execution = "ANDROIDX_TEST_ORCHESTRATOR"
    }
}

/**
 * Mermaid for diagrams in replies: the iPhone app's bundled build, copied into this app's assets at
 * build time so both apps ship one file and one version. The build fails if the file is missing.
 */
abstract class CopyMermaidAssets : DefaultTask() {
    @get:InputDirectory
    @get:PathSensitive(PathSensitivity.RELATIVE)
    abstract val source: DirectoryProperty

    @get:OutputDirectory
    abstract val output: DirectoryProperty

    @TaskAction
    fun copy() {
        val from = source.get().asFile
        val into = output.get().asFile.resolve("mermaid")
        into.deleteRecursively()
        into.mkdirs()
        for (name in listOf("mermaid.min.js", "MERMAID-LICENSE.txt")) {
            val file = from.resolve(name)
            if (!file.isFile) throw GradleException("Missing ${file.path}; diagrams need the bundled Mermaid build.")
            file.copyTo(into.resolve(name))
        }
    }
}

val copyMermaidAssets = tasks.register<CopyMermaidAssets>("copyMermaidAssets") {
    source.set(rootProject.layout.projectDirectory.dir("../ios/SWCKit/Sources/Weave/Resources/Mermaid"))
}

/**
 * The device viewer's stream transport, generated by `scripts/generate-device-stream.mjs` and not
 * committed. A build without it still works; the viewer then says the build is missing it.
 */
val deviceStreamAssets = layout.projectDirectory.dir("generated/device-stream")
android.sourceSets.getByName("main").assets.srcDir(deviceStreamAssets)

tasks.matching { it.name == "preReleaseBuild" }.configureEach {
    doFirst {
        if (!deviceStreamAssets.file("device-stream/device-stream.js").asFile.isFile) {
            logger.warn("Device viewer script missing: run `node apps/android/scripts/generate-device-stream.mjs` before a release build.")
        }
    }
}

androidComponents {
    onVariants { variant ->
        variant.sources.assets?.addGeneratedSourceDirectory(copyMermaidAssets, CopyMermaidAssets::output)
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

dependencies {
    implementation(project(":sync"))
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.activity.compose)
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.ui.tooling.preview)
    implementation(libs.compose.material3)
    implementation(libs.compose.material.icons.core)
    implementation(libs.androidx.navigation.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.androidx.camera.camera2)
    implementation(libs.androidx.camera.lifecycle)
    implementation(libs.androidx.camera.view)
    implementation(libs.mlkit.barcode.scanning)
    implementation(libs.androidx.datastore.preferences)
    implementation(libs.androidx.browser)
    implementation(libs.coil.compose)
    implementation(libs.coil.network.okhttp)
    implementation(libs.okhttp)
    implementation(libs.firebase.messaging)
    debugImplementation(libs.compose.ui.tooling)
    debugImplementation(libs.compose.ui.test.manifest)
    testImplementation(libs.junit)
    testImplementation(libs.kotlin.test)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(libs.okhttp.mockwebserver)
    androidTestImplementation(platform(libs.compose.bom))
    androidTestImplementation(libs.compose.ui.test.junit4)
    androidTestImplementation(libs.androidx.test.runner)
    // Espresso 3.5 (from compose ui-test) calls InputManager.getInstance, removed in Android 16.
    androidTestImplementation(libs.androidx.test.espresso.core)
    androidTestImplementation(libs.androidx.test.ext.junit)
    androidTestImplementation(libs.okhttp.mockwebserver)
    androidTestUtil(libs.androidx.test.orchestrator)
}
