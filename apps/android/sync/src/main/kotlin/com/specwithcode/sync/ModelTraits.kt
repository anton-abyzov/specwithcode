package com.specwithcode.sync

import com.specwithcode.wire.ModelOption
import com.specwithcode.wire.ModelSelection
import com.specwithcode.wire.ProviderOptionDescriptor

/**
 * A thread's model options as the composer shows them: one control per option the model takes,
 * with the thread's value, and a short summary such as "High · Ultracode · Fast". Names and
 * values follow the desktop's options menu. Port of the iOS `ModelTraits`.
 */
data class ModelTraits(
    /** The selection with the thread's chosen options. */
    val selection: ModelSelection,
    /** The model's options as its machine lists them, machine values included. */
    val descriptors: List<ProviderOptionDescriptor>,
) {
    data class Choice(val id: String, val label: String, val detail: String?, val isDefault: Boolean)

    data class Control(val id: String, val label: String, val detail: String?, val kind: Kind) {
        sealed interface Kind {
            data class Select(val choices: List<Choice>, val current: String?) : Kind

            /** Null when unset: Ultracode then follows the provider's own mode. */
            data class Toggle(val current: Boolean?) : Kind
        }
    }

    val controls: List<Control> = descriptors.map { descriptor ->
        val chosen = selection.option(descriptor.id) ?: descriptor.currentValue
        when (val kind = descriptor.kind) {
            is ProviderOptionDescriptor.Kind.Select -> {
                val current = (chosen as? ModelOption.Value.Text)?.value ?: kind.choices.firstOrNull { it.isDefault == true }?.id
                val isEffort = descriptor.id in EFFORT_IDS
                Control(
                    descriptor.id,
                    descriptor.label,
                    descriptor.description,
                    Control.Kind.Select(
                        kind.choices.map { choice ->
                            Choice(
                                id = choice.id,
                                label = if (isEffort) effortLabel(choice.id, choice.label) else choice.label,
                                detail = choice.description ?: if (isEffort) effortDetails[normalized(choice.id)] else null,
                                isDefault = choice.isDefault == true,
                            )
                        },
                        current,
                    ),
                )
            }
            ProviderOptionDescriptor.Kind.Toggle ->
                Control(descriptor.id, descriptor.label, descriptor.description, Control.Kind.Toggle((chosen as? ModelOption.Value.Flag)?.value))
        }
    }

    val isEmpty: Boolean get() = controls.isEmpty()

    /** The options in a line: the effort (with "Fast" beside it), Ultracode when on, then any other choice. */
    val summary: String
        get() {
            val labels = mutableListOf<String>()
            var effortIndex: Int? = null
            var fast: Boolean? = null
            for (control in controls) {
                when (val kind = control.kind) {
                    is Control.Kind.Toggle -> {
                        if (control.id == "fastMode") {
                            fast = kind.current == true
                            continue
                        }
                        if (control.id == "ultracode") {
                            if (kind.current == true) labels += "Ultracode"
                            continue
                        }
                        labels += "${control.label} ${if (kind.current == true) "On" else "Off"}"
                    }
                    is Control.Kind.Select -> {
                        val label = kind.choices.firstOrNull { it.id == kind.current }?.label
                        if (label.isNullOrEmpty()) continue
                        if (effortIndex == null && control.id in EFFORT_IDS) effortIndex = labels.size
                        labels += label
                    }
                }
            }
            if (labels.isEmpty() && fast != null) return if (fast) "Fast" else "Normal"
            if (fast == true) {
                val index = effortIndex
                if (index != null) labels[index] = labels[index] + " Fast" else labels += "Fast"
            }
            return labels.joinToString(" · ")
        }

    /** The traits with one option set, to send with the next message. */
    fun setting(id: String, value: ModelOption.Value): ModelTraits {
        val options = (selection.options ?: emptyList()).toMutableList()
        val index = options.indexOfFirst { it.id == id }
        if (index >= 0) options[index] = ModelOption(id, value) else options += ModelOption(id, value)
        return ModelTraits(selection.copy(options = options), descriptors)
    }

    companion object {
        val EFFORT_IDS = setOf("reasoningEffort", "reasoning", "effort", "variant", "thinking")

        /**
         * Whether a chosen [option] is still a value the model offers: a known id, the right type,
         * and for a menu one of its current choices. A catalog refresh can drop any of these.
         */
        fun fits(option: ModelOption, descriptors: List<ProviderOptionDescriptor>): Boolean {
            val descriptor = descriptors.firstOrNull { it.id == option.id } ?: return false
            val value = option.value
            return when (val kind = descriptor.kind) {
                is ProviderOptionDescriptor.Kind.Select -> value is ModelOption.Value.Text && kind.choices.any { it.id == value.value }
                ProviderOptionDescriptor.Kind.Toggle -> value is ModelOption.Value.Flag
            }
        }

        /** The thread's selection with the options chosen on the phone laid over it. */
        fun merging(base: ModelSelection, chosen: List<ModelOption>): ModelSelection {
            val options = (base.options ?: emptyList()).toMutableList()
            for (option in chosen) {
                val index = options.indexOfFirst { it.id == option.id }
                if (index >= 0) options[index] = option else options += option
            }
            return base.copy(options = options.ifEmpty { null })
        }

        private fun normalized(value: String): String = value.lowercase().filter { it.isLetterOrDigit() }

        private val effortLabels = mapOf(
            "off" to "Off", "none" to "Off", "minimal" to "Minimal", "low" to "Low", "medium" to "Medium",
            "high" to "High", "xhigh" to "Extra High", "max" to "Max", "ultracode" to "Ultracode", "ultrathink" to "Ultrathink",
        )

        private val effortDetails = mapOf(
            "off" to "No extended reasoning",
            "none" to "No extended reasoning",
            "minimal" to "Barely reasons, quickest replies",
            "low" to "Quick replies with light reasoning",
            "medium" to "Balanced speed and depth",
            "high" to "Deeper reasoning for harder problems",
            "xhigh" to "Extended reasoning for complex work",
            "max" to "Longest reasoning, slowest replies",
        )

        /** A provider label that is only the raw level id ("xhigh") gets its display name. */
        fun effortLabel(value: String, label: String): String =
            if (normalized(label) == normalized(value)) effortLabels[normalized(value)] ?: label else label
    }
}
