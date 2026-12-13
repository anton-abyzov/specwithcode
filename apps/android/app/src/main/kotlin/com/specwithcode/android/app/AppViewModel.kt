package com.specwithcode.android.app

import com.specwithcode.android.ui.newthread.NewThreadDrafts
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.specwithcode.sync.AppState
import com.specwithcode.sync.AppearancePreference
import com.specwithcode.sync.FixtureScenario
import com.specwithcode.sync.TimelineDetail
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

data class DisplayPrefs(val appearance: AppearancePreference, val dynamicColor: Boolean)

/** Settings that belong to this phone: its name on computers and the mic's language. */
data class PhonePrefs(val deviceName: String, val dictationLanguage: String)

data class SignInState(
    val signedIn: Boolean = false,
    val busy: Boolean = false,
    val error: String? = null,
    /** False until the saved sign-in was read from storage, off the main thread. */
    val known: Boolean = true,
    /** The signed-in person's email or name, when known. */
    val accountLabel: String? = null,
)

/** App-wide state and actions: engine choice, appearance, Connect sign-in and deep links. */
class AppViewModel(
    private val holder: AppSessionHolder,
    private val settings: SettingsStore,
    private val connect: ConnectSignIn,
    /** Where sign-in state is read: it touches encrypted storage, so never the main thread. */
    private val io: CoroutineDispatcher = Dispatchers.IO,
) : ViewModel() {
    val session: StateFlow<AppSession> = holder.session

    private val mutablePrefs = MutableStateFlow(DisplayPrefs(settings.appearance, settings.dynamicColor))
    val prefs: StateFlow<DisplayPrefs> = mutablePrefs.asStateFlow()

    private val mutablePhone = MutableStateFlow(PhonePrefs(settings.deviceName, settings.dictationLanguage))
    val phone: StateFlow<PhonePrefs> = mutablePhone.asStateFlow()

    /** Saves the name computers list this phone by. It applies the next time the app opens. */
    fun setDeviceName(name: String) {
        val trimmed = name.take(DeviceLabel.MAXIMUM_LENGTH)
        settings.deviceName = trimmed.trim()
        mutablePhone.update { it.copy(deviceName = trimmed) }
    }

    fun setDictationLanguage(language: String) {
        settings.dictationLanguage = language
        mutablePhone.update { it.copy(dictationLanguage = language) }
    }

    /** The Show levels: the default here and in Settings, each thread's own from its chat menu. */
    val timelineDetail = TimelineDetailPrefs(settings)

    /** Models picked on this phone, for the model picker's Recent section. */
    val recentModels = RecentModels(settings)
    val newThreadDrafts = NewThreadDrafts()

    private val mutableSignIn = MutableStateFlow(SignInState(known = false))
    val signIn: StateFlow<SignInState> = mutableSignIn.asStateFlow()

    init {
        viewModelScope.launch {
            val signedIn = readSignedIn()
            mutableSignIn.update { it.copy(signedIn = signedIn, known = true, accountLabel = readAccountLabel(signedIn)) }
        }
        // A session that ends elsewhere (this phone removed on another one) updates the screens.
        viewModelScope.launch {
            val changes = withContext(io) { connect.signedInChanges } ?: return@launch
            changes.drop(1).distinctUntilChanged().collect { if (!mutableSignIn.value.busy) refreshSignIn() }
        }
    }

    private suspend fun readAccountLabel(signedIn: Boolean): String? =
        if (signedIn) withContext(io) { runCatching { connect.accountLabel }.getOrNull() } else null

    /** Reads the sign-in again, e.g. after this phone was removed from the account. */
    fun refreshSignIn() {
        viewModelScope.launch {
            val signedIn = readSignedIn()
            mutableSignIn.update { it.copy(signedIn = signedIn, known = true, accountLabel = readAccountLabel(signedIn)) }
        }
    }

    /**
     * Deletes the Connect account, then signs out. [onResult] gets null on success, else the
     * reason to show; the person stays signed in when it fails.
     */
    fun deleteAccount(onResult: (String?) -> Unit) {
        if (mutableSignIn.value.busy) return
        mutableSignIn.update { it.copy(busy = true) }
        viewModelScope.launch {
            val result = connect.deleteAccount()
            val signedIn = readSignedIn()
            mutableSignIn.update { it.copy(busy = false, signedIn = signedIn, accountLabel = readAccountLabel(signedIn)) }
            onResult(result.exceptionOrNull()?.let { it.message ?: "The account could not be deleted. Try again." })
        }
    }

    private suspend fun readSignedIn(): Boolean = withContext(io) { connect.isSignedIn }

    private val mutableDeepLink = MutableStateFlow<DeepLink?>(null)

    /** A link the app was opened with, waiting for navigation to handle it. */
    val pendingDeepLink: StateFlow<DeepLink?> = mutableDeepLink.asStateFlow()

    fun handleDeepLink(raw: String?) {
        DeepLink.parse(raw)?.let { mutableDeepLink.value = it }
    }

    fun consumeDeepLink() {
        mutableDeepLink.value = null
    }

    fun setAppearance(appearance: AppearancePreference) {
        settings.appearance = appearance
        holder.current.model.setAppearance(appearance)
        mutablePrefs.update { it.copy(appearance = appearance) }
    }

    fun setTimelineDetail(detail: TimelineDetail) = timelineDetail.setDefault(detail)

    fun setDynamicColor(enabled: Boolean) {
        settings.dynamicColor = enabled
        mutablePrefs.update { it.copy(dynamicColor = enabled) }
    }

    // Drafts belong to the data they were written against; switching drops them.
    fun useSampleData(scenario: FixtureScenario = FixtureScenario.Default) {
        newThreadDrafts.clear()
        holder.switchTo(EngineMode.Sample(scenario))
    }

    fun exitSampleData() {
        newThreadDrafts.clear()
        holder.switchTo(EngineMode.Live)
    }

    fun signIn() {
        if (mutableSignIn.value.busy) return
        mutableSignIn.update { it.copy(busy = true, error = null) }
        viewModelScope.launch {
            val result = connect.signIn()
            val signedIn = readSignedIn()
            mutableSignIn.update {
                it.copy(
                    busy = false, signedIn = signedIn, error = result.exceptionOrNull()?.message, known = true,
                    accountLabel = readAccountLabel(signedIn),
                )
            }
            // Signed in from sample data: show the account's real computers.
            if (result.isSuccess && holder.current.isSample) exitSampleData()
        }
    }

    fun clearSignInError() = mutableSignIn.update { it.copy(error = null) }

    /** Signs out of Connect and leaves sample data, back to the welcome screen. */
    fun signOut() {
        newThreadDrafts.clear()
        viewModelScope.launch {
            connect.signOut()
            mutableSignIn.value = SignInState(signedIn = readSignedIn())
            if (holder.current.isSample) exitSampleData()
        }
    }

    fun removeMachine(id: String) = holder.current.model.engine.removeMachine(id)

    /** Pauses this phone on each machine waiting to approve it, so each one offers Reconnect. */
    fun stopAsking(machineIds: List<String>) {
        val engine = holder.current.model.engine
        viewModelScope.launch {
            for (id in machineIds) runCatching { engine.setConnectionEnabled(false, id) }
        }
    }

    companion object {
        /** Whether the app opens on the home screen rather than welcome. */
        fun startsAtHome(state: AppState, isSample: Boolean, signedIn: Boolean): Boolean =
            isSample || signedIn || state.machines.isNotEmpty()
    }
}
