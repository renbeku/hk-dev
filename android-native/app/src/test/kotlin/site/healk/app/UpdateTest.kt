package site.healk.app

import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.performClick
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.captureScreenRoboImage
import com.sun.net.httpserver.HttpServer
import java.net.InetSocketAddress
import java.security.MessageDigest
import kotlin.test.assertEquals
import kotlin.test.assertNull
import org.junit.After
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Обновление по кнопке: окно, полоса, скачивание, подменённый файл, «Позже». Сама установка проверяется на эмуляторе. */
@OptIn(ExperimentalRoborazziApi::class)
@RunWith(RobolectricTestRunner::class) @GraphicsMode(GraphicsMode.Mode.NATIVE) @Config(sdk = [36], qualifiers = "w393dp-h852dp-420dpi", application = TestApp::class)
class UpdateTest {
    @get:Rule val ui = createAndroidComposeRule<MainActivity>()
    private val apk = ByteArray(300_000) { it.toByte() }; private var sum = MessageDigest.getInstance("SHA-256").digest(apk).joinToString("") { "%02x".format(it) }; private var version = "9.9.9"
    private val web = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
        createContext("/") { x -> val b = if (x.requestURI.path.endsWith("latest.json")) """{"version":"$version","size":${apk.size},"sha256":"$sum"}""".toByteArray() else apk; x.sendResponseHeaders(200, b.size.toLong()); x.responseBody.use { it.write(b) } }; start() }
    private val ours = Update.ours

    @Before fun before() { Update.ours = { _, _ -> true }; ui.runOnUiThread { Nav.reset(); Update.feed = "http://127.0.0.1:${web.address.port}/"; Update.status = Update.Status.IDLE; Update.next = null; Hk.pref("updlater", null) } }
    @After fun after() { web.stop(0); Update.ours = ours; ui.runOnUiThread { Update.feed = ""; Update.status = Update.Status.OFF; Update.next = null } }
    private fun wait(s: Update.Status) = ui.waitUntil(10_000) { ui.waitForIdle(); Update.status == s }
    private fun check() { ui.runOnUiThread { Hk.go { Update.check(true) } } }

    @Test fun downloadsAndAsks() {
        check(); wait(Update.Status.AVAILABLE); ui.onAllNodesWithText("Вышла версия 9.9.9").onFirst().assertExists(); shot("u1-вход-полоса")
        ui.runOnUiThread { Hk.api.onSignedOut = {}; Hk.stage = Hk.Stage.OPEN }   // входа нет, экран открыт только ради окна
        ui.waitUntil(10_000) { ui.onAllNodesWithText("Вышло обновление HealKap").fetchSemanticsNodes().isNotEmpty() }; shot("u2-окно")
        ui.onAllNodes(hasText("Обновить") and hasClickAction()).onLast().performClick(); wait(Update.Status.READY)
        ui.waitUntil(10_000) { ui.onAllNodesWithText("Обновление скачано").fetchSemanticsNodes().isNotEmpty() }; shot("u3-скачано")
        ui.onAllNodes(hasText("Позже")).onLast().performClick(); ui.waitForIdle()
        assertEquals(0, ui.onAllNodesWithText("Обновление скачано").fetchSemanticsNodes().size); ui.onAllNodesWithText("Версия 9.9.9 скачана").onFirst().assertExists(); shot("u4-полоса")
        ui.runOnUiThread { Nav.tab(4) }; ui.waitForIdle(); shot("u5-настройки")
    }

    @Test fun refusesWrongFile() {
        sum = "0".repeat(64); check(); wait(Update.Status.AVAILABLE); ui.runOnUiThread { Hk.go { Update.download() } }
        ui.waitUntil(10_000) { ui.waitForIdle(); Update.fail != null }; assertEquals(Update.Fail.DOWNLOAD, Update.fail); assertEquals(Update.Status.AVAILABLE, Update.status)
    }

    @Test fun ignoresOld() { version = "0.0.1"; check(); wait(Update.Status.LATEST); assertNull(Update.next) }

    private fun shot(n: String) = captureScreenRoboImage("build/screens/$n.png")
}
