package com.specwithcode.android.ui.connect

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.specwithcode.android.ui.chat.readable
import com.specwithcode.android.ui.components.Banner
import com.specwithcode.android.ui.components.GroupedCard
import com.specwithcode.android.ui.components.Tone
import com.specwithcode.android.ui.theme.Weave
import com.specwithcode.android.ui.theme.WeaveSize
import com.specwithcode.android.ui.theme.WeaveSpacing
import com.specwithcode.sync.AppEngine
import com.specwithcode.sync.ConnectPhone
import kotlinx.coroutines.launch
import kotlin.coroutines.cancellation.CancellationException

/** The words the account card shows, as on the iPhone. */
object ConnectAccountText {
    const val DELETE_TITLE = "Delete your account?"
    const val DELETE_MESSAGE =
        "This permanently deletes your SpecWithCode account, unlinks your computers from it and signs you out on every device. " +
            "SpecWithCode keeps running on your computers, and computers you paired with a link or QR code stay. This can't be undone."
    const val FOOTER = "Your computers signed in to this account appear on this phone."
}

/**
 * "Account" in Settings while signed in to SpecWithCode Connect: who is signed in and Delete
 * account, which Google Play requires for apps with accounts. Sign out stays at the bottom of
 * Settings.
 */
@Composable
fun ConnectAccountCard(accountLabel: String?, deleting: Boolean, onDelete: (onResult: (String?) -> Unit) -> Unit) {
    var confirm by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    Column(verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s2)) {
        GroupedCard(title = "Account", modifier = Modifier.testTag("settings.account")) {
            Row(
                Modifier.fillMaxWidth().heightIn(min = WeaveSize.minTap).padding(horizontal = WeaveSpacing.s4),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(accountLabel ?: "Signed in", style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
            }
            HorizontalDivider(color = Weave.colors.line, modifier = Modifier.padding(start = WeaveSpacing.s4))
            Row(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = WeaveSize.minTap)
                    .clickable(enabled = !deleting, role = Role.Button) { confirm = true }
                    .padding(horizontal = WeaveSpacing.s4)
                    .testTag("settings.account.delete"),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("Delete account", style = MaterialTheme.typography.bodyLarge, color = Weave.colors.fail, modifier = Modifier.weight(1f))
                if (deleting) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
            }
        }
        Text(
            ConnectAccountText.FOOTER,
            style = MaterialTheme.typography.bodySmall,
            color = Weave.colors.muted,
            modifier = Modifier.padding(horizontal = WeaveSpacing.s4),
        )
        error?.let { Banner(it, Tone.Fail, Modifier.testTag("settings.account.error"), actionLabel = "Dismiss", onAction = { error = null }) }
    }
    if (confirm) {
        AlertDialog(
            onDismissRequest = { confirm = false },
            title = { Text(ConnectAccountText.DELETE_TITLE) },
            text = { Text(ConnectAccountText.DELETE_MESSAGE) },
            confirmButton = {
                TextButton(
                    onClick = {
                        confirm = false
                        error = null
                        onDelete { error = it }
                    },
                    modifier = Modifier.testTag("settings.account.delete.confirm"),
                ) { Text("Delete account", color = Weave.colors.fail) }
            },
            dismissButton = { TextButton(onClick = { confirm = false }) { Text("Cancel") } },
        )
    }
}

/**
 * "Your phones" in Settings: the phones on the signed-in Connect account, each removable. A
 * removed phone signs out and stays out until it signs in again; removing this one signs this
 * phone out, and [onThisPhoneRemoved] lets the app follow.
 */
@Composable
fun ConnectPhonesCard(engine: AppEngine, onThisPhoneRemoved: () -> Unit) {
    val scope = rememberCoroutineScope()
    var phones by remember { mutableStateOf<List<ConnectPhone>?>(null) }
    var loadError by remember { mutableStateOf<String?>(null) }
    var actionError by remember { mutableStateOf<String?>(null) }
    var pendingRemoval by remember { mutableStateOf<ConnectPhone?>(null) }
    var removing by remember { mutableStateOf<String?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    LaunchedEffect(engine, attempt) {
        loadError = null
        try {
            phones = engine.connectPhones()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (phones == null) loadError = e.readable()
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s2)) {
        GroupedCard(title = "Your phones", modifier = Modifier.testTag("settings.phones")) {
            val list = phones
            when {
                list != null && list.isEmpty() -> PhoneRow("No phones on this account yet", null, null, null, "phone.empty")
                list != null -> list.forEachIndexed { index, phone ->
                    if (index > 0) HorizontalDivider(color = Weave.colors.line, modifier = Modifier.padding(start = WeaveSpacing.s4))
                    PhoneRow(
                        title = phone.title,
                        subtitle = phone.settingsSubtitle(),
                        trailing = if (phone.isThisPhone) "This phone" else null,
                        busy = removing == phone.id,
                        tag = "phone.row.${phone.id}",
                        onClick = if (removing == null) ({ pendingRemoval = phone }) else null,
                    )
                }
                loadError == null -> PhoneRow("Loading phones", null, null, null, "phone.loading", busy = true)
                else -> PhoneRow("Try again", null, null, onClick = { attempt++ }, tag = "phone.retry")
            }
        }
        Text(
            loadError ?: ConnectPhone.REMOVE_FOOTER,
            style = MaterialTheme.typography.bodySmall,
            color = Weave.colors.muted,
            modifier = Modifier.padding(horizontal = WeaveSpacing.s4).testTag("settings.phones.footer"),
        )
        actionError?.let { Banner(it, Tone.Fail, actionLabel = "Dismiss", onAction = { actionError = null }) }
    }
    pendingRemoval?.let { phone ->
        AlertDialog(
            onDismissRequest = { pendingRemoval = null },
            title = { Text(ConnectPhone.confirmTitle(phone)) },
            text = { Text(ConnectPhone.confirmMessage(phone)) },
            confirmButton = {
                TextButton(
                    onClick = {
                        pendingRemoval = null
                        removing = phone.id
                        scope.launch {
                            try {
                                engine.connectRemovePhone(phone.id)
                                phones = phones?.filterNot { it.id == phone.id }
                                if (phone.isThisPhone) onThisPhoneRemoved()
                            } catch (e: CancellationException) {
                                throw e
                            } catch (e: Exception) {
                                actionError = e.readable()
                            }
                            removing = null
                        }
                    },
                    modifier = Modifier.testTag("phone.remove.confirm"),
                ) { Text(if (phone.isThisPhone) "Remove and sign out" else "Remove", color = Weave.colors.fail) }
            },
            dismissButton = { TextButton(onClick = { pendingRemoval = null }) { Text("Cancel") } },
        )
    }
}

@Composable
private fun PhoneRow(
    title: String,
    subtitle: String?,
    trailing: String?,
    onClick: (() -> Unit)?,
    tag: String,
    busy: Boolean = false,
) {
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .then(if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier)
            .padding(horizontal = WeaveSpacing.s4, vertical = WeaveSpacing.s2)
            .semantics(mergeDescendants = true) {}
            .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.bodyLarge)
            subtitle?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = Weave.colors.muted) }
        }
        when {
            busy -> CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
            trailing != null -> Text(trailing, style = MaterialTheme.typography.bodySmall, color = Weave.colors.muted)
        }
    }
}
