package site.healk.app

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeRight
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
    private fun row(n: Int, speed: Float) { ui.mainClock.autoAdvance = false; ui.setContent { Capsules(List(n) { "$it" }, speed, { it }, endless = false) { Box(Modifier.testTag("c$it").size(150.dp, 46.dp)) } }; repeat(10) { ui.mainClock.advanceTimeByFrame() } }
    private fun left(i: Int) = ui.onAllNodesWithTag("c$i")[0].getUnclippedBoundsInRoot().left.value
    private fun run(ms: Long) { ui.mainClock.advanceTimeBy(ms) }

    private fun speed(dp: Float) { row(6, dp); val a = left(1); run(3000); val v = (a - left(1)) / 3; assertTrue(abs(v - dp) < .25f, "скорость $v вместо $dp") }
    @Test fun clinics() = speed(CAPS_CLINICS)
    @Test fun doctors() = speed(CAPS_DOCTORS)
    @Test fun market() = speed(CAPS_MARKET)

    @Test fun touch() {
        row(6, CAPS_CLINICS); val a = left(1)
        ui.onRoot().performTouchInput { down(Offset(200f, 60f)) }; run(100); val b = left(1); run(2000); assertEquals(b, left(1), .01f); assertTrue(abs(a - b) < 2)
        ui.onRoot().performTouchInput { up() }; repeat(7) { run(100) }; assertEquals(b, left(1), .01f); repeat(20) { run(100) }; assertTrue(b - left(1) in 12f..18f, "после касания: ${b - left(1)}")
        // Листаем вправо: у начала ряда слева уже стоят последние капсулы
        ui.onRoot().performTouchInput { swipeRight(startX = 100f, endX = 1200f, durationMillis = 300) }; repeat(10) { run(100) }
        assertTrue((3..5).any { ui.onAllNodesWithTag("c$it").fetchSemanticsNodes().isNotEmpty() }, "вправо ряд не листается")
    }

    @Test fun short() { row(2, CAPS_CLINICS); val a = left(0); run(3000); assertEquals(a, left(0), .01f); assertEquals(1, ui.onAllNodesWithTag("c0").fetchSemanticsNodes().size) }
}
