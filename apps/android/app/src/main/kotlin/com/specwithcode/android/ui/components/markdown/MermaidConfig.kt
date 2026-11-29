package com.specwithcode.android.ui.components.markdown

import com.specwithcode.android.ui.theme.WeaveToken
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.math.min

/**
 * The pure half of Mermaid drawing, ported from the iPhone's `MermaidDiagram.swift`: settings,
 * theme, the script that lays one diagram out and scrubs the result, the no-script page that
 * shows it, and the scale rule. Nothing here touches Android, so it is unit tested on the JVM.
 *
 * The diagram source is untrusted text from a model. [MermaidRenderer] lays diagrams out in one
 * off-screen WebView that loads nothing from the network; [MermaidSvgView] shows the SVG in web
 * views that run no JavaScript.
 */
object MermaidConfig {
    /** The bundled library, copied at build time from the iPhone app's resources (one file, one version). */
    const val LIBRARY_ASSET = "mermaid/mermaid.min.js"

    /** Keys a diagram's own `%%{init}%%` directive may not change (as the web and iPhone apps). */
    val secureKeys = listOf(
        "secure", "securityLevel", "startOnLoad", "maxTextSize", "suppressErrorRendering",
        "maxEdges", "htmlLabels", "themeCSS", "themeVariables", "fontFamily",
    )

    /** The width a diagram that fills its container (a gantt chart) is laid out at. */
    const val LAYOUT_WIDTH = 640

    /** Corner radius of plain boxes, to match the app's cards. */
    const val NODE_RADIUS = 6

    /** The longest source the renderer accepts. */
    const val MAX_SOURCE = 50_000

    /** The tallest a diagram stands in a reply, in dp; taller ones shrink and zoom full screen. */
    const val MAX_HEIGHT = 520f

    /** Fitted to the reply down to this scale; below it a diagram is too small to read fitted. */
    const val FIT_FLOOR = 0.5f

    /** The scale such a diagram is drawn at instead, scrolled sideways. */
    const val MIN_SCALE = 0.7f

    /**
     * The scale a diagram of [width] x [height] is drawn at in [available] dp: never above its own
     * size or [MAX_HEIGHT]; fitted while that stays at or above [FIT_FLOOR], else [MIN_SCALE] with
     * the rest reached by scrolling.
     */
    fun scale(width: Float, height: Float, available: Float): Float {
        if (width <= 0f || height <= 0f) return 1f
        val tallest = min(1f, MAX_HEIGHT / height)
        if (available <= 0f) return tallest
        val fitted = available / width
        return if (fitted >= FIT_FLOOR) min(tallest, fitted) else min(tallest, MIN_SCALE)
    }

    private fun hex(token: WeaveToken, dark: Boolean): String = "#%06x".format(token.argb(dark) and 0xFFFFFF)

    /**
     * Mermaid theme variables from the Android Weave tokens, so a diagram looks like the rest of
     * the app. The category colors for pie charts follow the iPhone's set, led by the iris accent.
     */
    fun themeVariables(dark: Boolean): Map<String, String> {
        fun c(token: WeaveToken) = hex(token, dark)
        val canvas = c(WeaveToken.Canvas)
        val panel = c(WeaveToken.Panel)
        val sunken = c(WeaveToken.Sunken)
        val ink = c(WeaveToken.Ink)
        val muted = c(WeaveToken.Muted)
        val line = c(WeaveToken.Line)
        val control = c(WeaveToken.Control)
        val iris = c(WeaveToken.Iris)
        val tint = c(WeaveToken.IrisTint)
        val warn = c(WeaveToken.Warn)
        val warnTint = c(WeaveToken.WarnTint)
        val fail = c(WeaveToken.Fail)
        val failTint = c(WeaveToken.FailTint)
        val pies = if (dark) {
            listOf(iris, "#4fc3b4", "#e8ab3e", "#e57fa3", "#6fa8e8", "#8fca6b", "#a69fb2", "#c9b6ff", "#7fd6ca", "#f0c778", "#efa5bf", "#9cc3f0")
        } else {
            listOf(iris, "#2f8f83", "#b97a12", "#c2557a", "#3f7fc4", "#5b9a3c", "#8c8399", "#9a6bd0", "#4aa89c", "#d19a3a", "#d67a98", "#6a9bd3")
        }
        val vars = linkedMapOf(
            "background" to "transparent",
            "primaryColor" to tint, "primaryBorderColor" to iris, "primaryTextColor" to ink,
            "secondaryColor" to panel, "secondaryBorderColor" to control, "secondaryTextColor" to ink,
            "tertiaryColor" to canvas, "tertiaryBorderColor" to line, "tertiaryTextColor" to ink,
            "lineColor" to muted, "textColor" to ink, "mainBkg" to tint, "nodeBorder" to iris,
            "clusterBkg" to sunken, "clusterBorder" to line, "edgeLabelBackground" to panel,
            "actorBkg" to tint, "actorBorder" to iris, "actorTextColor" to ink, "actorLineColor" to control,
            "signalColor" to ink, "signalTextColor" to ink, "labelBoxBkgColor" to tint,
            "labelBoxBorderColor" to iris, "labelTextColor" to ink, "loopTextColor" to ink,
            "noteBkgColor" to warnTint, "noteBorderColor" to warn, "noteTextColor" to ink,
            "activationBkgColor" to sunken, "activationBorderColor" to iris,
            "pieStrokeColor" to panel, "pieOuterStrokeColor" to line,
            "pieStrokeWidth" to "1.5px", "pieOuterStrokeWidth" to "1px", "pieOpacity" to "1",
            "pieTitleTextColor" to ink, "pieSectionTextColor" to if (dark) canvas else "#ffffff", "pieLegendTextColor" to ink,
            "sectionBkgColor" to sunken, "altSectionBkgColor" to panel, "sectionBkgColor2" to sunken,
            "gridColor" to line, "todayLineColor" to warn, "titleColor" to ink,
            "taskBkgColor" to tint, "taskBorderColor" to iris, "taskTextColor" to ink,
            "taskTextDarkColor" to ink, "taskTextOutsideColor" to ink, "taskTextLightColor" to ink,
            "activeTaskBkgColor" to tint, "activeTaskBorderColor" to iris,
            "doneTaskBkgColor" to sunken, "doneTaskBorderColor" to control,
            "critBkgColor" to failTint, "critBorderColor" to fail,
        )
        pies.forEachIndexed { index, color -> vars["pie${index + 1}"] = color }
        return vars
    }

