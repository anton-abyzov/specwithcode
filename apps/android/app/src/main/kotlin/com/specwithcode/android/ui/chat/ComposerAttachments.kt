package com.specwithcode.android.ui.chat

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.BitmapFactory
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import com.specwithcode.android.app.attachments.PhotoEncoder
import com.specwithcode.android.ui.theme.Weave
import com.specwithcode.android.ui.theme.WeaveSize
import com.specwithcode.android.ui.theme.WeaveSpacing
import com.specwithcode.sync.OutgoingImage
import com.specwithcode.sync.PhotoLimits
import java.io.File

/** What the composer's Attach button and mic do; the chat screen wires them to its view model. */
class ComposerInputActions(
    val onAddPhotos: (loaders: List<suspend (Int) -> OutgoingImage>, failed: Int) -> Unit = { _, _ -> },
    val onRemovePhoto: (String) -> Unit = {},
    val onToggleDictation: (cursor: Int?) -> Unit = {},
    val onDictationDenied: () -> Unit = {},
    val onError: (String) -> Unit = {},
)

/** Glyphs the core icon set lacks, from the Material icon paths (Apache 2.0, as the icon set). */
internal object ComposerIcons {
    val Mic: ImageVector by lazy {
        icon(
            "Mic",
            "M12,14c1.66,0 2.99,-1.34 2.99,-3L15,5c0,-1.66 -1.34,-3 -3,-3S9,3.34 9,5v6c0,1.66 1.34,3 3,3zM17.3,11c0,3 -2.54,5.1 " +
                "-5.3,5.1S6.7,14 6.7,11L5,11c0,3.41 2.72,6.23 6,6.72L11,21h2v-3.28c3.28,-0.48 6,-3.3 6,-6.72h-1.7z",
        )
    }
    val Photo: ImageVector by lazy {
        icon(
            "Photo",
            "M21,19V5c0,-1.1 -0.9,-2 -2,-2H5c-1.1,0 -2,0.9 -2,2v14c0,1.1 0.9,2 2,2h14c1.1,0 2,-0.9 2,-2zM8.5,13.5l2.5,3.01L14.5,12l4.5,6H5l3.5,-4.5z",
        )
    }
    val File: ImageVector by lazy {
        icon("File", "M14,2H6c-1.1,0 -2,0.9 -2,2v16c0,1.1 0.9,2 2,2h12c1.1,0 2,-0.9 2,-2V8l-6,-6zM13,9V3.5L18.5,9H13z")
    }

    private fun icon(name: String, path: String): ImageVector =
        ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f).addPath(addPathNodes(path), fill = SolidColor(Color.Black)).build()
}

/** The text of the notice when a permission is off. */
internal const val CAMERA_DENIED = "The camera is off for SpecWithCode. Turn it on in Settings > Apps > SpecWithCode > Permissions."

/** Opens this app's page in system Settings, where its permissions are. */
internal fun openAppSettings(context: Context) {
    val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    runCatching { context.startActivity(intent) }
}

/**
 * The Attach button. "Choose photos" opens the system photo picker, which runs outside the app
 * and needs no storage permission; "Take photo" opens the camera app where the phone has a
 * camera. Without a camera the picker opens at once.
 */
@Composable
internal fun AttachButton(enabled: Boolean, actions: ComposerInputActions) {
    val context = LocalContext.current
    val hasCamera = remember { context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY) }
    var choosing by remember { mutableStateOf(false) }
    // Kept across process death: the camera app may outlive this one.
    var captureUri by rememberSaveable { mutableStateOf<String?>(null) }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(PhotoLimits.MAXIMUM_AT_ONCE)) { uris ->
        // The document chooser that stands in for the picker on older phones has no limit.
        val chosen = uris.take(PhotoLimits.MAXIMUM_AT_ONCE)
        if (chosen.isNotEmpty()) actions.onAddPhotos(chosen.map { uri -> photoLoader { index -> PhotoEncoder.encode(context, uri, index) } }, 0)
    }
    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { saved ->
        val uri = captureUri?.let(Uri::parse)
        captureUri = null
        if (uri == null) return@rememberLauncherForActivityResult
        if (!saved) {
            deleteCapture(context, uri)
            return@rememberLauncherForActivityResult
        }
        actions.onAddPhotos(
            listOf(
                photoLoader { index ->
                    try {
                        PhotoEncoder.encode(context, uri, index)
                    } finally {
                        deleteCapture(context, uri)
                    }
                },
            ),
            0,
        )
    }
    fun capture() {
        val uri = runCatching { newCaptureUri(context) }.getOrNull()
        if (uri == null) {
            actions.onError("The camera could not be opened. Try again.")
            return
        }
        captureUri = uri.toString()
        runCatching { camera.launch(uri) }.onFailure {
            captureUri = null
            deleteCapture(context, uri)
            actions.onError("The camera could not be opened. Try again.")
        }
    }
    val cameraPermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) capture() else actions.onError(CAMERA_DENIED)
    }
    fun pick() = picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))

    Box {
        IconButton(
            onClick = { if (hasCamera) choosing = true else pick() },
            enabled = enabled,
            modifier = Modifier.padding(bottom = 4.dp).size(WeaveSize.minTap).testTag("composer.attach"),
            colors = IconButtonDefaults.iconButtonColors(contentColor = Weave.colors.muted),
        ) {
            Icon(Icons.Filled.Add, contentDescription = "Attach")
        }
        DropdownMenu(expanded = choosing, onDismissRequest = { choosing = false }) {
            DropdownMenuItem(
                text = { Text("Choose photos") },
                leadingIcon = { Icon(ComposerIcons.Photo, contentDescription = null) },
                onClick = { choosing = false; pick() },
                modifier = Modifier.testTag("composer.attach.library"),
            )
            DropdownMenuItem(
                text = { Text("Take photo") },
                onClick = {
                    choosing = false
                    if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                        capture()
                    } else {
                        cameraPermission.launch(Manifest.permission.CAMERA)
                    }
                },
                modifier = Modifier.testTag("composer.attach.camera"),
            )
        }
    }
}

