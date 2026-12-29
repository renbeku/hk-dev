package site.healk.app

import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Тот же путь на настоящем Android: ключи Android, база, сеть и камера настоящие. */
@RunWith(AndroidJUnit4::class)
class DeviceTest {
    @get:Rule val ui = createAndroidComposeRule<MainActivity>()
    @Test fun walk() {
        ui.runOnUiThread { I18n.set("ru") }   // эмулятор по умолчанию английский
        val dir = File(InstrumentationRegistry.getInstrumentation().targetContext.getExternalFilesDir(null), "screens").apply { mkdirs() }
        val w = Walk(ui, BuildConfig.SERVER, 60_000) { n -> android.util.Log.i("HkWalk", n); InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot()?.let { b -> File(dir, "$n.png").outputStream().use { b.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) } } }
        w.all(); w.doctor(); w.closed(); w.demo(); w.signup()   // после signup человек остаётся в аккаунте, поэтому он последний
    }
}
