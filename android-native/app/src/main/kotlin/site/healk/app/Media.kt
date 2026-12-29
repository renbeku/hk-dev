package site.healk.app

import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.getValue
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.exifinterface.media.ExifInterface
import java.io.ByteArrayOutputStream
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import site.healk.core.HkError

fun allowed(p: String) = ContextCompat.checkSelfPermission(Hk.ctx, p) == PackageManager.PERMISSION_GRANTED

/** Спросить разрешение в ту минуту, когда оно нужно. Уже дано: сразу продолжаем. */
@Composable fun permission(vararg names: String, onAnswer: (Boolean) -> Unit): () -> Unit {
    val cb by rememberUpdatedState(onAnswer)
    val l = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { r -> cb(r.values.any { it }) }
    return { if (names.all(::allowed)) cb(true) else l.launch(arrayOf(*names)) }
}

class Picked(val bytes: ByteArray, val name: String, val mime: String)

/** Системный выбор фото: доступ ко всей галерее приложению не нужен. */
@Composable fun photoPicker(video: Boolean = false, max: Int = 25, onPick: suspend (Picked) -> Unit): () -> Unit {
    val l = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { u -> if (u != null) Hk.act { onPick(readFile(u, max)) } }
    return { l.launch(PickVisualMediaRequest(if (video) ActivityResultContracts.PickVisualMedia.ImageAndVideo else ActivityResultContracts.PickVisualMedia.ImageOnly)) }
}

@Composable fun filePicker(max: Int = 15, onPick: suspend (Picked) -> Unit): () -> Unit {
    val l = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { u -> if (u != null) Hk.act { onPick(readFile(u, max)) } }
    return { l.launch(arrayOf("*/*")) }
}

suspend fun readFile(u: Uri, maxMb: Int): Picked = withContext(Dispatchers.IO) {
    val cr = Hk.ctx.contentResolver; val mime = cr.getType(u) ?: "application/octet-stream"; var name = "file"; var size = 0L
    cr.query(u, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { if (it.moveToFirst()) { name = it.getString(0) ?: name; size = it.getLong(1) } }
    if (size > maxMb shl 20 && !mime.startsWith("image/")) throw HkError("bad_media")
    val b = cr.openInputStream(u)?.use { it.readBytes() } ?: throw HkError("bad_media")
    if (b.size > 60 shl 20 || (!mime.startsWith("image/") && b.size > maxMb shl 20)) throw HkError("bad_media")
    Picked(b, name, mime)
}

/** Картинка нужного размера без перерасхода памяти. */
fun decode(b: ByteArray, side: Int = 2000): Bitmap? {
    val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }; BitmapFactory.decodeByteArray(b, 0, b.size, o)
    if (o.outWidth <= 0) return null
    var s = 1; while (maxOf(o.outWidth, o.outHeight) / (s * 2) >= side) s *= 2
    val raw = BitmapFactory.decodeByteArray(b, 0, b.size, BitmapFactory.Options().apply { inSampleSize = s }) ?: return null
    val turn = runCatching { ExifInterface(b.inputStream()).rotationDegrees }.getOrDefault(0); val k = minOf(1f, side.toFloat() / maxOf(raw.width, raw.height))
    return if (turn == 0 && k == 1f) raw else Bitmap.createBitmap(raw, 0, 0, raw.width, raw.height, Matrix().apply { postScale(k, k); postRotate(turn.toFloat()) }, true)
}

/** Фото уменьшается на телефоне. Вместе с пересохранением исчезают координаты съёмки и другие данные внутри файла. */
suspend fun shrink(b: ByteArray, side: Int = 2000, quality: Int = 85): ByteArray = withContext(Dispatchers.Default) {
    val bmp = decode(b, side) ?: throw HkError("bad_media"); ByteArrayOutputStream().also { bmp.compress(Bitmap.CompressFormat.JPEG, quality, it) }.toByteArray()
}

/** Открыть файл в другом приложении. Открытая копия живёт в кэше до следующего запуска. */
fun openFile(bytes: ByteArray, name: String, mime: String) {
    val dir = File(Hk.ctx.cacheDir, "open").apply { deleteRecursively(); mkdirs() }
    val f = File(dir, name.replace(Regex("[\\\\/:*?\"<>|\\u0000-\\u001f]"), "_").trim('.', ' ').take(100).ifEmpty { "file" }).apply { writeBytes(bytes) }
    val i = Intent(Intent.ACTION_VIEW).setDataAndType(FileProvider.getUriForFile(Hk.ctx, Hk.ctx.packageName + ".files", f), mime).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
    try { Hk.ctx.startActivity(i) } catch (_: android.content.ActivityNotFoundException) { Hk.say(tr("На телефоне нет приложения для этого файла")) }
}

fun share(text: String) = Hk.ctx.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
fun link(uri: String) { try { Hk.ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(uri)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } catch (_: android.content.ActivityNotFoundException) { Hk.say(tr("Не получилось. Попробуйте ещё раз")) } }
fun copy(text: String, said: String) { Hk.ctx.getSystemService(android.content.ClipboardManager::class.java).setPrimaryClip(android.content.ClipData.newPlainText("HealKap", text)); Hk.say(said) }

