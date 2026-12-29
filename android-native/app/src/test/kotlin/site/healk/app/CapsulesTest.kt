package site.healk.app

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.size
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.TouchInjectionScope
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import kotlin.math.abs
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** Бегущие капсулы: скорость и направление как на сайте, касание останавливает ряд, листать можно по кругу, короткий ряд стоит. */
@RunWith(RobolectricTestRunner::class) @Config(sdk = [36], qualifiers = "w440dp-h900dp-480dpi", application = android.app.Application::class)
class CapsulesTest {
    @get:Rule val ui = createComposeRule()
    /** Два сцепленных ряда: капсулы первого c0, c1, второго d0, d1. */
    private fun rows(n: Int, speed: Float = CAPS_CLINICS) { ui.mainClock.autoAdvance = false
        ui.setContent { val g = rememberGears(endless = false); Column { listOf("c" to speed, "d" to CAPS_DOCTORS).forEachIndexed { i, (t, v) -> Capsules(List(n) { "$t$it" }, v, { it }, gears = g, order = i) { Box(Modifier.testTag(it).size(150.dp, 46.dp).clickable { clicks += it }) } } } }; run(3200) }
    private val clicks = mutableListOf<String>()
    private fun left(t: String) = ui.onAllNodesWithTag(t)[0].getUnclippedBoundsInRoot().left.value
    private fun run(ms: Long) = repeat((ms / 16).toInt()) { if (it % 6 == 0) ui.waitForIdle(); ui.mainClock.advanceTimeByFrame() }
    /** Сколько точек ряд проехал влево: капсулы уходят за край, поэтому складываем короткие шаги по кругу (6 капсул по 158). */
    private inner class Way(val t: String) { val n = 6; val loop = n * 158f; fun at() = (0 until n).firstNotNullOf { i -> runCatching { left("$t$i") - i * 158 }.getOrNull() }; var last = at(); var sum = 0f; fun next(): Float { val x = at(); var d = (last - x) % loop; if (d > loop / 2) d -= loop; if (d < -loop / 2) d += loop; last = x; sum += d; return sum } }
    private fun finger(f: TouchInjectionScope.() -> Unit) = ui.onRoot().performTouchInput(f)
    private fun drag(dx: Float, ms: Int = 160) { val k = ms / 16; repeat(k) { finger { moveBy(Offset(dx * density / k, 0f)) }; ui.mainClock.advanceTimeByFrame() } }

    private fun speed(dp: Float) { rows(6, dp); val w = Way("c"); run(3200); val v = w.next() / 3.2f; assertTrue(abs(v - dp) < .25f, "скорость $v вместо $dp") }
    @Test fun clinics() = speed(CAPS_CLINICS)
    @Test fun doctors() = speed(CAPS_DOCTORS)
    @Test fun market() = speed(CAPS_MARKET)

    @Test fun finger() {
        rows(6); finger { down(Offset(600f, 60f)) }; run(64); drag(-20f, 16); val c = Way("c"); val d = Way("d")
        drag(-60f); assertEquals(60f, c.next(), 1f); assertEquals(-21f, d.next(), 1f)   // один к одному, сосед навстречу
        run(320); assertEquals(60f, c.next(), 1f); finger { up() }; run(3200); assertTrue(c.next() - 60 in 18f..26f, "без толчка направление прежнее: ${c.sum}"); assertTrue(clicks.isEmpty(), "листание не нажатие")
        // Толчок вправо: гаснет и едет вправо, сосед влево
        finger { down(Offset(300f, 60f)) }; drag(120f); finger { up() }; run(32); c.next(); val from = c.sum; repeat(12) { run(16); c.next() }; assertTrue(c.sum - from < -40, "толчка нет: ${c.sum - from}")
        repeat(300) { run(16); c.next(); d.next() }; val a = c.sum; val b = d.sum; run(1600); assertTrue(abs((c.next() - a) / 1.6f + 8) < .6f, "ход ${(c.sum - a) / 1.6f}"); assertTrue(abs((d.next() - b) / 1.6f - 6.67f) < .6f, "сосед ${(d.sum - b) / 1.6f}")
        // Касание летящего ряда только останавливает, на медленном ходу открывает
        finger { down(Offset(300f, 60f)) }; drag(120f); finger { up() }; run(64); finger { down(Offset(600f, 60f)) }; run(32); val s = c.next(); run(160); assertEquals(s, c.next(), .5f); finger { up() }; run(3200); assertTrue(clicks.isEmpty(), "летящий ряд открыл карточку")
        val x = (0..5).firstNotNullOf { i -> runCatching { left("c$i") }.getOrNull()?.takeIf { it > 0 && it < 280 } } + 75; finger { down(Offset(x * density, 60f)) }; run(48); finger { up() }; run(200); assertEquals(1, clicks.size)
    }

    /** Ползунок «Скорость» в панели: доля обычной скорости, ноль останавливает ряд, палец его двигает по-прежнему. */
    @Test fun pace() { try { paceRows(200); rows(6); val w = Way("c"); run(3200); assertTrue(abs(w.next() / 3.2f - 16) < .5f, "вдвое быстрее: ${w.sum / 3.2f}")
        paceRows(0); run(3200); w.next(); val a = w.sum; run(1600); assertEquals(a, w.next(), .5f); finger { down(Offset(600f, 60f)) }; run(64); drag(-20f, 16); w.next(); val b = w.sum; drag(-60f); assertEquals(60f, w.next() - b, 1f); run(320); finger { up() } } finally { paceRows(null) } }

    /** Настоящие люди первыми, демо только на свободные места и по кругу. */
    @Test fun demo() {
        val real = List(3) { "r$it" }; val d = List(40) { "d$it" }; fun row(t: Int, r: List<String> = real) = withDemo(d + r, t) { it[0] == 'd' }
        assertEquals(24, row(0).size); assertEquals(real, row(0).take(3)); assertTrue(row(0).drop(3).intersect(row(1).drop(3).toSet()).size < 21); assertEquals(24, row(999).toSet().size); assertEquals(30, row(5, List(30) { "r$it" }).size)
    }

    @Test fun short() { rows(2); val a = left("c0"); run(3200); assertEquals(a, left("c0"), .01f); assertEquals(1, ui.onAllNodesWithTag("c0").fetchSemanticsNodes().size) }
}
