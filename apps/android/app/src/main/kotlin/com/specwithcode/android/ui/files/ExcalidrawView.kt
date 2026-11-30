package com.specwithcode.android.ui.files

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Fill
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotateRad
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.sp
import com.specwithcode.android.ui.theme.Weave
import com.specwithcode.android.ui.theme.WeaveSpacing
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

/**
 * A whiteboard on the phone: fit to the screen, pinch to zoom (1x to 8x), drag to pan, double-tap
 * to toggle 2x. Drawn as vectors at every zoom. In dark mode the colours invert the way
 * Excalidraw's own dark theme does. Ported from the iPhone's `ExcalidrawView.swift`.
 */
@Composable
fun ExcalidrawView(scene: ExcalidrawScene, modifier: Modifier = Modifier) {
    val dark = Weave.colors.isDark
    val canvasColor = if (dark) Color(0.07f, 0.07f, 0.08f) else Color.White
    val measurer = rememberTextMeasurer()
    var scale by remember { mutableFloatStateOf(1f) }
    var offset by remember { mutableStateOf(Offset.Zero) }
    val texts = remember(scene) { scene.elements.filter { it.kind == ExcalidrawScene.Element.Kind.Text }.joinToString(", ") { it.text } }
    Box(modifier.background(canvasColor)) {
        Canvas(
            Modifier
                .fillMaxSize()
                .pointerInput(Unit) {
                    detectTransformGestures { _, pan, zoom, _ ->
                        scale = (scale * zoom).coerceIn(1f, 8f)
                        offset = if (scale == 1f) Offset.Zero else offset + pan
                    }
                }
                .pointerInput(Unit) {
                    detectTapGestures(onDoubleTap = {
                        scale = if (scale > 1f) 1f else 2f
                        offset = Offset.Zero
                    })
                }
                .semantics {
                    contentDescription = "Whiteboard, ${scene.elements.size} shapes"
                    stateDescription = texts
                },
        ) {
            drawScene(scene, scale, offset, dark, measurer)
        }
        if (scene.elements.isEmpty()) {
            Text(
                "This whiteboard has nothing to draw here.",
                style = MaterialTheme.typography.bodyMedium,
                color = Weave.colors.muted,
                modifier = Modifier.align(Alignment.BottomEnd).padding(WeaveSpacing.s4),
            )
        }
    }
}

private fun DrawScope.drawScene(scene: ExcalidrawScene, zoom: Float, shift: Offset, dark: Boolean, measurer: TextMeasurer) {
    val box = scene.bounds ?: return
    if (box.width <= 0 && box.height <= 0) return
    val margin = 16 * density
    val fit = min((size.width - margin * 2) / max(box.width, 1.0).toFloat(), (size.height - margin * 2) / max(box.height, 1.0).toFloat())
    // At most 2 screen pixels per scene unit at 1x (the iPhone's 2 points, in dp).
    val base = min(fit, 2f * density)
    val total = base * zoom
    translate(size.width / 2 + shift.x, size.height / 2 + shift.y) {
        scale(total, total, pivot = Offset.Zero) {
            translate(-box.midX.toFloat(), -box.midY.toFloat()) {
                for (element in scene.elements) {
                    val cx = (element.x + element.width / 2).toFloat()
                    val cy = (element.y + element.height / 2).toFloat()
                    if (element.angle != 0.0) {
                        rotateRad(element.angle.toFloat(), pivot = Offset(cx, cy)) { drawElement(element, dark, measurer) }
                    } else {
                        drawElement(element, dark, measurer)
                    }
                }
            }
        }
    }
}

