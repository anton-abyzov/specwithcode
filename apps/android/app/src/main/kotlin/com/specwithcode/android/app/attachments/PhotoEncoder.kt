// The platform ExifInterface reads orientation from a stream on Android 7 and newer, below this
// app's minSdk 26, which is all this needs; the AndroidX copy would add a dependency for no gain.
@file:SuppressLint("ExifInterface")

package com.specwithcode.android.app.attachments

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.media.ExifInterface
import android.net.Uri
import androidx.core.graphics.createBitmap
import com.specwithcode.sync.OutgoingImage
import com.specwithcode.sync.PhotoLimits
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.UUID
import kotlin.math.max
import kotlin.math.roundToInt

/** A photo the phone could not turn into something to send, in words the composer shows. */
class PhotoAttachmentException(message: String) : Exception(message) {
    companion object {
        const val UNREADABLE = "This photo could not be read. Try another one."
        const val TOO_LARGE = "This photo is too large to send. Try another one."
    }
}

/** The size math of [PhotoEncoder], kept free of Android types so it runs in JVM tests. */
object PhotoSizing {
    /** Long side in pixels and JPEG quality, tried in order until the file fits [PhotoLimits.MAXIMUM_BYTES]. */
    val attempts: List<Pair<Int, Int>> = listOf(2048 to 82, 2048 to 60, 1600 to 60, 1024 to 50)

    const val PREVIEW_PIXELS = 320
    const val PREVIEW_QUALITY = 70

    /** Bigger source files are refused before decoding: no camera writes a still this large. */
    const val MAXIMUM_SOURCE_BYTES = 80 * 1024 * 1024

    /** [width] x [height] scaled so the long side is at most [maxPixels]; never enlarged. */
    fun fit(width: Int, height: Int, maxPixels: Int): Pair<Int, Int> {
        val long = max(width, height)
        if (long <= maxPixels) return width to height
        val scale = maxPixels.toDouble() / long
        return max(1, (width * scale).roundToInt()) to max(1, (height * scale).roundToInt())
    }

    /** The largest power-of-two decode step that keeps the long side at least [target]. */
    fun sampleSize(width: Int, height: Int, target: Int): Int {
        var sample = 1
        val long = max(width, height)
        while (long / (sample * 2) >= target) sample *= 2
        return sample
    }

    /** EXIF orientations 5 to 8 turn the picture a quarter, swapping its sides. */
    fun swapsSides(orientation: Int): Boolean = orientation in 5..8

    /**
     * The file name a photo is sent under. [tag] is random per photo: a coordinator send gets no
     * message id back, so the name is how this phone tells its own photo from another phone's.
     */
    fun name(stampSeconds: Long, index: Int, tag: String): String = "photo-$stampSeconds-$index-${tag.take(8)}.jpg"
}

/**
 * Turns a picked or captured photo into a JPEG ready to send, as the iPhone's
 * `PhotoAttachmentEncoder`: encoded here, so HEIC and other camera formats never reach a
 * provider, upright, drawn on white in sRGB, and with no location or other metadata.
 */
object PhotoEncoder {
    /**
     * Reads [uri] (a photo picker or camera result) and encodes it off the main thread. The
     * source is staged in a cache file, never held whole in memory, and deleted afterwards.
     */
    suspend fun encode(context: Context, uri: Uri, index: Int): OutgoingImage = withContext(Dispatchers.IO) {
        val staged = try {
            val folder = File(context.cacheDir, "photo-sources").apply { mkdirs() }
            File.createTempFile("source-", ".img", folder)
        } catch (e: Exception) {
            throw PhotoAttachmentException(PhotoAttachmentException.UNREADABLE)
        }
        try {
            val copied = try {
                context.contentResolver.openInputStream(uri)?.use { input ->
                    staged.outputStream().use { output ->
                        val buffer = ByteArray(64 * 1024)
                        var total = 0L
                        while (true) {
                            val read = input.read(buffer)
                            if (read < 0) break
                            total += read
                            if (total > PhotoSizing.MAXIMUM_SOURCE_BYTES) throw PhotoAttachmentException(PhotoAttachmentException.TOO_LARGE)
                            output.write(buffer, 0, read)
                        }
                    }
                    true
                }
            } catch (e: PhotoAttachmentException) {
                throw e
            } catch (e: Exception) {
                null
            }
            if (copied != true) throw PhotoAttachmentException(PhotoAttachmentException.UNREADABLE)
            encode(staged, index)
        } finally {
            staged.delete()
        }
    }

