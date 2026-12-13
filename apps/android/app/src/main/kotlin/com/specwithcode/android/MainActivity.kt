package com.specwithcode.android

import android.app.Application
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.core.content.edit
import androidx.compose.runtime.getValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.specwithcode.android.app.AppSessionHolder
import com.specwithcode.android.app.AppViewModel
import com.specwithcode.android.app.DeviceLabel
import com.specwithcode.android.app.SettingsHandoffJournal
import com.specwithcode.android.app.ConnectSignIn
import com.specwithcode.android.app.ConnectivityWatcher
import com.specwithcode.android.app.EngineConnectSignIn
import com.specwithcode.android.app.connect.ClerkConnectAccount
import com.specwithcode.android.app.connect.ConnectAuthFlow
import com.specwithcode.android.app.secure.DataStoreSealedValueFile
import com.specwithcode.android.app.secure.KeystoreCredentialStore
import com.specwithcode.android.app.secure.KeystoreDpopKeyStore
import com.specwithcode.android.app.secure.KeystoreSecretBox
import com.specwithcode.android.app.secure.SecureValues
import com.specwithcode.android.push.AgentAlerts
import com.specwithcode.android.push.FirebasePush
import com.specwithcode.android.push.ForegroundThread
import com.specwithcode.sync.ConnectDevice
import com.specwithcode.sync.ConnectRuntime
import com.specwithcode.sync.ConnectSubjectStore
import com.specwithcode.sync.LiveEngine
import com.specwithcode.transport.ConnectConfig
import com.specwithcode.transport.CredentialStore
import com.specwithcode.transport.MachineHttp
import com.specwithcode.transport.MachineRegistry
import com.specwithcode.transport.phoneIdentityHint
import java.io.File
import java.util.UUID
import com.specwithcode.android.app.EngineMode
import com.specwithcode.android.app.SharedPreferencesSettingsStore
import com.specwithcode.android.app.SettingsStore
import com.specwithcode.android.ui.theme.WeaveTheme
import com.specwithcode.sync.FixtureScenario
import com.specwithcode.sync.FixtureLinkedState
import com.specwithcode.sync.FleetCache

/** App-wide objects: secure storage, the live engine, Connect sign-in and the session holder. */
class AppGraph(context: Context) {
    private val appContext = context.applicationContext
    val settings: SettingsStore = SharedPreferencesSettingsStore(appContext)

    /** Credentials and the Connect session, sealed with a Keystore key, in a file kept out of backups. */
    private val secureValues = SecureValues(DataStoreSealedValueFile(appContext), KeystoreSecretBox("specwithcode_credentials"))
    val credentials: CredentialStore = KeystoreCredentialStore(secureValues)

    /** Opens the sealed values on a background thread, so no screen waits on disk or the Keystore. */
    fun warmUp() {
        Thread({ runCatching { secureValues.warm() } }, "secure-warmup").start()
    }
    val registry = MachineRegistry(File(appContext.filesDir, "machines.json"))

    val connectConfig: ConnectConfig = ConnectConfig.resolve(
        BuildConfig.CONNECT_PUBLISHABLE_KEY,
        BuildConfig.CONNECT_RELAY_URL,
        BuildConfig.CONNECT_JWT_TEMPLATE,
        BuildConfig.CONNECT_OAUTH_PROVIDERS,
    )

    /** The name computers list this phone by: the one chosen in Settings, else the model. */
    private val clientLabel: String = DeviceLabel.resolve(settings.deviceName, Build.MODEL)

    val account = ClerkConnectAccount(
        config = connectConfig,
        values = secureValues,
        browser = { url -> ConnectAuthFlow.open(appContext, url) },
        redirectUrl = ConnectAuthFlow.redirectUrl(BuildConfig.APPLICATION_ID),
    )

    private val http = MachineHttp()

    /** One live engine for the app's lifetime; switching to sample data and back reuses it. */
    val liveEngine: LiveEngine by lazy {
        LiveEngine(
            registry = registry,
            credentials = credentials,
            clientLabel = clientLabel,
            http = http,
            fleetCache = FleetCache(File(appContext.noBackupFilesDir, "fleet")),
            handoffJournal = SettingsHandoffJournal(settings),
            connect = ConnectRuntime(
                config = connectConfig,
                account = account,
                keys = KeystoreDpopKeyStore(),
                credentials = credentials,
                http = http,
                deviceId = deviceId(appContext),
                clientLabel = clientLabel,
                device = ConnectDevice(
                    label = clientLabel,
                    androidApiLevel = Build.VERSION.SDK_INT,
                    appVersion = BuildConfig.VERSION_NAME,
                    bundleId = BuildConfig.APPLICATION_ID,
                    model = listOfNotNull(Build.MANUFACTURER?.replaceFirstChar { it.uppercase() }, Build.MODEL)
                        .filter { it.isNotBlank() }.distinct().joinToString(" ").ifBlank { null },
                    canReceivePushes = FirebasePush.configured,
                    phoneIdentity = phoneIdentity(appContext),
                ),
                subjects = PrefsSubjectStore(appContext),
                onSignedOut = { AgentAlerts.clearAll(appContext) },
            ),
        )
    }

