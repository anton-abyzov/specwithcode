package com.specwithcode.android.ui.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.clickable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import com.specwithcode.android.app.DeviceLabel
import com.specwithcode.android.app.DictationLanguages
import com.specwithcode.android.ui.components.GroupedCard
import com.specwithcode.android.ui.theme.Weave
import com.specwithcode.android.ui.theme.WeaveSize
import com.specwithcode.android.ui.theme.WeaveSpacing

/** The mic's language. Kept on this phone, like the same setting on each computer. */
@Composable
fun DictationLanguageCard(language: String, onLanguage: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s2)) {
        GroupedCard(title = "Dictation") {
            Box {
                Row(
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = WeaveSize.minTap)
                        .clickable(role = Role.Button, onClickLabel = "Choose the language") { open = true }
                        .padding(horizontal = WeaveSpacing.s4)
                        .semantics(mergeDescendants = true) { contentDescription = "Dictation language, ${DictationLanguages.label(language)}" }
                        .testTag("settings.dictationLanguage"),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text("Language", style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
                    Text(DictationLanguages.label(language), style = MaterialTheme.typography.bodyMedium, color = Weave.colors.muted)
                    Icon(Icons.Filled.ArrowDropDown, contentDescription = null, tint = Weave.colors.muted)
                }
                DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
                    for ((value, label) in DictationLanguages.all) {
                        DropdownMenuItem(
                            text = { Text(if (value == language) "$label ✓" else label) },
                            onClick = { open = false; onLanguage(value) },
                            modifier = Modifier.testTag("settings.dictationLanguage.${value.ifEmpty { "system" }}"),
                        )
                    }
                }
            }
        }
        Footnote("Tap the mic in any chat. Words appear in the message unsent. Recognition stays on this phone when your language allows.")
    }
}

/** The name computers list this phone by. */
@Composable
fun DeviceNameField(name: String, placeholder: String, onName: (String) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s2)) {
        OutlinedTextField(
            value = name,
            onValueChange = { onName(it.take(DeviceLabel.MAXIMUM_LENGTH)) },
            label = { Text("Name of this phone") },
            placeholder = { Text(placeholder) },
            singleLine = true,
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words, imeAction = ImeAction.Done),
            modifier = Modifier.fillMaxWidth().testTag("settings.deviceName"),
        )
        Footnote("Your computers list this phone by this name. It applies the next time this app opens.")
    }
}

@Composable
private fun Footnote(text: String) {
    Text(text, style = MaterialTheme.typography.bodySmall, color = Weave.colors.muted, modifier = Modifier.padding(horizontal = WeaveSpacing.s4))
}
