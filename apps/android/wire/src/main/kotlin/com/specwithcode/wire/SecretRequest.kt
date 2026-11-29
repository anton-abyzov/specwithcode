package com.specwithcode.wire

import kotlinx.serialization.Serializable

// Secret requests: an agent asks the person for a secret, such as an API key.
// Mirrors `OrchestrationV2SecretRequestFields` in `packages/contracts/src/orchestrationV2.ts`.

/** Where a secret request stands. Mirrors `OrchestrationV2SecretRequestStatus`. */
@Serializable
@JvmInline
value class SecretRequestStatus(override val rawValue: String) : OpenEnum {
    override val isKnown: Boolean get() = rawValue in KNOWN

    companion object {
        val Pending = SecretRequestStatus("pending")
        val Saved = SecretRequestStatus("saved")
        val Declined = SecretRequestStatus("declined")
        val Cancelled = SecretRequestStatus("cancelled")
        val KNOWN = setOf("pending", "saved", "declined", "cancelled")
    }
}

/**
 * A secret the agent asked the person for. The value never passes through the item: it carries
 * only what was asked and how it was answered.
 */
@Serializable(with = SecretRequestSerializer::class)
data class SecretRequest(
    /** What is asked for, e.g. "OpenAI API key". */
    val label: String,
    val reason: String = "",
    val placeholder: String? = null,
    val secretStatus: SecretRequestStatus = SecretRequestStatus.Pending,
) {
    val isPending: Boolean get() = secretStatus == SecretRequestStatus.Pending
}

/** Every field is lenient; a missing or malformed status reads as ended rather than failing the item. */
object SecretRequestSerializer : ObjectSerializer<SecretRequest>("SecretRequest") {
    private inline fun <T> JsonReader.orNull(block: JsonReader.() -> T?): T? = try {
        block()
    } catch (_: IllegalArgumentException) {
        null
    }

    override fun JsonReader.read() = SecretRequest(
        label = orNull { optString("label") } ?: "",
        reason = orNull { optString("reason") } ?: "",
        placeholder = orNull { optString("placeholder") },
        secretStatus = orNull { opt<SecretRequestStatus>("secretStatus") } ?: SecretRequestStatus.Cancelled,
    )

    override fun JsonWriter.write(value: SecretRequest) {
        put("label", value.label)
        put("reason", value.reason)
        put("placeholder", value.placeholder)
        put("secretStatus", value.secretStatus)
    }
}
