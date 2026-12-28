package site.healk.app

import android.graphics.Bitmap
import android.graphics.Matrix
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.ClipOp
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import java.io.ByteArrayOutputStream
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import site.healk.core.HkError

/** Кадрирование фото перед отправкой: те же рамки и пределы, что в crop.js сайта. Файл собирается заново, места съёмки в нём нет. */
object Crop {
    class Ask(val pic: Bitmap, val ratios: List<Float>, val circle: Boolean, val side: Int, val done: CompletableDeferred<ByteArray?>)
    var now by mutableStateOf<Ask?>(null); private set

    /** Готовый JPEG или null, если человек передумал. [ratios]: 1 квадрат, 0.8 это 4:5, 0 как в самом фото. */
    suspend fun ask(b: ByteArray, circle: Boolean = false, side: Int = 1200, ratios: List<Float> = listOf(1f)): ByteArray? {
        val pic = withContext(Dispatchers.Default) { decode(b, 2400) } ?: throw HkError("bad_media"); val a = Ask(pic, ratios, circle, side, CompletableDeferred()); now = a
        return try { a.done.await() } catch (e: CancellationException) { throw e } finally { if (now === a) now = null }
    }
}

@Composable fun CropLayer() {
    val a = Crop.now ?: return; var pic by remember(a) { mutableStateOf(a.pic) }; var ratio by remember(a) { mutableFloatStateOf(a.ratios.first()) }; var zoom by remember(a) { mutableFloatStateOf(1f) }; var at by remember(a) { mutableStateOf(Offset.Zero) }; var box by remember { mutableStateOf(IntSize.Zero) }
    BackHandler { a.done.complete(null) }
    val r = if (ratio == 0f) pic.width.toFloat() / pic.height else ratio; val w = minOf(box.width * .91f, box.height * .94f * r); val h = w / r; val base = maxOf(w / pic.width, h / pic.height); val k = base * zoom
    fun hold(o: Offset, z: Float) = Offset(o.x.coerceIn(-(maxOf(0f, pic.width * base * z - w)) / 2, maxOf(0f, pic.width * base * z - w) / 2), o.y.coerceIn(-(maxOf(0f, pic.height * base * z - h)) / 2, maxOf(0f, pic.height * base * z - h) / 2))
    val image = remember(pic) { pic.asImageBitmap() }
    Column(Modifier.zIndex(8f).fillMaxSize().background(Color.Black).pointerInput(Unit) { }.statusBarsPadding().navigationBarsPadding().padding(20.dp), Arrangement.spacedBy(16.dp), Alignment.CenterHorizontally) {
        Txt(tr("Кадрирование"), 21.sp, weight = FontWeight.Bold); Txt(tr("Переместите и увеличьте"), 13.sp, Muted)
        Canvas(Modifier.weight(1f).fillMaxWidth().clipToBounds().onSizeChanged { box = it }.pointerInput(pic, ratio, box) { detectTransformGestures { _, pan, z, _ -> val n = (zoom * z).coerceIn(1f, 4f); at = hold((at + pan) * (n / zoom), n); zoom = n } }) {
            if (box == IntSize.Zero) return@Canvas
            val c = Offset(size.width / 2, size.height / 2); val iw = pic.width * k; val ih = pic.height * k; val frame = Rect(Offset(c.x - w / 2, c.y - h / 2), Size(w, h))
            drawImage(image, dstOffset = IntOffset((c.x + at.x - iw / 2).toInt(), (c.y + at.y - ih / 2).toInt()), dstSize = IntSize(iw.toInt(), ih.toInt()))
            val hole = Path().apply { if (a.circle) addOval(frame) else addRect(frame) }
            clipPath(hole, ClipOp.Difference) { drawRect(Color(0xA6000000)) }; drawPath(hole, White, style = Stroke(1.5.dp.toPx()))
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            if (a.ratios.size > 1) a.ratios.forEach { x -> Box(Modifier.height(36.dp).tap { ratio = x; zoom = 1f; at = Offset.Zero }.pick(x == ratio, Pill).padding(horizontal = 16.dp), Alignment.Center) { Txt(if (x == 1f) "1:1" else if (x == .8f) "4:5" else tr("Оригинал"), 14.sp, weight = FontWeight.Medium) } }
            IconBtn(R.drawable.ic_flip, tr("Повернуть")) { pic = Bitmap.createBitmap(pic, 0, 0, pic.width, pic.height, Matrix().apply { postRotate(-90f) }, true); zoom = 1f; at = Offset.Zero }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) { Btn(tr("Отмена"), Modifier.weight(1f), Kind.GLASS) { a.done.complete(null) }
            Btn(tr("Готово"), Modifier.weight(1f)) {
                val cw = minOf((w / k).toInt(), pic.width).coerceAtLeast(1); val ch = minOf((h / k).toInt(), pic.height).coerceAtLeast(1); val x = ((pic.width - w / k) / 2 - at.x / k).toInt().coerceIn(0, pic.width - cw); val y = ((pic.height - h / k) / 2 - at.y / k).toInt().coerceIn(0, pic.height - ch); val src = pic
                Hk.act { val s = minOf(1f, a.side.toFloat() / maxOf(cw, ch)); a.done.complete(withContext(Dispatchers.Default) { val cut = Bitmap.createBitmap(src, x, y, cw, ch, Matrix().apply { postScale(s, s) }, true); var q = 88; var out: ByteArray
                    do { out = ByteArrayOutputStream().also { cut.compress(Bitmap.CompressFormat.JPEG, q, it) }.toByteArray(); q -= 12 } while (out.size > 1_800_000 && q > 30); out }) } } }
    }
}

