package com.specwithcode.android.push

import android.Manifest
import android.content.Context
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.edit

/**
 * Asks once for Android 13's notification permission, after the person signed in to SpecWithCode
 * Connect on live data: never on sample data, the welcome screen, or builds without push.
 * [onResult] runs after the answer so the token can be handed over or withdrawn.
 */
@Composable
fun NotificationPermissionRequest(enabled: Boolean, onResult: () -> Unit) {
    val context = LocalContext.current
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { onResult() }
    LaunchedEffect(enabled) {
        if (!enabled || !FirebasePush.configured) return@LaunchedEffect
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || AgentAlerts.allowed(context)) {
            onResult()
            return@LaunchedEffect
        }
        val prefs = context.getSharedPreferences("agent_alerts", Context.MODE_PRIVATE)
        if (prefs.getBoolean(ASKED, false)) return@LaunchedEffect
        prefs.edit { putBoolean(ASKED, true) }
        launcher.launch(Manifest.permission.POST_NOTIFICATIONS)
    }
}

private const val ASKED = "permission_asked"
