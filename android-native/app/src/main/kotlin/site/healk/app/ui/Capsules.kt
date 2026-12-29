package site.healk.app

import android.provider.Settings
import android.view.accessibility.AccessibilityManager
import androidx.compose.animation.core.withInfiniteAnimationFrameNanos
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableFloatState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.CollectionInfo
import androidx.compose.ui.semantics.collectionInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.sign
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.JsonElement
import site.healk.core.bool
import site.healk.core.str
import site.healk.core.text

/** Скорости бегущих капсул, точек в секунду, те же, что в app.js. Плюс это влево, минус вправо. */
const val CAPS_CLINICS = 8f
const val CAPS_DOCTORS = -20f / 3
const val CAPS_MARKET = 10f
/** Доля соседнего ряда; за сколько секунд гаснет толчок; слабее PUSH направление не меняет. Как GEAR, FADE и PUSH в app.js. */
private const val GEAR = -.35f
private const val FADE = .45f
private const val PUSH = 20f

/** Доля обычной скорости: ползунок в панели (rowSpeed в /public/config). 0: ряды стоят, листать их можно. Движение за пальцем не меняется. */
var rowPace by mutableFloatStateOf(1f); private set
fun paceRows(percent: Int?) { rowPace = ((percent ?: 100) / 100f).coerceIn(0f, 5f) }
/** Столько капсул держим в ряду вместе с демо, как ROW_MAX в app.js. */
private const val ROW_MAX = 24
private var turn = (0..999).random(); private var turned = 0L
/** Номер смены демо в рядах: растёт не чаще раза в минуту. */
fun rowTurn(): Int { val t = System.currentTimeMillis(); if (t - turned > 60_000) { turned = t; turn++ }; return turn }
/** Настоящие люди первыми, демо занимают свободные места и сменяют друг друга, когда ряд открывают снова не раньше чем через минуту. */
fun <T> withDemo(all: List<T>, turn: Int, demo: (T) -> Boolean): List<T> { val (d, real) = all.partition(demo); val n = minOf(d.size, maxOf(0, ROW_MAX - real.size)); return real + List(n) { d[(turn.toLong() * n + it).mod(d.size)] } }

class CapsRow(val order: Int, val speed: Float, val state: LazyListState, val dir: MutableFloatState, val loop: () -> Boolean) {
    var v = 0f; private var part = 0f
    /** Сдвиг только на целые точки экрана: буквы остаются чёткими, остаток копится. */
    fun move(px: Float) { part += px; val whole = part.toInt(); if (whole != 0) { part -= whole; state.dispatchRawDelta(whole.toFloat()) } }
}

/** Ряды, сцепленные как шестерёнки: палец ведёт свой ряд, соседний едет навстречу, после толчка скорость гаснет до медленного хода. */
class Gears(private val density: Float, private val calm: Boolean) {
    private val rows = mutableStateListOf<CapsRow>(); private var held by mutableStateOf(false); private var kick by mutableIntStateOf(0)
    private fun far(a: CapsRow, b: CapsRow): Float { var k = 1f; repeat(abs(a.order - b.order)) { k *= GEAR }; return k }
    fun add(r: CapsRow) { rows += r }
    fun remove(r: CapsRow) { rows -= r }
    /** Палец на ряду. Правда, если ряд ещё летел от толчка: такое касание его только останавливает. */
    fun hold(lead: CapsRow): Boolean { val flew = abs(lead.v) > 60; held = true; rows.forEach { it.v = 0f }; return flew }
    fun drag(lead: CapsRow, px: Float) = rows.forEach { if (it === lead) it.move(px) else if (!calm) it.move(px * far(it, lead)) }
    /** Отпустили: [v] точек в секунду, плюс это влево. */
    fun release(lead: CapsRow, v: Float) { rows.forEach { val k = far(it, lead); if (abs(v) >= PUSH) it.dir.floatValue = sign(v * k); it.v = if (it === lead) v else if (calm) 0f else v * k }; held = false; kick++ }

    suspend fun run(endless: Boolean) { while (true) {
        snapshotFlow { kick; !held && moving() }.first { it }   // палец держит ряд или ехать нечему: кадры не считаем
        var last = 0L
        val step = { now: Long -> if (last != 0L && !held) { val dt = minOf(now - last, 50_000_000L) / 1e9f; val e = exp(-dt / FADE)
            rows.forEach { val goal = goal(it); val d = it.v - goal; it.move((goal * dt + d * FADE * (1 - e)) * density); it.v = goal + d * e } }; last = now }
        while (!held && moving()) if (endless) withInfiniteAnimationFrameNanos(step) else withFrameNanos(step)
    } }
    private fun goal(r: CapsRow) = if (calm || !r.loop()) 0f else r.dir.floatValue * abs(r.speed) * rowPace
    private fun moving() = rows.any { r -> goal(r) != 0f || abs(r.v) > .5f }
}