private fun photoLoader(block: suspend (Int) -> OutgoingImage): suspend (Int) -> OutgoingImage = block

/** A file in the app's cache for the camera app to write, shared through the app's file provider. */
private fun newCaptureUri(context: Context): Uri {
    val folder = File(context.cacheDir, "camera").apply { mkdirs() }
    val file = File.createTempFile("capture-", ".jpg", folder)
    return FileProvider.getUriForFile(context, "${context.packageName}.attachments", file)
}

private fun deleteCapture(context: Context, uri: Uri) {
    runCatching { context.contentResolver.delete(uri, null, null) }
}

/** The photos waiting to be sent, above the composer, each with a remove button. */
@Composable
internal fun ComposerPhotoStrip(photos: List<OutgoingImage>, preparing: Int, onRemove: (String) -> Unit) {
    Row(
        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).testTag("composer.attachments"),
        horizontalArrangement = Arrangement.spacedBy(WeaveSpacing.s2),
    ) {
        for (photo in photos) {
            Box(Modifier.size(64.dp)) {
                val bitmap = remember(photo.id) {
                    runCatching { BitmapFactory.decodeByteArray(photo.preview, 0, photo.preview.size)?.asImageBitmap() }.getOrNull()
                }
                Box(Modifier.size(64.dp).clip(RoundedCornerShape(12.dp)).background(Weave.colors.sunken)) {
                    if (bitmap != null) Image(bitmap, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.size(64.dp))
                }
                Box(
                    Modifier
                        .align(Alignment.TopEnd)
                        .size(WeaveSize.minTap)
                        .padding(start = 24.dp, bottom = 24.dp)
                        .semantics { contentDescription = "Remove photo" }
                        .testTag("composer.attachments.remove"),
                    contentAlignment = Alignment.TopEnd,
                ) {
                    IconButton(onClick = { onRemove(photo.id) }, modifier = Modifier.size(24.dp)) {
                        Box(Modifier.size(22.dp).clip(CircleShape).background(Color.Black.copy(alpha = 0.65f)), contentAlignment = Alignment.Center) {
                            Icon(Icons.Filled.Close, contentDescription = null, tint = Color.White, modifier = Modifier.size(14.dp))
                        }
                    }
                }
            }
        }
        repeat(preparing) {
            Box(Modifier.size(64.dp).semantics { contentDescription = "Preparing photo" }, contentAlignment = Alignment.Center) {
                CircularProgressIndicator(Modifier.size(24.dp), strokeWidth = 2.dp)
            }
        }
    }
}

/**
 * The mic. The first tap asks for the microphone; a refusal shows why dictation is off, with a
 * way to Settings. While listening the button turns accent-coloured and stops on the next tap.
 */
@Composable
internal fun MicButton(enabled: Boolean, dictating: Boolean, cursor: () -> Int?, actions: ComposerInputActions) {
    val context = LocalContext.current
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) actions.onToggleDictation(cursor()) else actions.onDictationDenied()
    }
    IconButton(
        onClick = {
            if (dictating || ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                actions.onToggleDictation(cursor())
            } else {
                permission.launch(Manifest.permission.RECORD_AUDIO)
            }
        },
        enabled = enabled || dictating,
        modifier = Modifier.padding(bottom = 4.dp).size(WeaveSize.minTap).testTag("composer.mic"),
        colors = IconButtonDefaults.iconButtonColors(
            containerColor = if (dictating) Weave.colors.iris else Color.Transparent,
            contentColor = if (dictating) Weave.colors.onIris else Weave.colors.muted,
        ),
    ) {
        Icon(ComposerIcons.Mic, contentDescription = if (dictating) "Stop dictation" else "Dictate")
    }
}
