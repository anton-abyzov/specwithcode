package com.specwithcode.android.ui.files

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlin.math.max
import kotlin.math.min

/**
 * The drawable part of an `.excalidraw` file: its live elements, ported from the iPhone's
 * `ExcalidrawView.swift`. Images, embeds and frames are left out; a scene of only those has nothing
 * to draw.
 */
data class ExcalidrawScene(val elements: List<Element>, val background: String?) {
    data class Point(val x: Double, val y: Double)

    data class Box(val minX: Double, val minY: Double, val maxX: Double, val maxY: Double) {
        val width get() = maxX - minX
        val height get() = maxY - minY
        val midX get() = (minX + maxX) / 2
        val midY get() = (minY + maxY) / 2
    }

    data class Element(
        val kind: Kind,
        val x: Double,
        val y: Double,
        val width: Double,
        val height: Double,
        val angle: Double,
        val stroke: String,
        val background: String,
        val strokeWidth: Double,
        val opacity: Double,
        val points: List<Point>,
        val text: String,
        val fontSize: Double,
        val textAlign: String,
        val rounded: Boolean,
        val startArrow: Boolean,
        val endArrow: Boolean,
        val dashed: Boolean,
    ) {
        enum class Kind { Rectangle, Ellipse, Diamond, Line, Arrow, Freedraw, Text }
    }

    /** The box around every element, in scene units; null for an empty scene. */
    val bounds: Box? by lazy {
        elements.fold<Element, Box?>(null) { box, element ->
            var minX = min(element.x, element.x + element.width)
            var minY = min(element.y, element.y + element.height)
            var maxX = max(element.x, element.x + element.width)
            var maxY = max(element.y, element.y + element.height)
            if (element.points.isNotEmpty()) {
                minX = element.x + element.points.minOf { it.x }
                maxX = element.x + element.points.maxOf { it.x }
                minY = element.y + element.points.minOf { it.y }
                maxY = element.y + element.points.maxOf { it.y }
            }
            val pad = element.strokeWidth
            val frame = Box(minX - pad, minY - pad, maxX + pad, maxY + pad)
            if (box == null) frame else Box(min(box.minX, frame.minX), min(box.minY, frame.minY), max(box.maxX, frame.maxX), max(box.maxY, frame.maxY))
        }
    }

    companion object {
        /** At most this many elements are drawn, so a huge board cannot stall a frame. */
        const val MAX_ELEMENTS = 5_000

        /** And at most this many points across all lines and drawings. */
        const val MAX_POINTS = 100_000

        private val kinds = Element.Kind.entries.associateBy { it.name.lowercase() }

        fun decode(text: String): ExcalidrawScene? {
            val root = runCatching { Json.parseToJsonElement(text) }.getOrNull() as? JsonObject ?: return null
            val raw = root["elements"] as? JsonArray ?: return null
            var pointBudget = MAX_POINTS
            val elements = raw.take(MAX_ELEMENTS).mapNotNull { node ->
                val item = node as? JsonObject ?: return@mapNotNull null
                if ((item["isDeleted"] as? JsonPrimitive)?.booleanOrNull == true) return@mapNotNull null
                val kind = item.string("type")?.let { kinds[it] } ?: return@mapNotNull null
                fun number(key: String, fallback: Double = 0.0): Double = (item[key] as? JsonPrimitive)?.takeIf { !it.isString }?.doubleOrNull ?: fallback
                val rawPoints = item["points"] as? JsonArray ?: JsonArray(emptyList())
                if (rawPoints.size > pointBudget) return@mapNotNull null
                pointBudget -= rawPoints.size
                val points = rawPoints.mapNotNull { pair ->
                    val values = pair as? JsonArray ?: return@mapNotNull null
                    if (values.size < 2) return@mapNotNull null
                    val x = (values[0] as? JsonPrimitive)?.doubleOrNull ?: return@mapNotNull null
                    val y = (values[1] as? JsonPrimitive)?.doubleOrNull ?: return@mapNotNull null
                    Point(x, y)
                }
                Element(
                    kind = kind,
                    x = number("x"), y = number("y"), width = number("width"), height = number("height"),
                    angle = number("angle"),
                    stroke = item.string("strokeColor") ?: "#1e1e1e",
                    background = item.string("backgroundColor") ?: "transparent",
                    strokeWidth = max(0.5, number("strokeWidth", 1.0)),
                    opacity = min(1.0, max(0.0, number("opacity", 100.0) / 100)),
                    points = points,
                    text = item.string("text") ?: item.string("originalText") ?: "",
                    fontSize = max(4.0, number("fontSize", 20.0)),
                    textAlign = item.string("textAlign") ?: "left",
                    rounded = item["roundness"] is JsonObject,
                    startArrow = item.string("startArrowhead") != null,
                    endArrow = item.string("endArrowhead") != null,
                    dashed = item.string("strokeStyle")?.let { it != "solid" } ?: false,
                )
            }
            val appState = root["appState"] as? JsonObject
            return ExcalidrawScene(elements, appState?.string("viewBackgroundColor"))
        }

        private fun JsonObject.string(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
    }
}

/** Excalidraw colours as RGB components in 0..1. */
object ExcalidrawColor {
    private val named = mapOf("black" to "#000000", "white" to "#ffffff", "red" to "#ff0000", "green" to "#008000", "blue" to "#0000ff")

    /** `#rgb`, `#rrggbb`, `#rrggbbaa` or a few CSS names. */
    fun rgb(value: String): Triple<Double, Double, Double>? {
        var hex = (named[value.lowercase()] ?: value).trim()
        if (!hex.startsWith("#")) return null
        hex = hex.substring(1)
        if (hex.length == 3) hex = hex.map { "$it$it" }.joinToString("")
        if (hex.length == 8) hex = hex.take(6)
        if (hex.length != 6 || !hex.all { it.isDigit() || it.lowercaseChar() in 'a'..'f' }) return null
        val int = hex.toInt(16)
        return Triple(((int shr 16) and 0xFF) / 255.0, ((int shr 8) and 0xFF) / 255.0, (int and 0xFF) / 255.0)
    }

    /**
     * Invert, then rotate the hue 180° so blue stays blue: dark ink turns light, pastel fills turn
     * deep, the way Excalidraw's dark theme filter looks.
     */
    fun darkened(rgb: Triple<Double, Double, Double>): Triple<Double, Double, Double> {
        val r = 1 - rgb.first
        val g = 1 - rgb.second
        val b = 1 - rgb.third
        val l = 0.2126 * r + 0.7152 * g + 0.0722 * b
        fun clamp(v: Double) = min(1.0, max(0.0, v * 0.93 + 0.04))
        return Triple(clamp(2 * l - r), clamp(2 * l - g), clamp(2 * l - b))
    }
}
