package site.healk.app

import androidx.compose.animation.core.withInfiniteAnimationFrameNanos
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.MotionDurationScale
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.CollectionInfo
import androidx.compose.ui.semantics.collectionInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.JsonElement
import site.healk.core.bool
import site.healk.core.str
import site.healk.core.text

/** Скорости бегущих капсул, точек в секунду, те же, что в app.js. Плюс это влево, минус вправо. */
const val CAPS_CLINICS = 8f
const val CAPS_DOCTORS = -20f / 3
const val CAPS_MARKET = 10f

/**
 * Бегущие капсулы: ряд едет сам и повторяется без шва, пальцем листается по кругу, после паузы едет с того же места.
 * Ряд короче экрана стоит: одинаковых капсул рядом нет. Если в Android выключены анимации, ряд только листают.
 * [endless] выключает только проверка: бесконечную анимацию Compose в проверках останавливает сам.
 */
@Composable fun <T> Capsules(list: List<T>, speed: Float, key: (T) -> String, modifier: Modifier = Modifier, endless: Boolean = true, item: @Composable (T) -> Unit) {
    if (list.isEmpty()) return
    val n = list.size; val ids = list.joinToString(",") { key(it) }; val wide = LocalConfiguration.current.screenWidthDp; val px = speed * LocalDensity.current.density
    var loop by rememberSaveable(ids, wide) { mutableStateOf(false) }; var touched by remember { mutableStateOf(false) }; var rest by remember { mutableStateOf(false) }
    val state = rememberLazyListState()
    // Замыкаем ряд, только если он длиннее экрана.
    LaunchedEffect(ids, wide) {
        if (loop) return@LaunchedEffect
        val i = snapshotFlow { state.layoutInfo }.first { it.totalItemsCount == n && it.visibleItemsInfo.isNotEmpty() }; val seen = i.visibleItemsInfo
        val fits = seen.size == n && seen.last().offset + seen.last().size + i.mainAxisItemSpacing - seen.first().offset <= i.viewportSize.width
        if (n > 1 && !fits) { val at = state.firstVisibleItemIndex; val by = state.firstVisibleItemScrollOffset; loop = true; state.scrollToItem(Int.MAX_VALUE / 2 / n * n + at, by) }
    }
    LaunchedEffect(loop, touched, px) {
        if (!loop || touched) return@LaunchedEffect
        if (rest) { delay(900); while (state.isScrollInProgress) { snapshotFlow { state.isScrollInProgress }.first { !it }; delay(250) }; rest = false }
        if (currentCoroutineContext()[MotionDurationScale]?.scaleFactor == 0f) return@LaunchedEffect
        // Сдвиг только на целые точки экрана: буквы остаются чёткими, остаток копится.
        var last = 0L; var part = 0f
        val step = { now: Long -> if (last != 0L) { part += px * minOf(now - last, 50_000_000L) / 1e9f; val whole = part.toInt(); if (whole != 0) { part -= whole; state.dispatchRawDelta(whole.toFloat()) } }; last = now }
        while (true) if (endless) withInfiniteAnimationFrameNanos(step) else withFrameNanos(step)
    }
    LazyRow(modifier.semantics { collectionInfo = CollectionInfo(1, n) }.pointerInput(Unit) { awaitEachGesture {
        awaitFirstDown(false, PointerEventPass.Initial); touched = true; rest = true
        try { do { val e = awaitPointerEvent(PointerEventPass.Final) } while (e.changes.any { it.pressed }) } finally { touched = false }
    } }, state, PaddingValues(horizontal = 14.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) { items(if (loop) Int.MAX_VALUE else n) { item(list[it % n]) } }
}

/** Два ряда вверху ленты и поиска: медцентры, под ними врачи. Только тарифы Light и Pro, сначала Pro. */
@Composable fun People(all: List<JsonElement>) {
    val rows = remember(all) { listOf("clinic", "doctor").map { k -> all.filter { it.str("kind") == k && it.str("plan") in listOf("light", "pro") }.sortedByDescending { it.str("plan") == "pro" } }.filter { it.isNotEmpty() } }
    if (rows.isNotEmpty()) Column(Modifier.padding(bottom = 24.dp), Arrangement.spacedBy(8.dp)) { rows.forEach { list ->
        val clinic = list[0].str("kind") == "clinic"
        Capsules(list, if (clinic) CAPS_CLINICS else CAPS_DOCTORS, { it.text("id") }) { d -> Row(Modifier.tap { Nav.go(Route.Person(d.text("id"))) }.glass(Pill).padding(6.dp, 5.dp, 17.dp, 5.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            Avatar(d.title(), d.str("avatar"), 36.dp, true); Column { Txt(d.title(), 15.sp, weight = FontWeight.SemiBold, lines = 1); Txt(tr(if (clinic) d.text("city").ifEmpty { "Медцентр" } else d.text("specialty").ifEmpty { "Врач" }), 13.sp, Muted, lines = 1) }
        } }
    } }
}
