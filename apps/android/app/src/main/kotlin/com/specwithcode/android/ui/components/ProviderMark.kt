package com.specwithcode.android.ui.components

import androidx.annotation.DrawableRes
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.specwithcode.android.R
import com.specwithcode.android.ui.theme.Weave

/**
 * A provider's logo by brand ("claude", "openai"), as the iPhone's `ProviderMark` draws it.
 * One-colour marks take the ink colour so they read in light and dark; coloured marks are drawn
 * as they are, and a mark with its own dark version (Qwen) follows the app's appearance setting,
 * not the phone's. An unknown brand shows a neutral chip icon. The raster copies come from the iPhone
 * asset catalog (`ProviderMarks.xcassets`).
 */
@Composable
fun ProviderMark(brand: String?, modifier: Modifier = Modifier, size: Dp = 20.dp) {
    val mark = brand?.let { ProviderMarks.drawable(it, dark = Weave.colors.isDark) }
    if (mark == null) {
        Icon(painterResource(R.drawable.provider_unknown), contentDescription = null, tint = Weave.colors.muted, modifier = modifier.size(size))
        return
    }
    Image(
        painter = painterResource(mark),
        contentDescription = null,
        modifier = modifier.size(size),
        colorFilter = if (ProviderMarks.isTemplate(brand)) ColorFilter.tint(Weave.colors.ink) else null,
    )
}

object ProviderMarks {
    /**
     * Spelled out brand by brand: release builds shrink resources, and a name looked up at run
     * time would be stripped.
     */
    @DrawableRes
    fun drawable(brand: String, dark: Boolean = false): Int? = when (brand) {
        "amp" -> R.drawable.provider_amp
        "antigravity" -> R.drawable.provider_antigravity
        "auggie" -> R.drawable.provider_auggie
        "claude" -> R.drawable.provider_claude
        "cline" -> R.drawable.provider_cline
        "copilot" -> R.drawable.provider_copilot
        "cursor" -> R.drawable.provider_cursor
        "deepseek" -> R.drawable.provider_deepseek
        "factory" -> R.drawable.provider_factory
        "gemini" -> R.drawable.provider_gemini
        "goose" -> R.drawable.provider_goose
        "grok" -> R.drawable.provider_grok
        "junie" -> R.drawable.provider_junie
        "kimi" -> R.drawable.provider_kimi
        "kiro" -> R.drawable.provider_kiro
        "meta" -> R.drawable.provider_meta
        "mistral" -> R.drawable.provider_mistral
        "ollama" -> R.drawable.provider_ollama
        "openai" -> R.drawable.provider_openai
        "opencode" -> R.drawable.provider_opencode
        "pi" -> R.drawable.provider_pi
        "qwen" -> if (dark) R.drawable.provider_qwen_dark else R.drawable.provider_qwen
        else -> null
    }

    /** One-colour marks, tinted like text. The iPhone marks them as template images. */
    private val templates = setOf(
        "amp", "auggie", "cline", "factory", "junie", "copilot", "cursor", "pi", "grok", "kimi", "goose", "kiro", "openai", "opencode", "ollama",
    )

    fun isTemplate(brand: String): Boolean = brand in templates
}
