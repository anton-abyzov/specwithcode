package com.specwithcode.android.app

/**
 * The name a computer shows for this phone in its list of paired devices (`client_label` in the
 * pairing token exchange). Port of the iPhone's `DeviceLabel`.
 */
object DeviceLabel {
    /** Longest name kept, so a computer's list stays readable. */
    const val MAXIMUM_LENGTH = 40

    /** Used when neither a chosen name nor a model is available. */
    const val FALLBACK = "Android phone"

    /** The chosen name when there is one, else the phone's model, else [FALLBACK]. */
    fun resolve(stored: String?, model: String?): String =
        stored?.trim()?.take(MAXIMUM_LENGTH)?.takeIf { it.isNotEmpty() }
            ?: model?.trim()?.takeIf { it.isNotEmpty() }
            ?: FALLBACK
}

/** The languages the desktop offers for dictation; "" follows the phone's language. */
object DictationLanguages {
    val all: List<Pair<String, String>> = listOf(
        "" to "System",
        "en-US" to "English (US)",
        "en-GB" to "English (UK)",
        "ru-RU" to "Russian",
        "uk-UA" to "Ukrainian",
        "de-DE" to "German",
        "fr-FR" to "French",
        "es-ES" to "Spanish",
        "it-IT" to "Italian",
        "pt-BR" to "Portuguese (Brazil)",
        "pl-PL" to "Polish",
        "nl-NL" to "Dutch",
        "tr-TR" to "Turkish",
        "ja-JP" to "Japanese",
        "ko-KR" to "Korean",
        "zh-CN" to "Chinese (Simplified)",
    )

    fun label(value: String): String = all.firstOrNull { it.first == value }?.second ?: value
}
