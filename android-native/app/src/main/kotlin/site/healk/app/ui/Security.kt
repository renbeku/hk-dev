package site.healk.app

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import site.healk.core.*


/** Важное действие сервер выполняет только после подтверждения: пароль или код из письма. После ответа действие повторяется само. */
object Confirm { var next by mutableStateOf<Pair<suspend () -> Unit, () -> Unit>?>(null)
    /** Шаг «Подтвердите почту»: годится только код из письма. */
    var mailStep = false }

fun Hk.sure(done: () -> Unit = {}, f: suspend () -> Unit) = act(done) { try { f() } catch (e: HkError) { if (e.code == "fresh_required" || e.code == "stepup_required") Confirm.next = f to done else throw e } }

@Composable fun ConfirmLayer() {
    val (f, done) = Confirm.next ?: return; var ways by remember { mutableStateOf<JsonElement?>(null) }; var mail by remember { mutableStateOf(false) }; var ticket by remember { mutableStateOf<String?>(null) }; var pw by remember { mutableStateOf("") }; var code by remember { mutableStateOf("") }; var totp by remember { mutableStateOf("") }; var busy by remember { mutableStateOf(false) }
    val step = remember(f) { Confirm.mailStep }; fun close() { Confirm.next = null; Confirm.mailStep = false }
    LaunchedEffect(f) { try { ways = Hk.api.get("/app/me/confirm").at("ways"); mail = step || !ways.bool("password") } catch (e: Exception) { Hk.say(errText(e)); close() } }
    Sheet({ close() }) {
        Txt(tr(if (step) "Подтвердите почту" else "Подтвердите, что это вы"), 19.sp, weight = FontWeight.Bold); Gap(12.dp); val w = ways
        if (w == null) Box(Modifier.fillMaxWidth().padding(30.dp), Alignment.Center) { Spin() }
        else if (!w.bool("mail") && (step || !w.bool("password"))) Txt(tr("Выйдите из аккаунта, войдите снова и повторите."), 14.5.sp, Muted)
        else {
            val ask = mail && ticket == null; if (ask && step) Txt(tr("Пришлём 6 цифр на почту вашего аккаунта"), 14.sp, Muted); if (mail && ticket != null) Txt(tr("Код отправлен на почту аккаунта."), 14.sp, Muted, modifier = Modifier.padding(bottom = 10.dp))
            if (!ask) Block { if (!mail) Field(tr("Пароль от аккаунта"), pw, { pw = it }, type = KeyboardType.Password, secret = true) else Field(tr("Код из письма"), code, { code = it.take(12) }, type = KeyboardType.Number); if (w.bool("twofa")) { Line(); Field(tr("Код из приложения аутентификатора"), totp, { totp = it.take(20) }) } }
            Gap(14.dp); Btn(tr(if (ask) "Получить код на почту" else "Подтвердить"), Modifier.fillMaxWidth(), busy = busy, enabled = ask || (if (mail) code.isNotBlank() else pw.isNotEmpty()) && (!w.bool("twofa") || totp.isNotBlank())) { busy = true; Hk.act({ busy = false }) {
                if (ask) ticket = Hk.api.post("/app/me/confirm/code").text("ticket") else {
                    try { Hk.api.post("/app/me/confirm", obj("password" to pw.takeIf { !mail }, "ticket" to ticket.takeIf { mail }, "code" to code.trim().takeIf { mail }, "totp" to totp.trim().takeIf { w.bool("twofa") })) } catch (e: HkError) { if (e.code == "ticket_expired") ticket = null; throw if (e.code == "bad_2fa_code") HkError("bad_code", e.status) else e }
                    close(); Hk.act(done, f = f)
                } } }
            if (!step && w.bool("password") && w.bool("mail")) Link(tr(if (mail) "Подтвердить паролем" else "Подтвердить кодом из письма"), Modifier.fillMaxWidth()) { mail = !mail }
        }
    }
}

/* ---------- пароль, код пароль, двухфакторная защита ---------- */

private fun weak(o: String, n: String, n2: String) = when { n.length < 8 -> "Новый пароль: не менее 8 символов"; n.length > 64 -> "Новый пароль: не длиннее 64 символов"; n.any { it !in '!'..'~' } -> "Только латинские буквы, цифры и знаки, без пробелов"; n.none { it in 'A'..'Z' } -> "Нужна хотя бы одна заглавная латинская буква"; n.none { it in '0'..'9' } -> "Нужна хотя бы одна цифра"; n != n2 -> "Пароли не совпадают"; n == o -> "Новый пароль должен отличаться"; else -> null }