/** [endless] выключает только проверка: бесконечную анимацию Compose в проверках останавливает сам. */
@Composable fun rememberGears(endless: Boolean = true): Gears {
    val c = LocalContext.current; val density = LocalDensity.current.density
    // Анимации в Android выключены или включён экранный диктор: сами ряды стоят, их только листают.
    val calm = remember { Settings.Global.getFloat(c.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f || c.getSystemService(AccessibilityManager::class.java)?.isTouchExplorationEnabled == true }
    val g = remember(density, calm) { Gears(density, calm) }
    LaunchedEffect(g) { g.run(endless) }
    return g
}

/** Бегущие капсулы: ряд едет сам, повторяется без шва и листается по кругу. Ряд короче экрана стоит: одинаковых капсул рядом нет. */
@Composable fun <T> Capsules(list: List<T>, speed: Float, key: (T) -> String, modifier: Modifier = Modifier, gears: Gears = rememberGears(), order: Int = 0, item: @Composable (T) -> Unit) {
    if (list.isEmpty()) return
    val n = list.size; val ids = list.joinToString(",") { key(it) }; val wide = LocalConfiguration.current.screenWidthDp
    var loop by rememberSaveable(ids, wide) { mutableStateOf(false) }; val dir = rememberSaveable { mutableFloatStateOf(sign(speed)) }; val state = rememberLazyListState()
    val looped by rememberUpdatedState(loop); val row = remember(gears) { CapsRow(order, speed, state, dir) { looped } }
    DisposableEffect(gears, row) { gears.add(row); onDispose { gears.remove(row) } }
    // Замыкаем ряд, только если он длиннее экрана.
    LaunchedEffect(ids, wide) {
        if (loop) return@LaunchedEffect
        val i = snapshotFlow { state.layoutInfo }.first { it.totalItemsCount == n && it.visibleItemsInfo.isNotEmpty() }; val seen = i.visibleItemsInfo
        val fits = seen.size == n && seen.last().offset + seen.last().size + i.mainAxisItemSpacing - seen.first().offset <= i.viewportSize.width
        if (n > 1 && !fits) { val at = state.firstVisibleItemIndex; val by = state.firstVisibleItemScrollOffset; loop = true; state.scrollToItem(Int.MAX_VALUE / 2 / n * n + at, by) }
    }
    LazyRow(modifier.semantics { collectionInfo = CollectionInfo(1, n) }.pointerInput(gears, row) { awaitEachGesture {
        // Смотрим раньше самих капсул: сдвиг вбок забираем себе, вверх и вниз отдаём странице, короткое касание остаётся нажатием.
        val down = awaitFirstDown(false, PointerEventPass.Initial); if (gears.hold(row)) down.consume()
        val way = ArrayDeque(listOf(down.uptimeMillis to down.position.x)); var x = down.position.x; var on = false; var v = 0f
        try { while (true) {
            val c = awaitPointerEvent(PointerEventPass.Initial).changes.firstOrNull { it.id == down.id } ?: break
            if (!c.pressed) { val a = way.first(); val b = way.last(); if (on) { c.consume(); if (b.first > a.first && c.uptimeMillis - b.first < 80) v = (a.second - b.second) / (b.first - a.first) * 1000 / density }; break }   // палец замер перед тем, как отпустить: толчка нет
            way.addLast(c.uptimeMillis to c.position.x); while (way.size > 2 && c.uptimeMillis - way.first().first > 100) way.removeFirst()
            val dx = abs(c.position.x - down.position.x); val dy = abs(c.position.y - down.position.y)
            if (on) { c.consume(); gears.drag(row, x - c.position.x); x = c.position.x }
            else if (dy > viewConfiguration.touchSlop && dy >= dx) break
            else if (dx > viewConfiguration.touchSlop) { on = true; x = c.position.x; c.consume() }
        } } finally { gears.release(row, v) }
    } }, state, PaddingValues(horizontal = 14.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) { items(if (loop) Int.MAX_VALUE else n) { item(list[it % n]) } }
}

/** Два ряда вверху ленты и поиска: медцентры, под ними врачи. Только тарифы Light и Pro, сначала Pro. */
@Composable fun People(all: List<JsonElement>, below: Dp = 24.dp) {
    val now = remember { rowTurn() }
    val rows = remember(all) { listOf("clinic", "doctor").map { k -> all.filter { it.str("kind") == k && it.str("plan") in listOf("light", "pro") }.sortedByDescending { it.str("plan") == "pro" }.let { l -> withDemo(l, now) { it.bool("demo") } } }.filter { it.isNotEmpty() } }
    val gears = rememberGears()
    if (rows.isNotEmpty()) Column(Modifier.padding(bottom = below), Arrangement.spacedBy(8.dp)) { rows.forEach { list ->
        val clinic = list[0].str("kind") == "clinic"
        Capsules(list, if (clinic) CAPS_CLINICS else CAPS_DOCTORS, { it.text("id") }, gears = gears, order = if (clinic) 0 else 1) { d -> Row(Modifier.tap { Nav.go(Route.Person(d.text("id"))) }.glass(Pill).padding(6.dp, 5.dp, 17.dp, 5.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            Avatar(d.title(), d.str("thumb")?.ifEmpty { null } ?: d.str("avatar"), 36.dp, true); Column { Txt(d.title(), 15.sp, weight = FontWeight.SemiBold, lines = 1); Txt(tr(if (clinic) (if (d.center()) d.text("city").ifEmpty { "Медцентр" } else orgName(d.str("org"))) else d.text("specialty").ifEmpty { "Врач" }), 13.sp, Muted, lines = 1) }
        } }
    } }
}