    val connect: ConnectSignIn = EngineConnectSignIn(account) { liveEngine }
    val sessions = AppSessionHolder(settings, liveEngine = { liveEngine })

    /** Retries dropped connections when the network changes. */
    val network = ConnectivityWatcher(appContext) { sessions.current.model.engine.networkChanged() }

    /** The signed-in account's id, in the `connect` preferences that stay out of backups. */
    private class PrefsSubjectStore(context: Context) : ConnectSubjectStore {
        private val prefs = context.getSharedPreferences("connect", Context.MODE_PRIVATE)
        override fun read(): String? = prefs.getString("account_subject", null)
        override fun write(subject: String?) = prefs.edit { if (subject == null) remove("account_subject") else putString("account_subject", subject) }
    }

    private companion object {
        /** A random id for this install, so Connect can tell phones apart. Not a secret; kept out of backups. */
        fun deviceId(context: Context): String {
            val prefs = context.getSharedPreferences("connect", Context.MODE_PRIVATE)
            return prefs.getString("device_id", null) ?: UUID.randomUUID().toString().also {
                prefs.edit { putString("device_id", it) }
            }
        }

        /**
         * A hint shared by every install of this signed build on this phone, so "Your phones" shows a
         * reinstall as the same phone. Hashed from ANDROID_ID, which is scoped to the signing key,
         * user and device; null when it is unavailable. The deviceId above stays random.
         */
        fun phoneIdentity(context: Context): String? = phoneIdentityHint(
            runCatching { Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID) }.getOrNull(),
        )
    }
}

class SpecWithCodeApp : Application() {
    lateinit var graph: AppGraph
        private set

    override fun onCreate() {
        super.onCreate()
        graph = AppGraph(this)
        graph.warmUp()
        graph.network.start()
        AgentAlerts.ensureChannel(this)
        // Also when the system starts the app for a push: the engine learns the current token
        // (or that notifications are off) without waiting for a screen.
        if (FirebasePush.configured) FirebasePush.refresh(this, graph.liveEngine)
    }
}

class MainActivity : ComponentActivity() {
    private val graph: AppGraph get() = (application as SpecWithCodeApp).graph

    private val app: AppViewModel by viewModels {
        viewModelFactory { initializer { AppViewModel(graph.sessions, graph.settings, graph.connect) } }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        // Screenshot and UI test runs (debug builds) start on sample data without changing the saved choice:
        // adb shell am start -n com.specwithcode.android/.MainActivity --es fixture default
        // Without the extra the app uses the live engine (or the sample data the person chose).
        // Debug builds only: any app can start this exported activity with extras.
        if (BuildConfig.DEBUG) {
            intent.getStringExtra(EXTRA_FIXTURE)?.let { raw ->
                val linked = FixtureLinkedState.fromRaw(intent.getStringExtra(EXTRA_LINKED))
                graph.sessions.switchTo(EngineMode.Sample(FixtureScenario.fromRaw(raw), linked), persist = false)
            }
        }
        if (savedInstanceState == null) app.handleDeepLink(intent.dataString)
        setContent {
            val prefs by app.prefs.collectAsStateWithLifecycle()
            WeaveTheme(appearance = prefs.appearance, dynamicColor = prefs.dynamicColor) {
                AppNavHost(app, BuildConfig.VERSION_NAME, BuildConfig.VERSION_CODE, onPushPermission = ::refreshPush)
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        app.handleDeepLink(intent.dataString)
    }

    override fun onStart() {
        super.onStart()
        // Foreground: connect now, or cut a reconnect backoff short.
        graph.sessions.setActive(true)
    }

    override fun onResume() {
        super.onResume()
        ConnectAuthFlow.appResumed()
        ForegroundThread.resumed = true
        // Notifications may have been switched on or off in system settings meanwhile.
        refreshPush()
    }

    override fun onPause() {
        ForegroundThread.resumed = false
        super.onPause()
    }

    private fun refreshPush() {
        if (FirebasePush.configured) FirebasePush.refresh(this, graph.liveEngine)
    }

    override fun onStop() {
        graph.sessions.setActive(false)
        super.onStop()
    }

    companion object {
        /** Starts the app on a sample scenario: `default`, `empty`, `running` or `long`. */
        const val EXTRA_FIXTURE = "fixture"

        /** With [EXTRA_FIXTURE]: how the sample linked project's machines look (`live`, `coordinator-away`, `auto-takeover`, `switched-off`). */
        const val EXTRA_LINKED = "linked"
    }
}