@Composable fun SecurityScreen() {
    val fa = load("2fa") { Hk.api.get("/app/me/2fa") }; val conf = load("ways") { Hk.api.get("/app/me/confirm") }; var pass by remember { mutableStateOf(false) }; var bio by remember { mutableStateOf(Lock.bio) }; var set by remember { mutableStateOf("") }; var codes by remember { mutableStateOf<List<String>?>(null) }
    val act = androidx.activity.compose.LocalActivity.current as? androidx.fragment.app.FragmentActivity
    if (pass) { androidx.activity.compose.BackHandler { pass = false }; NewPassScreen({ pass = false }) { pass = false; bio = Lock.bio; Hk.say(tr("Код пароль изменён")) }; return }
    Page(tr("Пароль и безопасность")) {
        Block {
            val on = fa.value.bool("enabled"); SwitchRow(R.drawable.ic_shield, tr("Двухфакторная защита"), if (fa.value == null) "" else tr(if (on) "Включена: вход по паролю и коду из приложения" else "Дополнительный код при входе"), on, fa.value != null) { set = if (it) "on" else "off" }
            if (on) SetRow(R.drawable.ic_docs, tr("Запасные коды для входа"), value = fa.value.text("backupLeft")) { set = "backup" }
            SetRow(R.drawable.ic_lock, tr("Сменить код пароль"), note = tr("6 цифр при запуске и после 5 минут без действий"), last = !bioReady()) { pass = true }
            if (bioReady() && act != null) SwitchRow(R.drawable.ic_finger, tr("Вход по отпечатку или лицу"), tr("Разблокировка при запуске"), bio, last = true) { v -> if (v) bioAsk(act) { Lock.bio = true; bio = true } else { Lock.bio = false; bio = false } }
        }
        if (conf.value.at("ways").bool("password")) {
            var o by remember { mutableStateOf("") }; var n by remember { mutableStateOf("") }; var n2 by remember { mutableStateOf("") }; var c by remember { mutableStateOf("") }; var busy by remember { mutableStateOf(false) }; val need = fa.value.bool("enabled"); val bad = weak(o, n, n2)
            Title(tr("Сменить пароль")); Block { Field(tr("Текущий пароль"), o, { o = it }, type = KeyboardType.Password, secret = true); Line(); Field(tr("Новый пароль (от 8 символов)"), n, { n = it }, type = KeyboardType.Password, secret = true); Line(); Field(tr("Повторите новый пароль"), n2, { n2 = it }, type = KeyboardType.Password, secret = true, action = ImeAction.Done); if (need) { Line(); Field(tr("Код из приложения"), c, { c = it.take(20) }) } }
            if (n.isNotEmpty() || n2.isNotEmpty()) Txt(tr(bad ?: "Пароль подходит"), 13.5.sp, if (bad == null) Green else Red, modifier = Modifier.padding(8.dp, 8.dp)); Txt(tr("После смены пароля другие устройства выйдут из аккаунта."), 13.sp, Muted, modifier = Modifier.padding(8.dp, 8.dp))
            Btn(tr("Сохранить пароль"), Modifier.fillMaxWidth(), busy = busy, enabled = o.isNotEmpty() && bad == null && (!need || c.isNotBlank())) { busy = true; Hk.act({ busy = false }) { Hk.api.post("/app/me/password", obj("old" to o, "password" to n, "code" to c.trim().takeIf { need })); o = ""; n = ""; n2 = ""; c = ""; Hk.say(tr("Пароль изменён")) } }
        }
    }
    if (set.isNotEmpty()) TwoFa(set, fa.value.bool("needPassword"), { set = "" }) { l -> set = ""; fa.reload(); codes = l }
    codes?.takeIf { it.isNotEmpty() }?.let { l -> Sheet({ codes = null }) { Txt(tr("Запасные коды для входа"), 19.sp, weight = FontWeight.Bold); Txt(tr("Сохраните их: они показываются один раз. Каждый код подходит для одного входа, если телефона с приложением аутентификатором нет под рукой."), 14.sp, Muted, modifier = Modifier.padding(vertical = 10.dp))
        Column(Modifier.fillMaxWidth().glass().padding(16.dp), Arrangement.spacedBy(8.dp)) { l.chunked(2).forEach { r -> Row(Modifier.fillMaxWidth(), Arrangement.SpaceEvenly) { r.forEach { Txt(it, 16.sp, weight = FontWeight.SemiBold) } } } }; Gap(14.dp); Btn(tr("Скопировать"), Modifier.fillMaxWidth()) { copy(l.joinToString("\n"), tr("Коды скопированы")) }; Gap(8.dp); Btn(tr("Готово"), Modifier.fillMaxWidth(), Kind.GLASS) { codes = null } } }
}

