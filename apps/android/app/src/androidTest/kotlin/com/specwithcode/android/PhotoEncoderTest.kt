package com.specwithcode.android

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.media.ExifInterface
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.specwithcode.android.app.attachments.PhotoAttachmentException
import com.specwithcode.android.app.attachments.PhotoEncoder
import com.specwithcode.sync.PhotoLimits
import org.junit.Test
import org.junit.runner.RunWith
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue

/** The real encoder on a device: orientation, size, metadata and transparency. */
@RunWith(AndroidJUnit4::class)
class PhotoEncoderTest {
    private val context get() = InstrumentationRegistry.getInstrumentation().targetContext

    /** A landscape JPEG of [width] x [height], rotated by EXIF and tagged with a GPS position. */
    private fun rotatedJpegWithLocation(width: Int, height: Int): ByteArray {
        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        Canvas(bitmap).drawColor(Color.rgb(51, 102, 204))
        val file = File.createTempFile("source", ".jpg", context.cacheDir)
        try {
            file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.JPEG, 90, it) }
            ExifInterface(file.absolutePath).apply {
                setAttribute(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_ROTATE_90.toString())
                setAttribute(ExifInterface.TAG_GPS_LATITUDE, "40/1,42/1,0/1")
                setAttribute(ExifInterface.TAG_GPS_LATITUDE_REF, "N")
                saveAttributes()
            }
            return file.readBytes()
        } finally {
            file.delete()
            bitmap.recycle()
        }
    }

    private fun size(jpeg: ByteArray): Pair<Int, Int> {
        val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(jpeg, 0, jpeg.size, options)
        return options.outWidth to options.outHeight
    }

    @Test fun aRotatedPhotoBecomesASmallUprightJpegWithoutLocation() {
        val source = rotatedJpegWithLocation(4000, 3000)
        assertEquals("40/1,42/1,0/1", ExifInterface(ByteArrayInputStream(source)).getAttribute(ExifInterface.TAG_GPS_LATITUDE))
        val encoded = PhotoEncoder.encode(source, index = 2)
        assertEquals("image/jpeg", encoded.mimeType)
        assertTrue(Regex("photo-\\d+-2-[0-9a-f]{8}\\.jpg").matches(encoded.name))
        assertTrue(encoded.data.size <= PhotoLimits.MAXIMUM_BYTES)
        // Orientation 6 turns 4000x3000 upright, then the long side fits 2048.
        assertEquals(1536 to 2048, size(encoded.data))
        val exif = ExifInterface(ByteArrayInputStream(encoded.data))
        assertNull(exif.getAttribute(ExifInterface.TAG_GPS_LATITUDE))
        assertEquals(ExifInterface.ORIENTATION_UNDEFINED, exif.getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_UNDEFINED))
        val (pw, ph) = size(encoded.preview)
        assertEquals(320, maxOf(pw, ph))
        assertTrue("The preview is upright too", ph > pw)
    }

    @Test fun aStagedFileEncodesTheSameWay() {
        val file = File.createTempFile("staged", ".jpg", context.cacheDir)
        try {
            file.writeBytes(rotatedJpegWithLocation(1200, 900))
            val encoded = PhotoEncoder.encode(file)
            assertEquals(900 to 1200, size(encoded.data))
            assertNull(ExifInterface(ByteArrayInputStream(encoded.data)).getAttribute(ExifInterface.TAG_GPS_LATITUDE))
        } finally {
            file.delete()
        }
    }

    @Test fun transparencyBecomesWhite() {
        val bitmap = Bitmap.createBitmap(64, 48, Bitmap.Config.ARGB_8888)
        bitmap.eraseColor(Color.TRANSPARENT)
        val png = ByteArrayOutputStream().also { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
        val encoded = PhotoEncoder.encode(png)
        val decoded = BitmapFactory.decodeByteArray(encoded.data, 0, encoded.data.size)
        assertEquals(64 to 48, decoded.width to decoded.height)
        val pixel = decoded.getPixel(10, 10)
        assertTrue(Color.red(pixel) > 240 && Color.green(pixel) > 240 && Color.blue(pixel) > 240)
    }

    @Test fun notAPictureSaysSo() {
        val error = assertThrows(PhotoAttachmentException::class.java) { PhotoEncoder.encode("not a picture".toByteArray()) }
        assertEquals(PhotoAttachmentException.UNREADABLE, error.message)
    }
}
