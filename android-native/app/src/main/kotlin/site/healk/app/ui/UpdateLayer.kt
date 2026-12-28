package site.healk.app

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.delay

private fun line(): String? { val v = Update.next?.version; return when (Update.status) {
    Update.Status.AVAILABLE -> tr("Вышла версия {1}", v); Update.Status.LOADING -> tr("Скачиваем версию {1}: {2}%", v, Update.percent); Update.Status.READY -> tr("Версия {1} скачана", v); Update.Status.INSTALLING -> tr("Устанавливаем обновление"); else -> null } }
private fun failure(): String? = when (Update.fail) {
    Update.Fail.CHECK -> tr("Не получилось проверить. Проверьте интернет и попробуйте ещё раз."); Update.Fail.DOWNLOAD -> tr("Не получилось скачать. Проверьте интернет и попробуйте ещё раз."); Update.Fail.INSTALL -> tr("Не получилось установить. Попробуйте ещё раз."); null -> null }
private fun press() { Hk.go { if (Update.status == Update.Status.READY) Update.install() else Update.download() } }

/** Виден ли верх экрана с полосой: во время звонка её нет. */
val updateBar get() = line() != null && Calls.now == null

/** Синяя полоса вверху: видна до обновления на всех страницах, при входе и на закрытом экране. */
@Composable fun UpdateBar() {
    if (updateBar) Row(Modifier.fillMaxWidth().background(Blue).statusBarsPadding().heightIn(min = 46.dp).padding(start = 16.dp, end = 8.dp, top = 5.dp, bottom = 5.dp).semantics { liveRegion = LiveRegionMode.Polite }, Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) { Txt(line().orEmpty(), 14.sp, weight = FontWeight.SemiBold); failure()?.let { Txt(it, 12.sp) } }
        if (!Update.busy) Box(Modifier.heightIn(min = 36.dp).tap(onClick = { press() }).background(Color(0x40000000), RoundedCornerShape(50)).padding(horizontal = 14.dp), Alignment.Center) { Txt(tr(if (Update.status == Update.Status.READY) "Установить" else "Обновить"), 14.sp, weight = FontWeight.SemiBold, lines = 1) }
    }
}

/** Проверка по времени и окно посреди экрана. Окно ждёт удобной минуты: не при звонке, не на закрытом экране и не поверх открытой страницы. */
@Composable fun UpdateLayer() {
    if (Update.status == Update.Status.OFF) return
    val owner = LocalLifecycleOwner.current
    LaunchedEffect(owner) { owner.lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) { delay(3000); while (true) { runCatching { Update.tick() }; delay(60_000) } } }
    LaunchedEffect(Hk.stage) { if (Hk.stage == Hk.Stage.OPEN) Update.updated()?.let { Hk.say(tr("Приложение обновлено до версии {1}", it)) } }
    var shown by remember { mutableStateOf<Update.Status?>(null) }; val st = Update.status; val calm = Hk.stage == Hk.Stage.OPEN && Calls.now == null && Nav.stack.isEmpty()
    LaunchedEffect(st, Update.next, calm) { while (true) { shown = if (calm && Update.fail == null && (st == Update.Status.AVAILABLE || st == Update.Status.READY) && (shown == st || !Update.quiet())) st else null; if (shown != null) return@LaunchedEffect; delay(60_000) } }
    if (shown != null && shown == st) Dialog({ Update.later(); shown = null }, DialogProperties(usePlatformDefaultWidth = false)) {
        Column(Modifier.padding(horizontal = 24.dp).widthIn(max = 420.dp).fillMaxWidth().glass(RoundedCornerShape(30.dp), Color(0xFF101012)).padding(20.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            val ready = st == Update.Status.READY
            Ic(R.drawable.ic_down, 34.dp, Blue); Gap(12.dp); Txt(tr(if (ready) "Обновление скачано" else "Вышло обновление HealKap"), 19.sp, weight = FontWeight.Bold, align = TextAlign.Center); Gap(6.dp); Txt(line().orEmpty(), 15.sp, weight = FontWeight.SemiBold, align = TextAlign.Center); Gap(8.dp)
            Txt(tr(if (ready) "Приложение закроется и обновится меньше чем за минуту. Если Android спросит разрешение на установку, разрешите её для HealKap." else "Нажмите «Обновить»: приложение скачает новую версию, а вы можете пользоваться им дальше."), 14.5.sp, Muted, align = TextAlign.Center)
            Gap(18.dp); Btn(tr(if (ready) "Установить" else "Обновить"), Modifier.fillMaxWidth()) { Update.later(); shown = null; press() }; Gap(9.dp); Btn(tr("Позже"), Modifier.fillMaxWidth(), Kind.GLASS) { Update.later(); shown = null }
        }
    }
}

/** Строки «О приложении» в настройках. */
@Composable fun AboutBlock() {
    Title(tr("О приложении")); Block {
        val st = Update.status; val on = st != Update.Status.OFF
        SetRow(R.drawable.ic_devices, tr("Версия"), value = BuildConfig.VERSION_NAME, last = !on)
        if (on) SetRow(R.drawable.ic_down, tr(when (st) { Update.Status.AVAILABLE -> "Обновить"; Update.Status.READY -> "Установить"; else -> "Проверить обновления" }), note = failure() ?: line() ?: when (st) { Update.Status.CHECKING -> tr("Проверяем…"); Update.Status.LATEST -> tr("У вас последняя версия"); else -> "" }, last = true) {
            if (st == Update.Status.AVAILABLE || st == Update.Status.READY) press() else if (!Update.busy) Hk.go { Update.check(true) }
        }
    }
}