@Composable private fun TwoFa(what: String, needPw: Boolean, onClose: () -> Unit, onDone: (List<String>) -> Unit) = Sheet(onClose) {
    var pw by remember { mutableStateOf("") }; var code by remember { mutableStateOf("") }; var key by remember { mutableStateOf<JsonElement?>(null) }; var busy by remember { mutableStateOf(false) }; val k = key
    Txt(tr(when (what) { "on" -> "Двухфакторная защита"; "off" -> "Выключить защиту"; else -> "Запасные коды для входа" }), 19.sp, weight = FontWeight.Bold)
    Txt(tr(when { what == "off" -> "Без защиты для входа будет достаточно пароля. Подтвердите паролем и кодом из приложения (или запасным кодом)."; what == "backup" -> "Введите код из приложения аутентификатора. Старые запасные коды перестанут действовать."; k == null -> "Кроме пароля при входе понадобится код из приложения аутентификатора, например Google Authenticator."; else -> "Добавьте ключ в приложение аутентификатор и введите 6 цифр, которые оно покажет." }), 14.sp, Muted, modifier = Modifier.padding(vertical = 10.dp))
    if (k != null) { Column(Modifier.fillMaxWidth().glass().padding(16.dp)) { Txt(k.text("secret"), 16.sp, weight = FontWeight.SemiBold, align = TextAlign.Center, modifier = Modifier.fillMaxWidth()) }; Gap(8.dp); Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { Btn(tr("Скопировать ключ"), Modifier.weight(1f), Kind.GLASS, height = 44.dp) { copy(k.text("secret").replace(" ", ""), tr("Ключ скопирован")) }; Btn(tr("Открыть приложение"), Modifier.weight(1f), Kind.GLASS, height = 44.dp) { link(k.text("uri")) } }; Gap(10.dp) }
    val pass = needPw && (what == "off" || (what == "on" && k == null)); val num = what != "on" || k != null
    if (pass || num) Block { if (pass) Field(tr("Пароль от аккаунта"), pw, { pw = it }, type = KeyboardType.Password, secret = true); if (pass && num) Line(); if (num) Field(tr("Код из приложения"), code, { code = it.take(12) }, type = if (what == "off") KeyboardType.Text else KeyboardType.Number) }; Gap(14.dp)
    Btn(tr(when { what == "off" -> "Выключить защиту"; what == "backup" -> "Создать коды"; k == null -> "Продолжить"; else -> "Включить защиту" }), Modifier.fillMaxWidth(), if (what == "off") Kind.RED else Kind.BLUE, busy, (!pass || pw.isNotEmpty()) && (!num || code.isNotBlank())) { busy = true; Hk.sure({ busy = false }) {
        val c = code.trim(); fun codes(r: JsonElement) = r.list("backupCodes").map { (it as JsonPrimitive).content }
        when { what == "off" -> { Hk.api.post("/app/me/2fa/disable", obj("code" to c, "password" to pw.takeIf { needPw })); onDone(emptyList()); Hk.say(tr("Двухфакторная защита выключена")) }; what == "backup" -> onDone(codes(Hk.api.post("/app/me/2fa/backup", obj("code" to c)))); k == null -> key = Hk.api.post("/app/me/2fa/setup", obj("password" to pw.takeIf { needPw })); else -> { onDone(codes(Hk.api.post("/app/me/2fa/enable", obj("code" to c)))); Hk.say(tr("Защита включена")) } }
    } }
}

/* ---------- устройства ---------- */

