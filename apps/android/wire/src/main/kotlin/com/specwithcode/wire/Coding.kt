package com.specwithcode.wire

import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerializationException
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.descriptors.buildClassSerialDescriptor
import kotlinx.serialization.descriptors.nullable
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonEncoder
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.decodeFromStream
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.serializer
import java.io.ByteArrayInputStream
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeParseException
import java.time.temporal.ChronoUnit

// Shared wire coding. The server speaks Effect RPC over a WebSocket with the Schema
// JSON codec: one JSON value per UTF-8 text frame, `DateTimeUtc` as ISO strings with
// milliseconds, optional keys omitted (or null), extra keys ignored.

/** The one [Json] every wire type is read and written with. */
val WireJson: Json = Json {
    ignoreUnknownKeys = true
    explicitNulls = false
    coerceInputValues = true
    encodeDefaults = true
}

/** Any JSON value. Used for payloads the app does not model and for raw passthrough. */
typealias JsonValue = JsonElement

/** A member of an object, or null for anything else. */
operator fun JsonElement?.get(key: String): JsonElement? = (this as? JsonObject)?.get(key)

val JsonElement?.stringValue: String?
    get() = (this as? JsonPrimitive)?.takeIf { it.isString }?.content

val JsonElement?.intValue: Int?
    get() = (this as? JsonPrimitive)?.takeIf { !it.isString }?.doubleOrNull?.toInt()

