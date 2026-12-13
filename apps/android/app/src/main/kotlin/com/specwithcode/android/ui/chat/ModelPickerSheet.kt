package com.specwithcode.android.ui.chat

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.specwithcode.android.ui.components.ProviderMark
import com.specwithcode.android.ui.components.SectionLabel
import com.specwithcode.android.ui.theme.Weave
import com.specwithcode.android.ui.theme.WeaveSize
import com.specwithcode.android.ui.theme.WeaveSpacing
import com.specwithcode.sync.ModelChoice
import com.specwithcode.sync.ModelPicker

/**
 * The thread's model picker: a sheet instead of menus inside menus. The model the next message
 * runs on and its family come first, then recent picks, then every provider on the thread's
 * machine, with one search over all of them. Port of the iPhone `ModelPickerSheet`.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ModelPickerSheet(
    models: List<ModelChoice>,
    selectedId: String?,
    recentIds: List<String>,
    onPick: (ModelChoice) -> Unit,
    onDismiss: () -> Unit,
    /** The thread's or picked model when the machine no longer lists it. */
    unlisted: List<ModelPicker.Unlisted> = emptyList(),
    /** Drops the unsent pick, which goes back to the unlisted model under it. */
    onDropPick: () -> Unit = {},
    /** The machine whose providers these are ("Office Mac"). */
    machine: String? = null,
) {
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    var query by rememberSaveable { mutableStateOf("") }
    // Providers the person opened or closed; the picked model's starts open.
    var toggled by remember { mutableStateOf(emptySet<String>()) }
    val pick = { choice: ModelChoice -> onPick(choice); onDismiss() }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheet, containerColor = Weave.colors.canvas, modifier = Modifier.testTag("model-picker")) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding()) {
            Row(Modifier.fillMaxWidth().padding(horizontal = WeaveSpacing.gutter), verticalAlignment = Alignment.CenterVertically) {
                Text("Model", style = MaterialTheme.typography.titleMedium, color = Weave.colors.ink, modifier = Modifier.weight(1f))
                TextButton(onClick = onDismiss, modifier = Modifier.testTag("model-picker.done")) { Text("Done") }
            }
            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                singleLine = true,
                leadingIcon = { Icon(Icons.Filled.Search, contentDescription = null) },
                placeholder = { Text("Search models and providers") },
                modifier = Modifier.fillMaxWidth().padding(horizontal = WeaveSpacing.gutter).testTag("model-picker.search"),
            )
            val trimmed = query.trim()
            LazyColumn(
                Modifier.fillMaxWidth().heightIn(max = 560.dp),
                contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = WeaveSpacing.gutter, vertical = WeaveSpacing.s4),
                verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s1),
            ) {
                if (trimmed.isEmpty()) {
                    sections(ModelPicker.layout(models, selectedId, recentIds), selectedId, unlisted, machine, toggled, { toggled = it }, pick, {
                        onDropPick()
                        onDismiss()
                    }, onDismiss)
                } else {
                    results(ModelPicker.search(trimmed, models, selectedId), trimmed, selectedId, machine, pick)
                }
            }
        }
    }
}

private fun LazyListScope.sections(
    layout: ModelPicker.Layout,
    selectedId: String?,
    unlisted: List<ModelPicker.Unlisted>,
    machine: String?,
    toggled: Set<String>,
    setToggled: (Set<String>) -> Unit,
    onPick: (ModelChoice) -> Unit,
    onDropPick: () -> Unit,
    onDismiss: () -> Unit,
) {
    if (unlisted.isNotEmpty()) {
        item("unlisted.header") { Header("No longer listed") }
        items(unlisted, key = { "unlisted.${it.role}" }) { model ->
            PickerRow(
                name = AnnotatedString(model.name),
                provider = AnnotatedString(model.provider),
                brand = model.brand,
                selected = model.isPicked,
                label = "${model.name}, ${model.provider}, no longer listed",
                tag = "model-picker.unlisted.${model.role.name.lowercase()}",
                onClick = { if (!model.isPicked) onDropPick() else onDismiss() },
            )
        }
        item("unlisted.footer") {
            val count = if (unlisted.size == 1) "this model" else "these models"
            Footer(machine?.let { "$it stopped listing $count. Pick a listed one when you can." } ?: "Pick a listed model when you can.")
        }
    }
    if (layout.family.isNotEmpty()) {
        item("family.header") { Header(layout.familyTitle?.let { "$it family" } ?: "Current model") }
        items(layout.family, key = { "family/${it.id}" }) { ChoiceRow(it, "family", true, selectedId, emptyList(), onPick) }
        item("family.footer") { Footer("Applies from your next message.") }
    }
    if (layout.recent.isNotEmpty()) {
        item("recent.header") { Header("Recent") }
        items(layout.recent, key = { "recent/${it.id}" }) { ChoiceRow(it, "recent", true, selectedId, emptyList(), onPick) }
    }
    item("providers.header") { Header(machine?.let { "Providers on $it" } ?: "Providers") }
    for (group in layout.providers) {
        val home = group.models.any { it.id == selectedId }
        // Open by default: the picked model's provider, and the only provider.
        val opensByDefault = home || layout.providers.size == 1
        val open = (group.id in toggled) != opensByDefault
        item("provider/${group.id}") {
            val count = if (group.models.size == 1) "1 model" else "${group.models.size} models"
            Row(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = WeaveSize.minTap)
                    .clickable(role = Role.Button) { setToggled(if (group.id in toggled) toggled - group.id else toggled + group.id) }
                    .semantics(mergeDescendants = true) { contentDescription = "${group.provider}, $count, ${if (open) "expanded" else "collapsed"}" }
                    .testTag("model-picker.provider.${group.id}"),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                ProviderMark(group.brand, size = 22.dp)
                Spacer(Modifier.width(WeaveSpacing.s3))
                Text(group.provider, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium, color = Weave.colors.ink, modifier = Modifier.weight(1f))
                Text("${group.models.size}", style = MaterialTheme.typography.bodyMedium, color = Weave.colors.muted)
                Spacer(Modifier.width(WeaveSpacing.s2))
                Icon(if (open) Icons.Filled.KeyboardArrowUp else Icons.Filled.KeyboardArrowDown, contentDescription = null, tint = Weave.colors.muted)
            }
        }
        if (open) {
            items(group.models, key = { "${group.id}/${it.id}" }) {
                ChoiceRow(it, group.id, false, selectedId, emptyList(), onPick, Modifier.padding(start = 34.dp))
            }
        }
    }
}