private fun device(u: String): String { if (u.startsWith("HealKap-Android")) return "HealKap · " + (Regex("\\(.*; (.*)\\)").find(u)?.groupValues?.get(1) ?: "Android"); val os = listOf("iPhone", "iPad", "Android", "Mac", "Windows", "Linux").firstOrNull { it in u } ?: return tr("Устройство"); val br = listOf("Edg/" to "Edge", "OPR/" to "Opera", "Firefox/" to "Firefox", "Chrome/" to "Chrome", "Safari/" to "Safari").firstOrNull { it.first in u }?.second; return if (br == null) os else "$os · $br" }

@Composable fun DevicesScreen() {
    val box = load("devices") { Hk.api.get("/app/me/sessions").items() }; var due by remember { mutableStateOf(false) }; var all by remember { mutableStateOf(false) }
    fun out(path: String, said: String) = Hk.act { val r = Hk.api.post(path); box.reload(); Hk.say(said); if (r.bool("keyDue")) due = true }
    Page(tr("Связанные устройства")) { box.Show { l -> Column { Block { l.sortedByDescending { it.bool("current") }.forEachIndexed { i, d -> val cur = d.bool("current"); SetRow(R.drawable.ic_devices, device(d.text("userAgent")), note = if (cur) tr("Это устройство") else instant(d.str("lastSeenAt"))?.let { ago(it) }.orEmpty(), last = i == l.lastIndex, right = { if (!cur) Link(tr("Выйти"), color = Red) { out("/app/me/sessions/${d.text("id")}/revoke", tr("Устройство отключено")) } }) } }
        Gap(14.dp); if (l.size > 1) Btn(tr("Завершить все другие сеансы"), Modifier.fillMaxWidth(), Kind.RED) { all = true } else Txt(tr("Других устройств нет."), 14.sp, Muted, align = TextAlign.Center, modifier = Modifier.fillMaxWidth()) } } }
    if (all) Ask(tr("Завершить все другие сеансы?"), tr("На остальных устройствах понадобится войти заново."), tr("Завершить"), true, onNo = { all = false }) { out("/app/me/sessions/revoke-others", tr("Все другие сеансы завершены")) }
    if (due) DueAsk { due = false }
}
@Composable private fun DueAsk(onClose: () -> Unit) = Ask(tr("Сменить ключ переписки"), tr("Сеанс завершён, но на том устройстве остался ключ переписки. Смените его. Остальные ваши устройства продолжат работать.") + if (Hk.e2ee.server?.hasBackup == true) " " + tr("Прежний код восстановления перестанет действовать, понадобится новый.") else "", tr("Сменить ключ переписки"), onNo = onClose) { Hk.sure { Hk.e2ee.revokeDevice(null); Hk.say(tr("Ключ переписки сменён")) } }