    /**
     * Installs `window.__swcStart(id, source, dark, vars, secure, layoutWidth, nodeRadius)`, which
     * lays one diagram out and leaves `{svg, width, height}` or `{error}` in `window.__swcResults[id]`
     * for the app to collect. Android has no separate script world and no bridge is exposed, so the
     * app polls for the result. Scripts, links, outside references and handlers are stripped from
     * the SVG as a second guard behind Mermaid's own sanitizer; the viewers run no script anyway.
     */
    val bootstrap: String = """
        window.__swcResults = window.__swcResults || {};
        window.__swcStart = function (id, source, dark, vars, secure, layoutWidth, nodeRadius) {
          const results = window.__swcResults;
          (async function () {
            mermaid.initialize({
              startOnLoad: false,
              securityLevel: "strict",
              suppressErrorRendering: true,
              maxTextSize: 50000,
              maxEdges: 500,
              secure: secure,
              htmlLabels: false,
              flowchart: { htmlLabels: false, useMaxWidth: false },
              sequence: { useMaxWidth: false },
              gantt: { useMaxWidth: false, axisFormat: "%b %e", fontSize: 13, sectionFontSize: 13, barHeight: 24, barGap: 6, leftPadding: 96 },
              class: { useMaxWidth: false },
              state: { useMaxWidth: false },
              er: { useMaxWidth: false },
              pie: { useMaxWidth: false },
              journey: { useMaxWidth: false },
              mindmap: { useMaxWidth: false },
              theme: "base",
              themeVariables: vars,
              fontFamily: "Roboto, 'Noto Sans', sans-serif",
            });
            const domId = "swc-mermaid-" + id;
            const host = document.createElement("div");
            host.style.width = layoutWidth + "px";
            document.body.appendChild(host);
            try {
              const result = await mermaid.render(domId, source, host);
              const doc = new DOMParser().parseFromString(result.svg, "image/svg+xml");
              const svg = doc.documentElement;
              if (!svg || svg.nodeName.toLowerCase() !== "svg") throw new Error("Mermaid returned no picture.");
              svg.querySelectorAll("script, a, image, img, foreignObject, animate, set, animateMotion, animateTransform, iframe, object, embed").forEach(function (node) { node.remove(); });
              const outside = /url\(\s*(?!['"]?#)[^)]*\)/gi;
              svg.querySelectorAll("style").forEach(function (node) { node.textContent = String(node.textContent).replace(outside, "none").replace(/@import[^;]*;?/gi, ""); });
              svg.querySelectorAll("*").forEach(function (node) {
                Array.from(node.attributes).forEach(function (attribute) {
                  const name = attribute.name.toLowerCase();
                  const value = String(attribute.value).trim().toLowerCase();
                  if (name.indexOf("on") === 0 || name === "src") { node.removeAttribute(attribute.name); return; }
                  if ((name === "href" || name === "xlink:href") && value.indexOf("#") !== 0) { node.removeAttribute(attribute.name); return; }
                  if (name === "style" || value.indexOf("url(") !== -1) node.setAttribute(attribute.name, String(attribute.value).replace(outside, "none"));
                });
              });
              svg.querySelectorAll("g.node rect.basic, g.node rect.label-container, g.cluster rect, g.classGroup rect, rect.actor").forEach(function (node) {
                if (!(parseFloat(node.getAttribute("rx")) >= nodeRadius)) { node.setAttribute("rx", String(nodeRadius)); node.setAttribute("ry", String(nodeRadius)); }
              });
              let width = 0, height = 0;
              const box = (svg.getAttribute("viewBox") || "").split(/[\s,]+/).map(Number);
              if (box.length === 4 && isFinite(box[2]) && isFinite(box[3]) && box[2] > 0 && box[3] > 0) { width = box[2]; height = box[3]; }
              if (!width || !height) {
                width = parseFloat(svg.getAttribute("width")) || 600;
                height = parseFloat(svg.getAttribute("height")) || 400;
              }
              svg.removeAttribute("style");
              svg.setAttribute("width", String(width));
              svg.setAttribute("height", String(height));
              results[id] = { svg: new XMLSerializer().serializeToString(svg), width: width, height: height };
            } catch (error) {
              results[id] = { error: String((error && error.message) || error || "The diagram couldn't be drawn.") };
            } finally {
              host.remove();
              const left = document.getElementById("d" + domId);
              if (left) left.remove();
              const own = document.getElementById(domId);
              if (own) own.remove();
            }
          })();
          return true;
        };
        true;
    """.trimIndent()

