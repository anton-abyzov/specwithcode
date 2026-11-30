package com.specwithcode.android.ui.devices

import com.specwithcode.android.ui.theme.WeaveToken
import com.specwithcode.sync.DeviceHubAccess
import com.specwithcode.sync.DeviceSessionSummary
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject

/** Hardware buttons the stream can press on the device. */
enum class DeviceCommand(val rawValue: String) { Home("home"), Back("back"), AppSwitcher("appSwitcher"), Rotate("rotate") }

/** A message the stream page posts. */
sealed interface DeviceStreamMessage {
    enum class Status(val rawValue: String) { Connecting("connecting"), Streaming("streaming"), Error("error") }

    /** The ticket was refused: get a fresh one and load again. */
    data object Unauthorized : DeviceStreamMessage

    /** The page gave up on this connection: get a fresh ticket and load again. */
    data object Retry : DeviceStreamMessage

    data class Input(val connected: Boolean) : DeviceStreamMessage

    data class StatusChanged(val status: Status, val detail: String?) : DeviceStreamMessage

    companion object {
        /** Null for anything that is not part of the stream bridge. */
        fun parse(body: String?): DeviceStreamMessage? {
            val obj = runCatching { Json.parseToJsonElement(body ?: return null).jsonObject }.getOrNull() ?: return null
            return when ((obj["type"] as? JsonPrimitive)?.contentOrNull) {
                "unauthorized" -> Unauthorized
                "retry" -> Retry
                "input" -> (obj["connected"] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull?.let { Input(it) }
                "status" -> {
                    val raw = (obj["status"] as? JsonPrimitive)?.takeIf { it.isString }?.content
                    val status = Status.entries.firstOrNull { it.rawValue == raw } ?: return null
                    val detail = obj["detail"]
                    if (detail != null && !(detail is JsonPrimitive && detail.isString)) return null
                    StatusChanged(status, (detail as? JsonPrimitive)?.content)
                }
                else -> null
            }
        }
    }
}

/**
 * The page the device viewer loads: the shared stream transport started with one device's
 * configuration. Same document as the iPhone's `DeviceStreamDocument` and the Expo app's
 * `device-stream-document.ts`.
 */
object DeviceStreamDocument {
    /** Android's WebCodecs needs a secure document; the stream still uses the machine's own URLs. */
    const val BASE_URL = "https://localhost/"

    /** The name of the one object the page can call: `postMessage(String)`. */
    const val BRIDGE = "SWCDeviceStream"

    /** Where the generated script lives in the app's assets. */
    const val SCRIPT_ASSET = "device-stream/device-stream.js"

    const val STOP_SCRIPT = "window.StudioDeviceStream&&window.StudioDeviceStream.stop();"

    fun commandScript(command: DeviceCommand): String =
        "window.StudioDeviceStream&&window.StudioDeviceStream.command(\"${command.rawValue}\");"

    private fun hex(token: WeaveToken): String = "#%06X".format(token.dark and 0xFFFFFF)

    /** The JSON `StudioDeviceStream.start` takes. The viewer is always dark, like a video player. */
    fun configuration(access: DeviceHubAccess, session: DeviceSessionSummary): String = buildJsonObject {
        putJsonObject("access") {
            put("credentials", access.credentials)
            put("httpBase", access.httpBase)
            putJsonObject("query") { access.query.toSortedMap().forEach { (k, v) -> put(k, v) } }
            put("wsBase", access.wsBase)
        }
        putJsonObject("colors") {
            put("background", hex(WeaveToken.Sunken))
            put("buttonBackground", hex(WeaveToken.Panel))
            put("buttonBorder", hex(WeaveToken.Line))
            put("buttonForeground", hex(WeaveToken.Ink))
            put("foreground", hex(WeaveToken.Ink))
            put("muted", hex(WeaveToken.Muted))
        }
        put("deviceId", session.deviceId)
        put("platform", if (session.isAndroid) "android" else "ios")
    }.toString()

    /**
     * Tickets and device names are data, including any HTML delimiter characters, so neither the
     * configuration nor the script can end the tag.
     */
    fun html(configuration: String, script: String): String {
        val safeConfiguration = configuration.replace("<", "\\u003c")
        val safeScript = script.replace(Regex("</(script)", RegexOption.IGNORE_CASE), "<\\\\/$1")
        val failure = "window.ReactNativeWebView.postMessage(JSON.stringify({type:\"status\",status:\"error\",detail:\"Device viewer stopped unexpectedly.\"}));"
        val shim = "window.ReactNativeWebView={postMessage:function(m){$BRIDGE.postMessage(String(m))}};"
        return "<!doctype html><html><head><meta name=\"viewport\" content=\"width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no\"></head><body><script>" +
            shim + "window.addEventListener(\"error\",function(){" + failure + "});window.addEventListener(\"unhandledrejection\",function(){" + failure + "});\n" +
            safeScript + "\ntry{StudioDeviceStream.start(" + safeConfiguration + ");}catch(e){" + failure + "}</script></body></html>"
    }
}
