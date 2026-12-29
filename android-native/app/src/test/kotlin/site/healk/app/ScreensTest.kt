package site.healk.app

import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.captureScreenRoboImage
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import site.healk.core.MemoryStore

val SERVER: String = System.getenv("HK_TEST_URL") ?: "http://127.0.0.1:8787"

/** Вместо зашифрованного хранилища память: ключей Android на компьютере нет. Само хранилище проверяет эмулятор. */
class TestApp : HkApp() { override fun start() { setTheme(R.style.App); Hk.start(this, MemoryStore().apply { put("app", "lang", "ru") }, SERVER) } }

@OptIn(ExperimentalRoborazziApi::class)
@RunWith(RobolectricTestRunner::class) @GraphicsMode(GraphicsMode.Mode.NATIVE) @Config(sdk = [36], qualifiers = "w393dp-h852dp-420dpi", application = TestApp::class)
class ScreensTest {
    @get:Rule val ui = createAndroidComposeRule<MainActivity>()
    /** Проверки идут в одном процессе: прошлая могла уйти на другую вкладку. */
    @org.junit.Before fun fresh() { Nav.reset(); Cache.clear() }
    @Test fun walk() = Walk(ui, SERVER, 10_000) { captureScreenRoboImage("build/screens/$it.png") }.all()
    @Test fun doctor() = Walk(ui, SERVER, 10_000) { captureScreenRoboImage("build/screens/$it.png") }.doctor()
    @Test fun demo() = Walk(ui, SERVER, 10_000) { captureScreenRoboImage("build/screens/$it.png") }.demo()
    @Test fun results() = Walk(ui, SERVER, 10_000) { captureScreenRoboImage("build/screens/$it.png") }.results()
    @Test fun closed() = Walk(ui, SERVER, 10_000) { captureScreenRoboImage("build/screens/$it.png") }.closed()
    /** Экран ниже, буквы крупнее: на таком телефоне кнопка регистрации раньше уходила под край. */
    @Test @Config(qualifiers = "w360dp-h720dp-420dpi", fontScale = 1.15f) fun signup() = Walk(ui, SERVER, 10_000) { captureScreenRoboImage("build/screens/$it.png") }.signup()
}