    /** The blank page the renderer loads: nothing may load into it. */
    const val RENDERER_PAGE = "<!doctype html><html><head><meta charset=\"utf-8\">" +
        "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:\">" +
        "</head><body></body></html>"

    /** The call that starts one layout. Every argument is a JSON literal, so the source is never spliced into script. */
    fun startCall(id: Int, source: String, dark: Boolean): String {
        val vars = JsonObject(themeVariables(dark).mapValues { JsonPrimitive(it.value) })
        val secure = JsonArray(secureKeys.map(::JsonPrimitive))
        return "window.__swcStart($id, ${JsonPrimitive(source)}, $dark, $vars, $secure, $LAYOUT_WIDTH, $NODE_RADIUS)"
    }

    /** Takes one finished result out of the page, as a JSON string, or null while it is drawing. */
    fun collectCall(id: Int): String =
        "(function(){var r=window.__swcResults&&window.__swcResults[$id];if(!r)return null;delete window.__swcResults[$id];return JSON.stringify(r);})()"

    /**
     * The value `evaluateJavascript` hands back for [collectCall]: null while still drawing, else
     * the diagram or Mermaid's error. The callback value is itself JSON (a quoted string).
     */
    fun parseCollected(raw: String?): MermaidOutcome? {
        if (raw == null || raw == "null" || raw.isBlank()) return null
        val inner = runCatching { Json.parseToJsonElement(raw).jsonPrimitive.content }.getOrNull() ?: return MermaidOutcome.Failure(NO_PICTURE)
        val obj = runCatching { Json.parseToJsonElement(inner).jsonObject }.getOrNull() ?: return MermaidOutcome.Failure(NO_PICTURE)
        obj["error"]?.let { return MermaidOutcome.Failure(message(it.jsonPrimitive.content)) }
        val svg = (obj["svg"] as? JsonPrimitive)?.takeIf { it.isString }?.content
        val width = (obj["width"] as? JsonPrimitive)?.doubleOrNull
        val height = (obj["height"] as? JsonPrimitive)?.doubleOrNull
        if (svg == null || width == null || height == null || !width.isFinite() || !height.isFinite() || width <= 0 || height <= 0) {
            return MermaidOutcome.Failure(NO_PICTURE)
        }
        val limit = 100_000.0
        return MermaidOutcome.Diagram(MermaidDiagram(svg, min(width, limit).toFloat(), min(height, limit).toFloat()))
    }

    const val NO_PICTURE = "Mermaid returned no picture."

    /** Mermaid's own error text: first line, without an "Error: " prefix, at most 160 characters. */
    fun message(raw: String): String {
        val first = raw.lineSequence().firstOrNull() ?: raw
        val trimmed = first.replace("Error: ", "")
        return if (trimmed.length > 160) trimmed.take(159) + "…" else trimmed
    }

    /** A page that shows one SVG and nothing else: no scripts, no requests. */
    fun page(svg: String, zoomable: Boolean): String {
        val viewport = if (zoomable) {
            "width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=8, user-scalable=yes"
        } else {
            "width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no"
        }
        val layout = if (zoomable) {
            "html,body{height:100%;}body{display:flex;align-items:center;justify-content:center;}svg{width:100%;height:auto;max-height:100%;}"
        } else {
            "svg{width:100%;height:100%;}"
        }
        return "<!doctype html><html><head><meta charset=\"utf-8\">" +
            "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:\">" +
            "<meta name=\"viewport\" content=\"$viewport\">" +
            "<style>html,body{margin:0;padding:0;background:transparent;-webkit-user-select:none;-webkit-touch-callout:none;}svg{display:block;}$layout</style>" +
            "</head><body>$svg</body></html>"
    }
}

/** A finished diagram: the SVG and its natural size in CSS pixels (dp). */
data class MermaidDiagram(val svg: String, val width: Float, val height: Float)

sealed interface MermaidOutcome {
    data class Diagram(val diagram: MermaidDiagram) : MermaidOutcome
    data class Failure(val message: String) : MermaidOutcome
}