@Composable fun PrivacyScreen() {
    val box = load("privacy") { obj("dm" to Hk.api.get("/app/me/dm-policy").text("policy"), "calls" to Hk.api.get("/app/me/calls-policy").text("policy"), "blocks" to Hk.api.get("/app/blocks"), "open" to Hk.api.get("/app/me/clinic-access"), "quiet" to Hk.api.get("/app/me/greetings"), "results" to if (Hk.pro) null else Hk.api.get("/app/me/result-access")) }; var off by remember { mutableStateOf<JsonElement?>(null) }
    fun put(p: String, on: Boolean) = Hk.act({ box.reload() }) { Hk.api.put("/app/me/$p", obj("policy" to if (on) "all" else "none")) }
    Page(tr("Конфиденциальность")) { box.Show { b -> Column {
        Block { SwitchRow(R.drawable.ic_chat, tr("Писать мне по нику"), on = b.str("dm") == "all") { put("dm-policy", it) }; SwitchRow(R.drawable.ic_phone, tr("Входящие звонки"), on = b.str("calls") == "all", last = true) { put("calls-policy", it) } }
        Title(tr("Доступ медцентров к моим данным")); Block { val l = b.list("open"); if (l.isEmpty()) Txt(tr("Вы никому не открыли эти данные"), 14.5.sp, Muted, modifier = Modifier.padding(18.dp, 14.dp)); l.forEachIndexed { i, c -> SetRow(null, c.text("name"), note = tr("Видит дату рождения, пол и город"), last = i == l.lastIndex, right = { Link(tr("Отозвать"), color = Red) { off = c } }) } }
        ResultAccess(b.list("results")) { box.reload() }
        val q = b.list("quiet"); if (q.isNotEmpty()) { Title(tr("Поздравления от медцентров")); Block { q.forEachIndexed { i, c -> SetRow(null, c.text("name"), note = tr("Вы отказались от поздравлений"), last = i == q.lastIndex, right = { Link(tr("Снова получать")) { Hk.act({ box.reload() }) { Hk.api.put("/app/me/greetings/" + c.text("id"), obj("on" to true)); Hk.say(tr("Поздравления снова включены")) } } }) } } }
        Title(tr("Заблокированные")); Block { val l = b.list("blocks"); if (l.isEmpty()) Txt(tr("Никого нет. Заблокировать собеседника можно в переписке, нажав на его имя"), 14.5.sp, Muted, modifier = Modifier.padding(18.dp, 14.dp)); l.forEachIndexed { i, u -> SetRow(R.drawable.ic_user, u.str("nick")?.let { "@$it" } ?: tr("Пользователь"), last = i == l.lastIndex, right = { Link(tr("Разблокировать")) { Hk.act({ box.reload() }) { Hk.chats.block(u.text("id"), false); Hk.say(tr("Пользователь разблокирован")) } } }) } }
    } } }
    off?.let { c -> Ask(tr("Отозвать доступ"), tr(if (c.str("org") == "lab") "Лаборатория «{1}» больше не увидит дату рождения, пол и город из вашего аккаунта. Записи на анализы останутся." else "Медцентр «{1}» больше не увидит дату рождения, пол и город из вашего аккаунта. Записи на приём останутся.", c.text("name")), tr("Отозвать"), true, onNo = { off = null }) { Hk.act({ box.reload() }) { Hk.api.del("/app/me/clinic-access/" + c.text("id")); Hk.say(tr("Доступ отозван")) } } }
}

/* ---------- шифрование переписки ---------- */