val JsonElement?.boolValue: Boolean?
    get() = (this as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull

val JsonElement?.isNull: Boolean get() = this is JsonNull

val JsonElement?.arrayValue: List<JsonElement>? get() = this as? JsonArray

val JsonElement?.objectValue: Map<String, JsonElement>? get() = this as? JsonObject

/** Re-decodes a raw value as a typed model. */
inline fun <reified T> JsonElement.decode(): T = WireJson.decodeFromJsonElement(serializer<T>(), this)

/** Encodes a typed model as a raw value. */
inline fun <reified T> T.toJsonValue(): JsonElement = WireJson.encodeToJsonElement(serializer<T>(), this)

/** Decodes directly from UTF-8 bytes; small payloads use the compact String lexer, large ones stream. */
@OptIn(ExperimentalSerializationApi::class)
fun <T> Json.decodeFromUtf8Bytes(serializer: KSerializer<T>, bytes: ByteArray): T =
    if (bytes.size <= 32_768) {
        decodeFromString(serializer, String(bytes, Charsets.UTF_8))
    } else {
        decodeFromStream(serializer, ByteArrayInputStream(bytes))
    }

/** A failure to read a wire value. */
class WireDecodingException(message: String, cause: Throwable? = null) : SerializationException(message, cause)

// MARK: - Dates

object WireDates {
    private val format: DateTimeFormatter =
        DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'").withZone(ZoneOffset.UTC)

    /** Parses `DateTimeUtc` (always with milliseconds) and lenient `IsoDateTime` strings. */
    fun parse(text: String): Instant? {
        parseFastUtc(text)?.let { return it }
        return try {
            OffsetDateTime.parse(text, DateTimeFormatter.ISO_OFFSET_DATE_TIME).toInstant()
        } catch (_: DateTimeParseException) {
            null
        }
    }

    /** Zero-allocation ASCII parser for `YYYY-MM-DDTHH:MM:SS(.f+)?Z`; null falls back to DateTimeFormatter. */
    private fun parseFastUtc(s: String): Instant? {
        val len = s.length
        if (len < 20 || s[len - 1] != 'Z') return null
        if (s[4] != '-' || s[7] != '-' || (s[10] != 'T' && s[10] != 't') || s[13] != ':' || s[16] != ':') return null
        val year = digits4(s, 0)
        val month = digits2(s, 5)
        val day = digits2(s, 8)
        val hour = digits2(s, 11)
        val minute = digits2(s, 14)
        val second = digits2(s, 17)
        if (year < 0 || month !in 1..12 || day !in 1..31 || hour !in 0..23 || minute !in 0..59 || second !in 0..59) {
            return null
        }
        val maxDay = when (month) {
            2 -> if ((year % 4 == 0 && year % 100 != 0) || year % 400 == 0) 29 else 28
            4, 6, 9, 11 -> 30
            else -> 31
        }
        if (day > maxDay) return null
        var nanos = 0L
        if (len > 20) {
            if (s[19] != '.') return null
            val fracEnd = len - 1
            if (fracEnd <= 20 || fracEnd - 20 > 9) return null
            var scale = 100_000_000L
            for (i in 20 until fracEnd) {
                val d = s[i] - '0'
                if (d < 0 || d > 9) return null
                nanos += d * scale
                scale /= 10L
            }
        }
        // Howard Hinnant's civil-to-days algorithm (epoch 1970-01-01).
        val y = (if (month <= 2) year - 1 else year).toLong()
        val era = (if (y >= 0) y else y - 399) / 400
        val yoe = y - era * 400
        val mAdj = month + (if (month > 2) -3 else 9)
        val doy = (153L * mAdj + 2L) / 5L + day - 1L
        val doe = yoe * 365L + yoe / 4L - yoe / 100L + doy
        val days = era * 146097L + doe - 719468L
        val epochSec = days * 86400L + hour * 3600L + minute * 60L + second
        return Instant.ofEpochSecond(epochSec, nanos)
    }

    private fun digits2(s: String, i: Int): Int {
        val d0 = s[i] - '0'
        val d1 = s[i + 1] - '0'
        return if (d0 in 0..9 && d1 in 0..9) d0 * 10 + d1 else -1
    }

    private fun digits4(s: String, i: Int): Int {
        val a = digits2(s, i)
        val b = digits2(s, i + 2)
        return if (a >= 0 && b >= 0) a * 100 + b else -1
    }

    /** Formats like JavaScript `Date.toISOString()`: UTC with milliseconds. */
    fun format(instant: Instant): String = format.format(instant.truncatedTo(ChronoUnit.MILLIS))
}

/** `DateTimeUtc` on the wire. An unparseable string fails the decode. */
object InstantSerializer : KSerializer<Instant> {
    override val descriptor: SerialDescriptor = serializer<String>().descriptor

    override fun deserialize(decoder: Decoder): Instant {
        val text = decoder.decodeString()
        return WireDates.parse(text) ?: throw WireDecodingException("Unparseable date $text")
    }

    override fun serialize(encoder: Encoder, value: Instant) = encoder.encodeString(WireDates.format(value))
}

/** An [Instant] field written with [InstantSerializer]. */
typealias WireInstant = @kotlinx.serialization.Serializable(with = InstantSerializer::class) Instant

// MARK: - Nullable

/**
 * A patch field that can be set to a value or cleared with an explicit null.
 * Use it as `Nullable<T>?`: null leaves the key out, [Null] sends `null`.
 */
sealed interface Nullable<out T> {
    data object Null : Nullable<Nothing>
    data class Value<T>(val value: T) : Nullable<T>

    val valueOrNull: T? get() = (this as? Value<T>)?.value

    companion object {
        /** [Value] for a value and [Null] for null. */
        fun <T> of(value: T?): Nullable<T> = if (value == null) Null else Value(value)
    }
}

// MARK: - Lenient fields

private fun Decoder.json(): JsonDecoder =
    this as? JsonDecoder ?: throw SerializationException("Wire types decode from JSON only")

private fun Encoder.json(): JsonEncoder =
    this as? JsonEncoder ?: throw SerializationException("Wire types encode to JSON only")

/** A field that reads as absent when it is missing, null or malformed. */
open class LenientSerializer<T : Any>(private val inner: KSerializer<T>) : KSerializer<T?> {
    override val descriptor: SerialDescriptor = inner.descriptor.nullable

    override fun deserialize(decoder: Decoder): T? {
        val input = decoder.json()
        val element = input.decodeJsonElement()
        if (element is JsonNull) return null
        return try {
            input.json.decodeFromJsonElement(inner, element)
        } catch (_: IllegalArgumentException) {
            null
        }
    }

    override fun serialize(encoder: Encoder, value: T?) {
        val output = encoder.json()
        if (value == null) output.encodeJsonElement(JsonNull) else output.encodeSerializableValue(inner, value)
    }
}

/** A forward-compatible array: elements this build cannot decode are dropped. Null reads as empty. */
open class LossyListSerializer<T>(private val element: KSerializer<T>) : KSerializer<List<T>> {
    private val list = ListSerializer(element)
    override val descriptor: SerialDescriptor = list.descriptor

    override fun deserialize(decoder: Decoder): List<T> {
        val input = decoder.json()
        return when (val value = input.decodeJsonElement()) {
            is JsonNull -> emptyList()
            is JsonArray -> if (value.isEmpty()) emptyList() else value.mapNotNull { item ->
                try {
                    input.json.decodeFromJsonElement(element, item)
                } catch (_: IllegalArgumentException) {
                    null
                }
            }
            else -> throw WireDecodingException("Expected an array")
        }
    }

    override fun serialize(encoder: Encoder, value: List<T>) = encoder.encodeSerializableValue(list, value)
}

/** A list that reads as empty when it is missing, null or not a list, and drops bad elements. */
open class LenientListSerializer<T>(element: KSerializer<T>) : LossyListSerializer<T>(element) {
    override fun deserialize(decoder: Decoder): List<T> = try {
        super.deserialize(decoder)
    } catch (_: IllegalArgumentException) {
        emptyList()
    }
}

object LenientString : KSerializer<String?> {
    override val descriptor: SerialDescriptor = serializer<String>().descriptor.nullable
    override fun deserialize(decoder: Decoder): String? {
        val el = decoder.json().decodeJsonElement()
        return if (el is JsonPrimitive && el.isString) el.content else null
    }
    override fun serialize(encoder: Encoder, value: String?) {
        if (value == null) encoder.json().encodeJsonElement(JsonNull) else encoder.encodeString(value)
    }
}

object LenientBool : KSerializer<Boolean?> {
    override val descriptor: SerialDescriptor = serializer<Boolean>().descriptor.nullable
    override fun deserialize(decoder: Decoder): Boolean? {
        val el = decoder.json().decodeJsonElement()
        return if (el is JsonPrimitive && !el.isString) el.booleanOrNull else null
    }
    override fun serialize(encoder: Encoder, value: Boolean?) {
        if (value == null) encoder.json().encodeJsonElement(JsonNull) else encoder.encodeBoolean(value)
    }
}

object LenientInt : KSerializer<Int?> {
    override val descriptor: SerialDescriptor = serializer<Int>().descriptor.nullable
    override fun deserialize(decoder: Decoder): Int? {
        val el = decoder.json().decodeJsonElement()
        return if (el is JsonPrimitive && !el.isString) el.intOrNull else null
    }
    override fun serialize(encoder: Encoder, value: Int?) {
        if (value == null) encoder.json().encodeJsonElement(JsonNull) else encoder.encodeInt(value)
    }
}

object LenientInstant : KSerializer<Instant?> {
    override val descriptor: SerialDescriptor = InstantSerializer.descriptor.nullable
    override fun deserialize(decoder: Decoder): Instant? {
        val el = decoder.json().decodeJsonElement()
        return if (el is JsonPrimitive && el.isString) WireDates.parse(el.content) else null
    }
    override fun serialize(encoder: Encoder, value: Instant?) {
        if (value == null) encoder.json().encodeJsonElement(JsonNull) else InstantSerializer.serialize(encoder, value)
    }
}

object LenientStringList : LenientSerializer<List<String>>(serializer())
object LossyStringList : LossyListSerializer<String>(serializer())

// MARK: - Hand-written objects

/** Reads one JSON object the way the Swift `Decodable` initialisers do. */
class JsonReader(val obj: JsonObject, val json: Json) {
    fun has(key: String): Boolean = obj.containsKey(key)

    /** The member, or null when it is missing or JSON null. */
    fun element(key: String): JsonElement? = obj[key]?.takeUnless { it is JsonNull }

    fun <T> decode(serializer: KSerializer<T>, element: JsonElement, key: String): T = try {
        json.decodeFromJsonElement(serializer, element)
    } catch (e: IllegalArgumentException) {
        throw WireDecodingException("Bad value for $key: ${e.message}", e)
    }

    fun <T> req(key: String, serializer: KSerializer<T>): T =
        element(key)?.let { decode(serializer, it, key) } ?: throw WireDecodingException("Missing $key")

    fun <T> opt(key: String, serializer: KSerializer<T>): T? = element(key)?.let { decode(serializer, it, key) }

    inline fun <reified T> req(key: String): T = req(key, serializer<T>())

    inline fun <reified T> opt(key: String): T? = opt(key, serializer<T>())

    /** A missing, null or malformed value reads as absent. */
    inline fun <reified T> lenient(key: String): T? = try {
        opt<T>(key)
    } catch (_: IllegalArgumentException) {
        null
    }

    fun string(key: String): String {
        val el = element(key) ?: throw WireDecodingException("Missing $key")
        if (el is JsonPrimitive && el.isString) return el.content
        throw WireDecodingException("Bad value for $key: expected string")
    }

    fun optString(key: String): String? {
        val el = element(key) ?: return null
        if (el is JsonPrimitive && el.isString) return el.content
        throw WireDecodingException("Bad value for $key: expected string")
    }

    fun int(key: String): Int {
        val el = element(key) ?: throw WireDecodingException("Missing $key")
        val v = (el as? JsonPrimitive)?.takeIf { !it.isString }?.intOrNull
        if (v != null) return v
        throw WireDecodingException("Bad value for $key: expected int")
    }

    fun optInt(key: String): Int? {
        val el = element(key) ?: return null
        val v = (el as? JsonPrimitive)?.takeIf { !it.isString }?.intOrNull
        if (v != null) return v
        throw WireDecodingException("Bad value for $key: expected int")
    }

    fun optBool(key: String): Boolean? {
        val el = element(key) ?: return null
        val v = (el as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull
        if (v != null) return v
        throw WireDecodingException("Bad value for $key: expected boolean")
    }

    fun instant(key: String): Instant {
        val text = string(key)
        return WireDates.parse(text) ?: throw WireDecodingException("Bad value for $key: unparseable date $text")
    }

    fun optInstant(key: String): Instant? {
        val text = optString(key) ?: return null
        return WireDates.parse(text) ?: throw WireDecodingException("Bad value for $key: unparseable date $text")
    }

    /** An array that may be missing or null. Elements must decode. */
    inline fun <reified T> list(key: String): List<T> = opt<List<T>>(key) ?: emptyList()

    /** A forward-compatible array: elements this build cannot decode are dropped. */
    fun <T> lossyList(key: String, serializer: KSerializer<T>): List<T> {
        val value = element(key) ?: return emptyList()
        val items = value as? JsonArray ?: throw WireDecodingException("Expected an array for $key")
        return items.mapNotNull {
            try {
                json.decodeFromJsonElement(serializer, it)
            } catch (_: IllegalArgumentException) {
                null
            }
        }
    }

    inline fun <reified T> lossyList(key: String): List<T> = lossyList(key, serializer<T>())

    /** Distinguishes a missing key (null) from an explicit null ([Nullable.Null]). */
    fun <T> nullable(key: String, serializer: KSerializer<T>): Nullable<T>? {
        if (!has(key)) return null
        val value = element(key) ?: return Nullable.Null
        return Nullable.Value(decode(serializer, value, key))
    }

    inline fun <reified T> nullable(key: String): Nullable<T>? = nullable(key, serializer<T>())

    /** The whole object as a raw value. */
    val raw: JsonObject get() = obj
}

/** Builds one JSON object; null values are left out like `encodeIfPresent`. */
class JsonWriter(val json: Json) {
    val members = LinkedHashMap<String, JsonElement>()

    fun <T> put(key: String, value: T?, serializer: KSerializer<T>) {
        if (value != null) members[key] = json.encodeToJsonElement(serializer, value)
    }

    inline fun <reified T> put(key: String, value: T?) = put(key, value, serializer<T>())

    fun putInstant(key: String, value: Instant?) = put(key, value, InstantSerializer)

    fun <T> putNullable(key: String, value: Nullable<T>?, serializer: KSerializer<T>) {
        when (value) {
            null -> Unit
            Nullable.Null -> members[key] = JsonNull
            is Nullable.Value -> members[key] = json.encodeToJsonElement(serializer, value.value)
        }
    }

    inline fun <reified T> putNullable(key: String, value: Nullable<T>?) = putNullable(key, value, serializer<T>())

    /** Adds every member of another object (a payload that shares the same object). */
    fun merge(other: JsonElement) {
        (other as? JsonObject)?.let { members.putAll(it) }
    }

    fun build(): JsonObject = JsonObject(members)
}

/** A serializer written by hand over a JSON object. */
abstract class ObjectSerializer<T>(serialName: String) : KSerializer<T> {
    override val descriptor: SerialDescriptor = buildClassSerialDescriptor(serialName)

    protected abstract fun JsonReader.read(): T
    protected abstract fun JsonWriter.write(value: T)

    /** Reads a value from an object already in hand. */
    fun readFrom(obj: JsonObject, json: Json = WireJson): T = JsonReader(obj, json).read()

    /** Writes a value as an object. */
    fun writeTo(value: T, json: Json = WireJson): JsonObject = JsonWriter(json).apply { write(value) }.build()

    override fun deserialize(decoder: Decoder): T {
        val input = decoder.json()
        val obj = input.decodeJsonElement() as? JsonObject ?: throw WireDecodingException("Expected an object for ${descriptor.serialName}")
        return readFrom(obj, input.json)
    }

    override fun serialize(encoder: Encoder, value: T) {
        val output = encoder.json()
        output.encodeJsonElement(writeTo(value, output.json))
    }
}

/** A serializer over any JSON value. */
abstract class ElementSerializer<T>(serialName: String) : KSerializer<T> {
    override val descriptor: SerialDescriptor = buildClassSerialDescriptor(serialName)

    protected abstract fun read(element: JsonElement, json: Json): T
    protected abstract fun write(value: T, json: Json): JsonElement

    override fun deserialize(decoder: Decoder): T {
        val input = decoder.json()
        return read(input.decodeJsonElement(), input.json)
    }

    override fun serialize(encoder: Encoder, value: T) {
        val output = encoder.json()
        output.encodeJsonElement(write(value, output.json))
    }
}

/** A string literal union the server may extend. Unknown values never fail a decode. */
interface OpenEnum {
    val rawValue: String

    /** True when this build knows the value. */
    val isKnown: Boolean
}
