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

/** Whether home offers to set up Percy: its switch is on, there is none yet, and every machine answered. */
fun offersPercySetup(state: AppState): Boolean =
    state.aideEnabled && state.aide == null && state.machines.isNotEmpty() && state.allShellsLoaded && !state.isLoading

/**
 * "Set up Percy" on home, as the iPhone's drawer offers it. Percy goes on the machine every client
 * picks (the lowest environment id with Percy on); a refusal says why.
 */
@Composable
fun PercySetupRow(state: AppState, engine: AppEngine, scope: CoroutineScope, onOpen: (ChatTarget) -> Unit) {
    // [scope] is the home screen's, not this row's: the row hides once the shell announces Percy,
    // which can happen before setupAide() answers, and the setup must still open Percy.
    var working by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    if (!offersPercySetup(state) && !working) return
    val machine = state.machines.minByOrNull { it.id }?.displayName ?: "your machine"
    Banner(
        error ?: "Percy is your personal assistant. It answers questions and starts work in your projects on $machine.",
        if (error != null) Tone.Fail else Tone.Accent,
        Modifier.padding(vertical = WeaveSpacing.s2).testTag("home.setUpPercy"),
        title = "Set up Percy",
        actionLabel = if (working) null else "Set up Percy",
        onAction = {
            working = true
            error = null
            scope.launch {
                try {
                    onOpen(ChatTarget.Aide(engine.setupAide()))
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    error = e.message ?: "Percy could not be set up. Try again."
                } finally {
                    working = false
                }
            }
        },
    )
}