@Composable fun EncryptionScreen() {
    val st by Hk.e2ee.state.collectAsState(); val moving by Hk.e2ee.moving.collectAsState(); var n by remember { mutableIntStateOf(0) }; var again by remember { mutableStateOf(false) }; var code by remember { mutableStateOf<String?>(null) }; var busy by remember { mutableStateOf("") }; var ask by remember { mutableStateOf("") }; var dev by remember { mutableStateOf<E2ee.MyDevice?>(null) }
    LaunchedEffect(Unit) { runCatching { Hk.e2ee.init(true) }; n++ }; val s = remember(st, n) { Hk.e2ee.server }
    fun link() { busy = "link"; Hk.act({ busy = "" }) { Hk.e2ee.requestLink { e -> Hk.scope.launch0({}) { if (e == null) { Hk.say(tr("Переписка открыта")); Hk.chats.refresh() } else Hk.say(errText(e)) } } } }
    Page(tr("Шифрование переписки")) {
        Column(Modifier.fillMaxWidth().padding(14.dp, 14.dp), horizontalAlignment = Alignment.CenterHorizontally) { Box(Modifier.size(64.dp).glass(CircleShape), Alignment.Center) { Ic(R.drawable.ic_lock, 28.dp, Blue) }; Gap(12.dp)
            Txt(tr(if (st == E2ee.State.RESTORE) "Откройте переписку на этом устройстве" else if (again) "Вернуть переписку" else "Сквозное шифрование"), 19.sp, weight = FontWeight.Bold, align = TextAlign.Center)
            Txt(tr(if (st == E2ee.State.RESTORE) "Переписка зашифрована ключом, который хранится только на ваших устройствах." else if (again) "Загрузите прежние сообщения с другого устройства или по коду восстановления." else "Сообщения, фото, видео, голосовые и документы шифруются на телефоне. Сервер HealKap хранит их только в зашифрованном виде и прочитать не может."), 14.sp, Muted, align = TextAlign.Center, modifier = Modifier.padding(top = 6.dp)) }
        val m = moving
        if (m != null) { Block { Column(Modifier.padding(18.dp).fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            Txt(tr(if (m.all == null) "На другом устройстве появится вопрос. Проверьте, что там такой же код:" else "Загружаем переписку"), 14.sp, Muted, align = TextAlign.Center); Txt(if (m.all == null) m.code else "${m.n} / ${m.all}", 24.sp, weight = FontWeight.Bold, modifier = Modifier.padding(vertical = 12.dp))
            Txt(tr(if (m.off) "Нет связи. Загрузка продолжится сама, когда связь появится." else if (m.all == null) "Ждём подтверждения…" else "Эту страницу можно закрыть, загрузка продолжится."), 13.5.sp, Muted, align = TextAlign.Center); if (m.all == null) Link(tr("Отменить")) { Hk.act { Hk.e2ee.cancelLink() } } } }; return@Page }
        if (st == E2ee.State.LOADING || st == E2ee.State.OFF) Box(Modifier.fillMaxWidth().padding(30.dp), Alignment.Center) { Spin() }
        else if (st == E2ee.State.ERROR) Empty(tr("Не удалось загрузить"), tr("Проверьте интернет и попробуйте ещё раз."), action = tr("Повторить")) { Hk.act { Hk.e2ee.init(true); n++ } }
        else if (st == E2ee.State.RESTORE || again) {
            if (s?.hasBackup == true) { var c by remember { mutableStateOf("") }; Title(tr("Код восстановления переписки")); Block { Field("", c, { c = it.uppercase().take(40) }, "XXXX XXXX XXXX XXXX XXXX XXXX", type = KeyboardType.Password, action = ImeAction.Done) }; Gap(10.dp); Btn(tr("Открыть переписку"), Modifier.fillMaxWidth(), busy = busy == "code", enabled = c.filter { it.isLetterOrDigit() }.length >= 16) { busy = "code"; Hk.act({ busy = "" }) { try { Hk.e2ee.restoreWithCode(c) } catch (e: HkError) { if (e.code == "bad_code") { Hk.say(tr("Код не подходит. Проверьте его")); return@act } else if (e.code == "key_changed") { Hk.say(tr("Этот код от прежнего ключа")); return@act } else throw e }; again = false; Hk.say(tr("Переписка открыта")); Hk.chats.refresh() } } }
            Title(tr("С другого устройства")); Txt(tr("Откройте HealKap на телефоне, где переписка уже открыта, и подтвердите вход."), 14.sp, Muted, modifier = Modifier.padding(6.dp, 0.dp, 6.dp, 10.dp)); Btn(tr("Запросить с другого устройства"), Modifier.fillMaxWidth(), if (s?.hasBackup == true) Kind.GLASS else Kind.BLUE, busy == "link") { link() }
            if (!again) { Title(tr("Нет доступа к прежним устройствам")); Txt(tr("Создайте новый ключ: прежние сообщения на этом устройстве не откроются, новые будут работать. Собеседники увидят, что ключ сменился."), 14.sp, Muted, modifier = Modifier.padding(6.dp, 0.dp, 6.dp, 10.dp)); Btn(tr("Создать новый ключ"), Modifier.fillMaxWidth(), Kind.RED, busy == "reset") { ask = "reset" } }
            else Link(tr("Назад"), Modifier.fillMaxWidth(), Muted) { again = false }
        } else {
            Title(tr("Код восстановления переписки")); Txt(tr(if (s?.hasBackup == true) "Открывает прежнюю переписку на новом телефоне. Для входа в аккаунт не подходит" else "Не создан. Без него на новом телефоне (если старого уже нет) прежняя переписка не откроется."), 14.sp, Muted, modifier = Modifier.padding(6.dp, 0.dp, 6.dp, 10.dp))
            Btn(tr(if (s?.hasBackup == true) "Создать новый код" else "Создать код восстановления"), Modifier.fillMaxWidth(), busy = busy == "backup") { busy = "backup"; Hk.act({ busy = "" }) { runCatching { Hk.e2ee.gather() }; code = Hk.e2ee.makeBackup(); Hk.e2ee.init(true); n++ } }
            Title(tr("Устройства с перепиской")); if (s?.due == true) { Btn(tr("Сменить ключ переписки"), Modifier.fillMaxWidth(), Kind.RED) { ask = "due" }; Gap(10.dp) }
            if (Hk.e2ee.full) Txt(tr("Подключено слишком много устройств, новые сообщения здесь не откроются. Отключите лишнее в этом списке"), 14.sp, Red, modifier = Modifier.padding(6.dp, 0.dp, 6.dp, 10.dp))
            load("e2dev$n") { Hk.e2ee.myDevices() }.Show { l -> Block { l.forEachIndexed { i, d -> SetRow(R.drawable.ic_devices, d.name.ifEmpty { tr("Устройство") }, note = if (d.current) tr("Это устройство") else instant(d.seen)?.let { ago(it) }.orEmpty(), last = i == l.lastIndex, right = { if (!d.current) Link(tr("Отключить"), color = Red) { dev = d } }) } } }
            Title(tr("Не видны прежние сообщения")); Btn(tr("Вернуть переписку"), Modifier.fillMaxWidth(), Kind.GLASS) { again = true }
            Txt(tr("У каждого устройства свои ключи, ключ каждого сообщения одноразовый (прямая секретность): даже если ключи украдут, прежние сообщения с сервера не прочитать."), 13.sp, Muted, modifier = Modifier.padding(6.dp, 16.dp))
        }
    }
    code?.let { c -> Sheet({ code = null }) { Txt(tr("Сохраните этот код"), 19.sp, weight = FontWeight.Bold); Txt(tr("Он показывается один раз. HealKap его не хранит и восстановить не сможет."), 14.sp, Muted, modifier = Modifier.padding(vertical = 10.dp)); Column(Modifier.fillMaxWidth().glass().padding(18.dp)) { Txt(c, 20.sp, weight = FontWeight.Bold, align = TextAlign.Center, modifier = Modifier.fillMaxWidth()) }; Gap(14.dp); Btn(tr("Скопировать"), Modifier.fillMaxWidth()) { copy(c, tr("Код скопирован")) }; Gap(8.dp); Btn(tr("Готово"), Modifier.fillMaxWidth(), Kind.GLASS) { code = null } } }
    if (ask == "due") DueAsk { ask = "" }
    if (ask == "reset") Ask(tr("Создать новый ключ?"), tr("Прежние сообщения на этом устройстве не откроются. Собеседники увидят, что ключ сменился."), tr("Создать новый ключ"), true, onNo = { ask = "" }) { busy = "reset"; Hk.sure({ busy = "" }) { Hk.e2ee.resetKey(); n++; Hk.say(tr("Новый ключ создан")); Hk.chats.refresh() } }
    dev?.let { d -> Ask(tr("Отключить устройство?"), tr("Вход на этом устройстве закроется, ключ переписки сменится. Остальные ваши устройства продолжат работать."), tr("Отключить"), true, onNo = { dev = null }) { Hk.sure { Hk.e2ee.revokeDevice(d.id); n++; Hk.say(tr("Устройство отключено")) } } }
}