    /** A photo file in any format the phone decodes (HEIC on Android 9 and newer). */
    fun encode(file: File, index: Int = 1, nowMillis: Long = System.currentTimeMillis()): OutgoingImage = encode(
        decode = { options -> BitmapFactory.decodeFile(file.path, options) },
        orientation = { ExifInterface(file.path).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL) },
        index = index,
        nowMillis = nowMillis,
    )

    /** [data] in any format the phone decodes (HEIC on Android 9 and newer). */
    fun encode(data: ByteArray, index: Int = 1, nowMillis: Long = System.currentTimeMillis()): OutgoingImage = encode(
        decode = { options -> BitmapFactory.decodeByteArray(data, 0, data.size, options) },
        orientation = { ExifInterface(ByteArrayInputStream(data)).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL) },
        index = index,
        nowMillis = nowMillis,
    )

    private fun encode(decode: (BitmapFactory.Options) -> Bitmap?, orientation: () -> Int, index: Int, nowMillis: Long): OutgoingImage {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        decode(bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) throw PhotoAttachmentException(PhotoAttachmentException.UNREADABLE)
        val turn = runCatching(orientation).getOrDefault(ExifInterface.ORIENTATION_NORMAL)
        val largest = PhotoSizing.attempts.maxOf { it.first }
        val options = BitmapFactory.Options().apply {
            inSampleSize = PhotoSizing.sampleSize(bounds.outWidth, bounds.outHeight, largest)
            inPreferredConfig = Bitmap.Config.ARGB_8888
        }
        val decoded = try {
            decode(options)
        } catch (e: OutOfMemoryError) {
            throw PhotoAttachmentException(PhotoAttachmentException.TOO_LARGE)
        } ?: throw PhotoAttachmentException(PhotoAttachmentException.UNREADABLE)
        try {
            for ((pixels, quality) in PhotoSizing.attempts) {
                val jpeg = jpeg(decoded, turn, pixels, quality)
                if (jpeg.size <= PhotoLimits.MAXIMUM_BYTES) {
                    val preview = jpeg(decoded, turn, PhotoSizing.PREVIEW_PIXELS, PhotoSizing.PREVIEW_QUALITY)
                    val id = UUID.randomUUID().toString()
                    return OutgoingImage(id, PhotoSizing.name(nowMillis / 1000, index, id.replace("-", "")), jpeg, preview)
                }
            }
        } catch (e: OutOfMemoryError) {
            throw PhotoAttachmentException(PhotoAttachmentException.TOO_LARGE)
        } finally {
            decoded.recycle()
        }
        throw PhotoAttachmentException(PhotoAttachmentException.TOO_LARGE)
    }

    /** Scales and turns [source] upright, then draws it on white: transparency becomes a plain JPEG. */
    private fun jpeg(source: Bitmap, orientation: Int, maxPixels: Int, quality: Int): ByteArray {
        val swap = PhotoSizing.swapsSides(orientation)
        val uprightWidth = if (swap) source.height else source.width
        val uprightHeight = if (swap) source.width else source.height
        val (width, height) = PhotoSizing.fit(uprightWidth, uprightHeight, maxPixels)
        val output = createBitmap(width, height)
        try {
            val canvas = Canvas(output)
            canvas.drawColor(Color.WHITE)
            val matrix = orientationMatrix(orientation, source.width.toFloat(), source.height.toFloat())
            matrix.postScale(width.toFloat() / uprightWidth, height.toFloat() / uprightHeight)
            canvas.drawBitmap(source, matrix, Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG))
            val out = ByteArrayOutputStream()
            output.compress(Bitmap.CompressFormat.JPEG, quality, out)
            return out.toByteArray()
        } finally {
            output.recycle()
        }
    }

    /** Maps the stored picture onto its upright frame (origin at the top left). */
    private fun orientationMatrix(orientation: Int, w: Float, h: Float): Matrix = Matrix().apply {
        when (orientation) {
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> { setScale(-1f, 1f); postTranslate(w, 0f) }
            ExifInterface.ORIENTATION_ROTATE_180 -> { setRotate(180f); postTranslate(w, h) }
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> { setScale(1f, -1f); postTranslate(0f, h) }
            ExifInterface.ORIENTATION_TRANSPOSE -> { setRotate(90f); postScale(-1f, 1f) }
            ExifInterface.ORIENTATION_ROTATE_90 -> { setRotate(90f); postTranslate(h, 0f) }
            ExifInterface.ORIENTATION_TRANSVERSE -> { setRotate(-90f); postScale(-1f, 1f); postTranslate(h, w) }
            ExifInterface.ORIENTATION_ROTATE_270 -> { setRotate(-90f); postTranslate(0f, w) }
            else -> reset()
        }
    }
}
