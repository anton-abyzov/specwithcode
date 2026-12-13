package com.specwithcode.android.ui.home

import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import com.specwithcode.android.ui.components.Banner
import com.specwithcode.android.ui.components.Tone
import com.specwithcode.android.ui.theme.WeaveSpacing
import com.specwithcode.sync.AppEngine
import com.specwithcode.sync.AppState
import com.specwithcode.sync.ChatTarget
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlin.coroutines.cancellation.CancellationException

/** Whether home offers to set up Persi: its switch is on, there is none yet, and every machine answered. */
fun offersPercySetup(state: AppState): Boolean =
    state.aideEnabled && state.aide == null && state.machines.isNotEmpty() && state.allShellsLoaded && !state.isLoading

/**
 * "Set up Persi" on home, as the iPhone's drawer offers it. The engine picks the machine (the first
 * with Persi on that this phone may operate), so the row names none; a refusal says why.
 */
@Composable
fun PercySetupRow(state: AppState, engine: AppEngine, scope: CoroutineScope, onOpen: (ChatTarget) -> Unit) {
    // [scope] is the home screen's, not this row's: the row hides once the shell announces Persi,
    // which can happen before setupAide() answers, and the setup must still open Persi.
    var working by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    if (!offersPercySetup(state) && !working) return
    Banner(
        error ?: "Persi is your personal assistant. It answers questions and starts work in your projects.",
        if (error != null) Tone.Fail else Tone.Accent,
        Modifier.padding(vertical = WeaveSpacing.s2).testTag("home.setUpPercy"),
        title = "Set up Persi",
        actionLabel = if (working) null else "Set up Persi",
        onAction = {
            working = true
            error = null
            scope.launch {
                try {
                    onOpen(ChatTarget.Aide(engine.setupAide()))
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    error = e.message ?: "Persi could not be set up. Try again."
                } finally {
                    working = false
                }
            }
        },
    )
}