/** Новое устройство просит открыть переписку: решает человек, сверив код. */
@Composable fun LinkLayer() {
    var l by remember { mutableStateOf<E2ee.LinkRequest?>(null) }; val skip = remember { mutableStateMapOf<String, Long>() }; var busy by remember { mutableStateOf(false) }; val st by Hk.e2ee.state.collectAsState()
    LaunchedEffect(st) { while (st == E2ee.State.READY) { if (l == null) runCatching { l = Hk.e2ee.pendingLinks().firstOrNull { (skip[it.id] ?: 0) < System.currentTimeMillis() } }; kotlinx.coroutines.delay(12_000) } }
    val x = l ?: return
    Sheet({ skip[x.id] = System.currentTimeMillis() + 60_000; l = null }) {
        Txt(tr("Новое устройство"), 19.sp, weight = FontWeight.Bold); Txt(x.name.ifEmpty { tr("Устройство") } + " " + tr("просит открыть вашу переписку"), 15.sp, modifier = Modifier.padding(vertical = 8.dp)); Txt(tr("На новом устройстве должен быть этот код:"), 14.sp, Muted); Txt(x.code, 26.sp, weight = FontWeight.Bold, align = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(14.dp))
        Txt(tr("Если вы сейчас не входили на другом устройстве или код другой, нажмите «Отклонить»."), 14.sp, Muted); Gap(14.dp)
        Btn(tr("Открыть переписку"), Modifier.fillMaxWidth(), busy = busy) { busy = true; Hk.act({ busy = false }) { runCatching { Hk.e2ee.gather() }; Hk.e2ee.approveLink(x); l = null; Hk.say(tr("Переписка открыта на новом устройстве")) } }; Gap(8.dp)
        Btn(tr("Отклонить"), Modifier.fillMaxWidth(), Kind.GLASS) { skip[x.id] = Long.MAX_VALUE; l = null; Hk.go { Hk.e2ee.declineLink(x.id) } }
    }
}
