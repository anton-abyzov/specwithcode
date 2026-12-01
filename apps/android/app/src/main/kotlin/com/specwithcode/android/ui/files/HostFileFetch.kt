package com.specwithcode.android.ui.files

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.CookieJar
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.URI
import java.util.concurrent.TimeUnit

/** Why a host file could not be shown, in the words the viewer uses. */
class HostFileError(message: String) : IOException(message) {
    companion object {
        val Missing get() = HostFileError("The file is missing on that machine, or it can't be shared.")
        fun tooLarge(limit: Long) = HostFileError("This file is larger than ${limit / 1024 / 1024} MB, too large to show here.")
    }
}

/**
 * Reads a file a machine signed a URL for: over HTTP(S) with no cookies and no cache, asking only
 * for the bytes the viewer shows. A `file:` URL is read only inside the sample data's own folder
 * ([fixtureFolder]); no other local file is ever read.
 */
class HostFileFetch(
    private val fixtureFolder: File?,
    private val client: OkHttpClient = sharedClient,
) {
    /**
     * Text from the machine, at most [limit] bytes (2 MB; whiteboards 16 MB, since a cut scene is
     * unreadable). A longer file is cut with a note. An empty file reads as empty.
     */
    suspend fun text(url: String, limit: Int = TEXT_LIMIT): String = withContext(Dispatchers.IO) {
        if (isFileUrl(url)) {
            val file = fixtureFile(url) ?: throw HostFileError.Missing
            return@withContext file.inputStream().use { decode(readAtMost(it, limit), limit) }
        }
        requireWeb(url)
        // One byte past the limit tells a cut file from one that just fits.
        val request = Request.Builder().url(url).header("Range", "bytes=0-$limit").build()
        client.newCall(request).execute().use { response ->
            // An empty file has no byte 0 to send, so a range request for it is unsatisfiable.
            if (response.code == 416) return@withContext ""
            if (response.code != 200 && response.code != 206) throw HostFileError.Missing
            val body = response.body ?: throw HostFileError.Missing
            // A server that ignores the range sends the whole file; stop reading past the limit.
            body.byteStream().use { decode(readAtMost(it, limit), limit) }
        }
    }

    /** The whole file into [destination], refused past [limit] bytes so a huge file cannot fill the phone. */
    suspend fun download(url: String, destination: File, limit: Long = PDF_LIMIT): File = withContext(Dispatchers.IO) {
        if (isFileUrl(url)) {
            val file = fixtureFile(url) ?: throw HostFileError.Missing
            if (file.length() > limit) throw HostFileError.tooLarge(limit)
            file.inputStream().use { input -> destination.outputStream().use { copy(input, it, limit) } }
            return@withContext destination
        }
        requireWeb(url)
        client.newCall(Request.Builder().url(url).build()).execute().use { response ->
            if (response.code != 200) throw HostFileError.Missing
            val body = response.body ?: throw HostFileError.Missing
            if (body.contentLength() > limit) throw HostFileError.tooLarge(limit)
            body.byteStream().use { input -> destination.outputStream().use { copy(input, it, limit) } }
        }
        destination
    }

    /** The sample file a `file:` URL names, when it sits inside the sample folder; null for anything else. */
    fun fixtureFile(url: String): File? {
        val folder = fixtureFolder ?: return null
        val path = runCatching { URI(url).takeIf { it.scheme.equals("file", ignoreCase = true) }?.path }.getOrNull() ?: return null
        if (path.split('/').contains("..")) return null
        val file = runCatching { File(path).canonicalFile }.getOrNull() ?: return null
        val root = runCatching { folder.canonicalFile }.getOrNull() ?: return null
        if (file.parentFile != root || !file.isFile) return null
        return file
    }

    private fun requireWeb(url: String) {
        val scheme = runCatching { URI(url).scheme?.lowercase() }.getOrNull()
        if (scheme != "http" && scheme != "https") throw HostFileError.Missing
    }

    companion object {
        const val TEXT_LIMIT = 2 * 1024 * 1024
        const val WHITEBOARD_LIMIT = 16 * 1024 * 1024
        const val PDF_LIMIT = 32L * 1024 * 1024

        private val sharedClient: OkHttpClient by lazy {
            OkHttpClient.Builder()
                .cookieJar(CookieJar.NO_COOKIES)
                // A signed URL is the file itself: a redirect anywhere else is refused, not followed,
                // so opening a file contacts only the machine that signed it.
                .followRedirects(false)
                .followSslRedirects(false)
                .cache(null)
                .connectTimeout(15, TimeUnit.SECONDS)
                .readTimeout(30, TimeUnit.SECONDS)
                .build()
        }

        fun isFileUrl(url: String): Boolean = url.regionMatches(0, "file:", 0, 5, ignoreCase = true)

        /** At most [limit] + 1 bytes: the extra byte says the file went on. */
        internal fun readAtMost(input: InputStream, limit: Int): ByteArray {
            val out = java.io.ByteArrayOutputStream()
            val buffer = ByteArray(64 * 1024)
            var total = 0
            while (total <= limit) {
                val read = input.read(buffer, 0, minOf(buffer.size, limit + 1 - total))
                if (read < 0) break
                out.write(buffer, 0, read)
                total += read
            }
            return out.toByteArray()
        }

        internal fun decode(bytes: ByteArray, limit: Int): String {
            if (bytes.size <= limit) return String(bytes, Charsets.UTF_8)
            return String(bytes, 0, limit, Charsets.UTF_8) + "\n\n… (showing the first ${limit / 1024 / 1024} MB)"
        }

        private fun copy(input: InputStream, output: OutputStream, limit: Long) {
            val buffer = ByteArray(64 * 1024)
            var total = 0L
            while (true) {
                val read = input.read(buffer)
                if (read < 0) break
                total += read
                if (total > limit) throw HostFileError.tooLarge(limit)
                output.write(buffer, 0, read)
            }
        }
    }
}