private fun DrawScope.drawElement(element: ExcalidrawScene.Element, dark: Boolean, measurer: TextMeasurer) {
    val alpha = element.opacity.toFloat()
    val left = min(element.x, element.x + element.width).toFloat()
    val top = min(element.y, element.y + element.height).toFloat()
    val w = kotlin.math.abs(element.width).toFloat()
    val h = kotlin.math.abs(element.height).toFloat()
    val stroke = color(element.stroke, dark)
    val width = element.strokeWidth.toFloat()
    val style = Stroke(
        width = width,
        cap = StrokeCap.Round,
        join = StrokeJoin.Round,
        pathEffect = if (element.dashed) PathEffect.dashPathEffect(floatArrayOf(width * 4, width * 3)) else null,
    )
    val fill = fillColor(element.background, dark)
    when (element.kind) {
        ExcalidrawScene.Element.Kind.Rectangle -> {
            val radius = if (element.rounded) min(32f, min(w, h) * 0.25f) else 0f
            if (fill != null) drawRoundRect(fill, Offset(left, top), Size(w, h), CornerRadius(radius), Fill, alpha)
            drawRoundRect(stroke, Offset(left, top), Size(w, h), CornerRadius(radius), style, alpha)
        }
        ExcalidrawScene.Element.Kind.Ellipse -> {
            if (fill != null) drawOval(fill, Offset(left, top), Size(w, h), alpha, Fill)
            drawOval(stroke, Offset(left, top), Size(w, h), alpha, style)
        }
        ExcalidrawScene.Element.Kind.Diamond -> {
            val path = Path().apply {
                moveTo(left + w / 2, top)
                lineTo(left + w, top + h / 2)
                lineTo(left + w / 2, top + h)
                lineTo(left, top + h / 2)
                close()
            }
            if (fill != null) drawPath(path, fill, alpha, Fill)
            drawPath(path, stroke, alpha, style)
        }
        ExcalidrawScene.Element.Kind.Line, ExcalidrawScene.Element.Kind.Arrow, ExcalidrawScene.Element.Kind.Freedraw -> {
            val points = element.points.map { Offset((element.x + it.x).toFloat(), (element.y + it.y).toFloat()) }
            if (points.size < 2) return
            val path = Path().apply {
                moveTo(points[0].x, points[0].y)
                if (element.kind == ExcalidrawScene.Element.Kind.Freedraw || points.size == 2) {
                    points.drop(1).forEach { lineTo(it.x, it.y) }
                } else {
                    // A gentle curve through the points, like Excalidraw's rounded arrows.
                    for (index in 1 until points.size) {
                        val mid = (points[index - 1] + points[index]) / 2f
                        quadraticTo(points[index - 1].x, points[index - 1].y, mid.x, mid.y)
                    }
                    lineTo(points.last().x, points.last().y)
                }
            }
            if (element.kind == ExcalidrawScene.Element.Kind.Line && points.first() == points.last() && fill != null) {
                drawPath(path, fill, alpha, Fill)
            }
            drawPath(path, stroke, alpha, style)
            if (element.kind == ExcalidrawScene.Element.Kind.Arrow) {
                if (element.endArrow) arrowhead(points[points.size - 2], points.last(), width, stroke, alpha)
                if (element.startArrow) arrowhead(points[1], points[0], width, stroke, alpha)
            }
        }
        ExcalidrawScene.Element.Kind.Text -> {
            val lines = element.text.split('\n')
            val fontSize = element.fontSize.toFloat()
            val lineHeight = fontSize * 1.25f
            // Scene units are drawn as pixels here; the scale above maps them to the screen.
            val textStyle = TextStyle(color = stroke.copy(alpha = stroke.alpha * alpha), fontSize = (fontSize / density / fontScale).sp, fontFamily = FontFamily.SansSerif)
            lines.forEachIndexed { index, line ->
                if (line.isEmpty()) return@forEachIndexed
                val layout = measurer.measure(line, textStyle, softWrap = false)
                val y = top + lineHeight * (index + 0.5f) - layout.size.height / 2f
                val x = when (element.textAlign) {
                    "center" -> left + w / 2 - layout.size.width / 2f
                    "right" -> left + w - layout.size.width
                    else -> left
                }
                drawText(layout, topLeft = Offset(x, y))
            }
        }
    }
}

private fun DrawScope.arrowhead(start: Offset, end: Offset, width: Float, color: Color, alpha: Float) {
    val angle = atan2((end.y - start.y).toDouble(), (end.x - start.x).toDouble())
    val length = max(10.0, width * 6.0)
    val spread = Math.PI / 7
    val path = Path().apply {
        moveTo((end.x - length * cos(angle - spread)).toFloat(), (end.y - length * sin(angle - spread)).toFloat())
        lineTo(end.x, end.y)
        lineTo((end.x - length * cos(angle + spread)).toFloat(), (end.y - length * sin(angle + spread)).toFloat())
    }
    drawPath(path, color, alpha, Stroke(width = width, cap = StrokeCap.Round, join = StrokeJoin.Round))
}

private fun fillColor(hex: String, dark: Boolean): Color? = if (hex == "transparent" || hex.isEmpty()) null else color(hex, dark)

/** An Excalidraw colour; in dark mode inverted and hue-rotated back, as Excalidraw does. */
private fun color(value: String, dark: Boolean): Color {
    val rgb = ExcalidrawColor.rgb(value) ?: return if (dark) Color.White else Color.Black
    val (r, g, b) = if (dark) ExcalidrawColor.darkened(rgb) else rgb
    return Color(r.toFloat(), g.toFloat(), b.toFloat())
}