private fun LazyListScope.results(found: ModelPicker.SearchResult, query: String, selectedId: String?, machine: String?, onPick: (ModelChoice) -> Unit) {
    if (found.matches.isEmpty()) {
        item("empty") {
            Column(
                Modifier.fillMaxWidth().padding(vertical = WeaveSpacing.s6).testTag("model-picker.empty"),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s2),
            ) {
                Icon(Icons.Filled.Search, contentDescription = null, tint = Weave.colors.muted, modifier = Modifier.size(28.dp))
                Text("No models match “$query”", style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium, color = Weave.colors.ink)
                Text(
                    machine?.let { "Only models that are ready on $it are listed." } ?: "Only models that are ready on this thread's machine are listed.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = Weave.colors.muted,
                    textAlign = TextAlign.Center,
                )
            }
        }
        return
    }
    item("results.header") { Header(resultsTitle(found)) }
    items(found.matches, key = { "search/${it.id}" }) { ChoiceRow(it, "search", true, selectedId, found.words, onPick) }
}

/** "No exact match. Closest: 2 models", "3 models", or "Fast · 3 models". */
internal fun resultsTitle(found: ModelPicker.SearchResult): String {
    val count = if (found.matches.size == 1) "1 model" else "${found.matches.size} models"
    if (found.isClosest) return "No exact match. Closest: $count"
    return (found.filters + count).joinToString(" · ")
}

@Composable
private fun ChoiceRow(
    choice: ModelChoice,
    section: String,
    showsProvider: Boolean,
    selectedId: String?,
    words: List<String>,
    onPick: (ModelChoice) -> Unit,
    modifier: Modifier = Modifier,
) {
    PickerRow(
        name = highlighted(choice.name, words),
        provider = if (showsProvider) highlighted(choice.provider, words) else null,
        brand = if (showsProvider) choice.brand else null,
        showsMark = showsProvider,
        selected = choice.id == selectedId,
        label = if (showsProvider) "${choice.name}, ${choice.provider}" else choice.name,
        tag = "model-picker.$section.${choice.id}",
        onClick = { onPick(choice) },
        modifier = modifier,
    )
}

@Composable
private fun PickerRow(
    name: AnnotatedString,
    provider: AnnotatedString?,
    brand: String?,
    selected: Boolean,
    label: String,
    tag: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    showsMark: Boolean = true,
) {
    Row(
        modifier
            .fillMaxWidth()
            .heightIn(min = WeaveSize.minTap)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics(mergeDescendants = true) {
                contentDescription = label
                this.selected = selected
            }
            .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (showsMark) {
            ProviderMark(brand, size = 22.dp)
            Spacer(Modifier.width(WeaveSpacing.s3))
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(name, style = MaterialTheme.typography.bodyLarge, color = Weave.colors.ink)
            if (provider != null) Text(provider, style = MaterialTheme.typography.bodyMedium, color = Weave.colors.muted)
        }
        if (selected) Icon(Icons.Filled.Check, contentDescription = null, tint = Weave.colors.gold, modifier = Modifier.size(18.dp))
    }
}

@Composable
private fun Header(text: String) {
    SectionLabel(text, Modifier.padding(top = WeaveSpacing.s3, bottom = WeaveSpacing.s1))
}

@Composable
private fun Footer(text: String) {
    Text(text, style = MaterialTheme.typography.bodySmall, color = Weave.colors.muted, modifier = Modifier.padding(bottom = WeaveSpacing.s2))
}

/** The text with the parts a search matched in bold gold. */
@Composable
private fun highlighted(text: String, words: List<String>): AnnotatedString {
    val ranges = ModelPicker.highlights(text, words)
    if (ranges.isEmpty()) return AnnotatedString(text)
    val gold = Weave.colors.gold
    return buildAnnotatedString {
        append(text)
        for (range in ranges) addStyle(SpanStyle(fontWeight = FontWeight.Bold, color = gold), range.first, range.last + 1)
    }
}
