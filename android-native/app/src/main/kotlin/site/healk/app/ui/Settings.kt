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
import java.time.LocalDate

@Composable fun SettingsScreen() {
    val me = Hk.me; val dir = Favs.ids.size; val appts = load("appts") { Hk.api.get("/app/appointments").items() }; val fresh = load("me") { Hk.api.get("/app/me") }
    var out by remember { mutableStateOf(false) }; var del by remember { mutableStateOf(false) }; var photo by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxSize().scroll()) {
        Top(tr("Настройки"), false) { Bell(); IconBtn(R.drawable.ic_share, tr("Поделиться")) { share("https://healk.site") } }
        val m = fresh.value ?: me
        Column(Modifier.fillMaxWidth().padding(vertical = 8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Box(Modifier.tap(label = tr("Фото профиля")) { photo = true }) { Avatar(m.text("name"), m.str("photo"), 108.dp, online = true) }; Gap(12.dp)
            Txt(m.text("name"), 21.sp, weight = FontWeight.Bold, align = TextAlign.Center); if (m.text("login").isNotEmpty()) Txt("@" + m.text("login"), 14.5.sp, Blue); if (m.text("city").isNotEmpty()) Txt(tr(m.text("city")), 14.sp, Muted)
        }
        Column(Modifier.padding(horizontal = 14.dp)) {
            val next = appts.value.orEmpty().count { it.str("status") == "booked" && !it.bool("past") }
            Title(tr("Моё")); Block {
                SetRow(R.drawable.ic_calendar, tr("Мои записи"), value = if (next > 0) "$next" else "") { Nav.go(Route.Appts) }; SetRow(R.drawable.ic_docs, tr("Мои документы")) { Nav.go(Route.Docs) }
                SetRow(R.drawable.ic_heart, tr("Избранные врачи"), value = if (dir > 0) "$dir" else "") { Nav.go(Route.Favs) }; SetRow(R.drawable.ic_bag, tr("Мои заказы"), last = true) { Nav.go(Route.Orders) }
            }
            Title(tr("Аккаунт")); Block {
                SetRow(R.drawable.ic_edit, tr("Изменить данные")) { Nav.go(Route.Edit) }; SetRow(R.drawable.ic_shield, tr("Пароль и безопасность")) { Nav.go(Route.Security) }; SetRow(R.drawable.ic_lock, tr("Шифрование переписки")) { Nav.go(Route.Encryption) }
                SetRow(R.drawable.ic_eye, tr("Конфиденциальность")) { Nav.go(Route.Privacy) }; SetRow(R.drawable.ic_devices, tr("Связанные устройства"), last = true) { Nav.go(Route.Devices) }
            }
            Title(tr("Приложение")); Block {
                SetRow(R.drawable.ic_bell, tr("Уведомления")) { Nav.go(Route.PushPrefs) }; SetRow(R.drawable.ic_globe, tr("Язык"), value = I18n.LANGS.first { it.first == I18n.lang }.second) { Nav.go(Route.Language) }
                SwitchRow(R.drawable.ic_haptic, tr("Виброотклик"), on = Hk.haptics, last = true) { Hk.haptics = it; Hk.pref("haptics", if (it) null else "off") }
            }
            Title(tr("Документы")); Block { SetRow(R.drawable.ic_file, tr("Условия использования")) { Nav.go(Route.Legal("terms")) }; SetRow(R.drawable.ic_file, tr("Политика конфиденциальности"), last = true) { Nav.go(Route.Legal("privacy")) } }
            Gap(22.dp); Btn(tr("Выйти из аккаунта"), Modifier.fillMaxWidth(), Kind.GLASS) { out = true }; Gap(6.dp); Link(tr("Удалить аккаунт"), Modifier.fillMaxWidth(), Red) { del = true }
            Txt("HealKap " + BuildConfig.VERSION_NAME, 12.sp, Dim, align = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 110.dp))
        }
    }
    if (out) Ask(tr("Выйти из аккаунта?"), tr("Вы сможете войти снова в любое время."), tr("Выйти"), onNo = { out = false }) { Hk.act { Hk.signOut() } }
    if (del) Ask(tr("Удалить аккаунт?"), tr("Заявку рассмотрит администрация HealKap и исполнит её в течение 30 дней. После удаления аккаунт ещё 30 дней можно восстановить по обращению, затем данные стираются."), tr("Отправить заявку"), true, onNo = { del = false }) { Hk.sure { Hk.api.post("/app/me/deletion-request"); Hk.say(tr("Заявка на удаление принята")) } }
    if (photo) PhotoSheet(fresh.value.str("photo") ?: me.str("photo")) { photo = false }
}

@Composable private fun PhotoSheet(now: String?, onClose: () -> Unit) {
    val pick = photoPicker { p -> Hk.act { Hk.say(tr("Отправляем фото…")); Hk.api.upload("/app/me/avatar", square(p.bytes)); onClose(); Hk.say(tr("Фото отправлено на проверку в HealKap")) } }
    Sheet(onClose) { Block { if (now != null) SetRow(R.drawable.ic_eye, tr("Посмотреть фото"), right = {}) { onClose(); Nav.go(Route.Photo(Hk.url(now))) }; SetRow(R.drawable.ic_image, tr("Выбрать новое фото"), note = tr("Новое фото появится после проверки HealKap"), last = true, right = {}) { pick() } } }
}
/** Квадрат из середины фото, 800 точек. */
private suspend fun square(b: ByteArray): ByteArray = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Default) {
    val s = decode(b, 1600) ?: throw HkError("bad_media"); val n = minOf(s.width, s.height); val c = android.graphics.Bitmap.createBitmap(s, (s.width - n) / 2, (s.height - n) / 2, n, n); val k = minOf(n, 800)
    java.io.ByteArrayOutputStream().also { android.graphics.Bitmap.createScaledBitmap(c, k, k, true).compress(android.graphics.Bitmap.CompressFormat.JPEG, 88, it) }.toByteArray()
}

/* ---------- уведомления ---------- */

@Composable fun NotesScreen() {
    val box = load("notes") { Hk.api.get("/app/notifications?lang=" + I18n.lang).list("items") }; val due = load("due") { Hk.api.get("/app/reviews/due").list("items") }; var wipe by remember { mutableStateOf(false) }
    val chats by Hk.chats.list.collectAsState(); val asks = chats.orEmpty().filter { it.request }
    LaunchedEffect(box.value) { if (box.value?.any { !it.bool("read") } == true) { runCatching { Hk.api.post("/app/notifications/read") }; Hk.unreadNotes = 0 } }
    Column(Modifier.fillMaxSize()) {
        Top(tr("Уведомления")) { if (!box.value.isNullOrEmpty()) IconBtn(R.drawable.ic_trash, tr("Очистить")) { wipe = true } }
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp, 4.dp, 14.dp, 50.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(asks, { it.id }) { c -> Block { SetRow(R.drawable.ic_chat, "@" + c.nick, note = tr("Запрос на переписку"), last = true) { Nav.go(Route.Room(c.id)) } } }
            items(due.value.orEmpty(), { "d" + it.text("id") }) { d -> Block { Row(Modifier.fillMaxWidth().tap { Nav.go(Route.Review(d.text("type"), d.text("id"), d.text("name"))) }.padding(12.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) { Avatar(d.text("name"), d.str("avatar"), 44.dp, true); Column(Modifier.weight(1f)) { Txt(d.text("name"), 15.sp, weight = FontWeight.SemiBold, lines = 1); Txt(tr(if (d.str("type") == "order") "Оцените заказ" else "Оцените приём"), 13.5.sp, Blue) }; Stars(0, 13.dp) } } }
            val l = box.value
            if (l == null) item { box.Show { } } else if (l.isEmpty() && asks.isEmpty() && due.value.isNullOrEmpty()) item { Empty(tr("Уведомлений пока нет"), tr("Здесь появятся ответы врачей, записи на приём и решения HealKap")) }
            items(l.orEmpty(), { it.text("id") }) { n -> Row(Modifier.fillMaxWidth().tap { if (n.text("open").isNotEmpty()) { Nav.open(n.text("open")) } }.glass(RoundedCornerShape(24.dp), if (n.bool("read")) Glass else Color(0xFF0B1E33)).padding(12.dp), Arrangement.spacedBy(12.dp)) {
                val img = n.str("avatar"); if (img != null || n.text("who").isNotEmpty()) Avatar(n.text("who").removePrefix("@"), img, 42.dp) else Box(Modifier.size(42.dp).glass(CircleShape), Alignment.Center) { Ic(noteIcon(n.text("kind")), 20.dp, if (n.text("kind").contains(Regex("reject|cancel|block|hidden"))) Red else Blue) }
                Column(Modifier.weight(1f)) { Txt(n.text("title"), 14.5.sp, weight = FontWeight.SemiBold); if (n.text("body").isNotEmpty()) Txt(n.text("body"), 14.sp, Color(0xFFC8C8CC)); Txt(instant(n.str("at"))?.let { ago(it) }.orEmpty(), 12.sp, Muted, modifier = Modifier.padding(top = 3.dp))
                    n.at("clinic")?.let { c -> if (!c.bool("off")) Link(tr("Не получать поздравления"), size = 13.sp) { Hk.act { Hk.api.put("/app/me/greetings/" + c.text("id"), obj("on" to false)); box.reload(); Hk.say(tr("Поздравления от этого медцентра больше не придут")) } } } }
            } }
        }
    }
    if (wipe) Ask(tr("Удалить все уведомления?"), yes = tr("Удалить"), danger = true, onNo = { wipe = false }) { Hk.act { Hk.api.post("/app/notifications/delete"); box.reload() } }
}
private fun noteIcon(k: String) = if (k.startsWith("appt") || k.startsWith("schedule")) R.drawable.ic_calendar else if (k.startsWith("order") || k.startsWith("product")) R.drawable.ic_bag else if (k.contains("comment")) R.drawable.ic_comment else if (k.contains("approved") || k == "verified") R.drawable.ic_check1 else R.drawable.ic_bell

@Composable fun PushPrefsScreen() {
    val box = load("prefs") { Hk.api.get("/app/push/prefs") }; var off by remember(box.value) { mutableStateOf(box.value.list("groups").flatMap { it.list("items") }.filter { !it.bool("on") }.map { it.text("key") }.toSet()) }
    val on = androidx.core.app.NotificationManagerCompat.from(Hk.ctx).areNotificationsEnabled()
    Page(tr("Уведомления")) {
        if (!on) Block { SetRow(R.drawable.ic_bell, tr("Уведомления выключены на телефоне"), note = tr("Нажмите, чтобы включить их в настройках телефона"), last = true) { Hk.ctx.startActivity(android.content.Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, Hk.ctx.packageName).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)) } }
        box.Show { p -> Column { p.list("groups").forEach { g -> Title(tr(g.text("title"))); Block { val l = g.list("items"); l.forEachIndexed { i, x -> val k = x.text("key"); val lock = x.bool("locked") || g.bool("locked")
            SwitchRow(null, tr(x.text("label")), x.text("hint").let { if (it.isEmpty()) "" else tr(it) }, lock || k !in off, !lock, i == l.lastIndex) { v -> val was = off; off = if (v) off - k else off + k; Hk.scope.launch0({}) { try { Hk.api.put("/app/push/prefs", obj("off" to off)); box.reload() } catch (e: Exception) { off = was; throw e } } } } } } } }
    }
}

/* ---------- мои записи ---------- */

@Composable fun ApptsScreen() {
    val box = load("appts") { Hk.api.get("/app/appointments").items() }; val dir = load("dir") { directory() }; var past by remember { mutableStateOf(false) }; var cancel by remember { mutableStateOf<JsonElement?>(null) }; var move by remember { mutableStateOf<JsonElement?>(null) }; var again by remember { mutableStateOf<JsonElement?>(null) }
    Column(Modifier.fillMaxSize()) {
        Top(tr("Мои записи")); Tabs(listOf(tr("Предстоящие"), tr("Прошедшие")), if (past) 1 else 0, Modifier.padding(14.dp, 4.dp, 14.dp, 10.dp)) { past = it == 1 }
        box.Show { all -> val l = all.filter { (it.str("status") != "booked" || it.bool("past")) == past }.let { x -> if (past) x.sortedByDescending { it.text("at") } else x.sortedBy { it.text("at") } }
            if (l.isEmpty()) Empty(tr(if (past) "Прошедших записей пока нет" else "Предстоящих записей нет"), tr("Выберите врача и удобное время"), action = tr("Найти врача")) { Nav.tab(1) }
            else LazyColumn(contentPadding = PaddingValues(14.dp, 0.dp, 14.dp, 50.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) { items(l, { it.text("id") }) { a ->
                val doc = a.at("doctor"); val d = dir.value?.find { it.str("id") == doc.str("id") }; val off = a.str("status") == "cancelled"
                Block { Column(Modifier.padding(16.dp)) {
                    Row(Modifier.tap(d != null) { Nav.go(Route.Person(doc.text("id"))) }, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) { Avatar(doc.text("name"), d?.str("avatar"), 50.dp, true); Column(Modifier.weight(1f)) { Row(verticalAlignment = Alignment.CenterVertically) { Txt(d?.title() ?: docName(doc.text("role"), doc.text("name")), 15.5.sp, weight = FontWeight.SemiBold, lines = 1, modifier = Modifier.weight(1f, false)); d?.let { Badge(it.bool("verified"), it.text("plan"), it.bool("celebrity"), 15.dp) } }; d?.let { Txt(about(it), 12.5.sp, Muted, lines = 1) } } }
                    Gap(12.dp); val st = if (off) "Отменена" to Red else if (past) "Приём состоялся" to Muted else if (a.bool("wait")) "Ожидает подтверждения" to Muted else "Подтверждена" to Green; Txt(tr(st.first), 13.5.sp, st.second, FontWeight.SemiBold)
                    val day = runCatching { LocalDate.parse(a.text("day")) }.getOrNull(); Info(R.drawable.ic_calendar, (day?.let { dayName(it) + ", " + weekday(it) + ", " } ?: "") + a.text("t") + (a.int("minutes")?.let { " · " + tr("{1} мин", it) } ?: ""), true)
                    listOf(a.at("clinic").str("name") ?: a.text("clinic").takeIf { !it.startsWith("{") }, a.str("address")).filter { !it.isNullOrEmpty() }.joinToString(", ").let { if (it.isNotEmpty()) Info(R.drawable.ic_pinf, it) }; Info(R.drawable.ic_docs, a.text("service").let { s -> if (s.startsWith("Консультация: ")) tr("Консультация") + ": " + tr(s.substringAfter(": ").replaceFirstChar { it.uppercase() }).replaceFirstChar { it.lowercase() } else tr(s) })
                    Gap(12.dp); val rv = a.at("review")
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        if (!past) { if (a.bool("movable") && a.str("clinic") == null && a.at("clinic") == null && d != null) Btn(tr("Перенести"), Modifier.weight(1f), Kind.GLASS, height = 42.dp) { move = a }; Btn(tr("Отменить"), Modifier.weight(1f), Kind.RED, height = 42.dp) { cancel = a } }
                        else { if (d != null) Btn(tr("Записаться снова"), Modifier.weight(1f), Kind.GLASS, height = 42.dp) { again = d }; if (!off && rv == null && a.bool("finished")) Btn(tr("Оставить отзыв"), Modifier.weight(1f), height = 42.dp) { Nav.go(Route.Review("appointment", a.text("id"), d?.title() ?: doc.text("name"))) } }
                        IconBtn(R.drawable.ic_chat, tr("Написать врачу")) { Hk.act { Nav.go(Route.Room(Hk.chats.start(doc.text("id")))) } }
                    }
                    if (rv != null) Row(Modifier.padding(top = 10.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) { Txt(tr(if (rv.str("status") == "pending") "На проверке" else "Ваша оценка"), 13.sp, Muted); Stars(rv.int("rating") ?: 0, 14.dp) }
                } }
            } }
        }
    }
    cancel?.let { a -> Ask(tr("Отменить запись?"), tr("Время снова станет свободным для других пациентов."), tr("Отменить запись"), true, tr("Назад"), { cancel = null }) { Hk.act { Hk.api.post("/app/appointments/${a.text("id")}/cancel"); box.reload(); Hk.say(tr("Запись отменена")) } } }
    move?.let { a -> dir.value?.find { it.str("id") == a.at("doctor").str("id") }?.let { d -> BookSheet(d, dir.value, a.text("id")) { move = null; box.reload() } } }
    again?.let { d -> BookSheet(d, dir.value.orEmpty()) { again = null; box.reload() } }
}
@Composable private fun Info(ic: Int, t: String, bold: Boolean = false) = Row(Modifier.padding(top = 8.dp), Arrangement.spacedBy(9.dp), Alignment.CenterVertically) { Ic(ic, 17.dp, Muted); Txt(t, 14.5.sp, weight = if (bold) FontWeight.SemiBold else FontWeight.Normal) }

@Composable fun ReviewScreen(r: Route.Review) {
    var n by remember { mutableIntStateOf(0) }; var text by remember { mutableStateOf("") }; var busy by remember { mutableStateOf(false) }
    Page(tr("Отзыв"), bottom = { Btn(tr("Отправить отзыв"), Modifier.fillMaxWidth(), busy = busy, enabled = n > 0 && text.trim().length >= 10) { busy = true; Hk.act({ busy = false }) { Hk.api.post("/app/reviews", obj((if (r.type == "order") "orderId" else "appointmentId") to r.id, "rating" to n, "body" to text.trim())); listOf("appts", "orders", "due").forEach(Cache::drop); Nav.back(); Hk.say(tr("Спасибо! Отзыв появится после проверки HealKap")) } } }) {
        Column(Modifier.fillMaxWidth().padding(vertical = 20.dp), horizontalAlignment = Alignment.CenterHorizontally) { Txt(r.name, 19.sp, weight = FontWeight.Bold, align = TextAlign.Center); Txt(tr(if (r.type == "order") "Оцените заказ" else "Оцените приём"), 14.5.sp, Muted, modifier = Modifier.padding(top = 4.dp, bottom = 16.dp)); Stars(n, 38.dp) { n = it } }
        Block { Field("", text, { text = it.take(2000) }, tr("Расскажите, что понравилось и что можно улучшить"), single = false, minLines = 5) }; Txt(tr("Отзыв увидят все. Не пишите в нём диагнозы и личные данные."), 13.sp, Muted, modifier = Modifier.padding(6.dp, 10.dp))
    }
}

/* ---------- мои документы ---------- */

@Composable fun DocsScreen() {
    val box = load("docs") { Hk.api.get("/app/me/documents").list("items") }; val st by Hk.e2ee.state.collectAsState(); var f by remember { mutableStateOf("") }; var add by remember { mutableStateOf(false) }; var pick by remember { mutableStateOf<JsonElement?>(null) }; var kind by remember { mutableStateOf("file") }; var busy by remember { mutableStateOf("") }
    fun put(p: Picked) = Hk.act({ busy = "" }) { busy = "+"; if (Hk.e2ee.init() != E2ee.State.READY) throw HkError("e2ee_restore")
        val image = p.mime.startsWith("image/"); val b = if (image) shrink(p.bytes, 2600, 90) else p.bytes; if (b.size > 15 shl 20) throw HkError("bad_media")
        val (ct, env) = Hk.e2ee.sealDoc(b, if (image) p.name.substringBeforeLast('.') + ".jpg" else p.name, if (image) "image/jpeg" else p.mime); Hk.api.upload("/app/me/documents?kind=$kind", ct, mapOf("X-HK-Doc-Enc" to env)); box.reload(); Hk.say(tr("Документ добавлен")) }
    val photo = photoPicker { put(it) }; val file = filePicker { put(it) }
    fun meta(d: JsonElement) = d.str("enc")?.let { e -> runCatching { Hk.e2ee.docMeta(e) }.getOrNull() }
    suspend fun read(d: JsonElement): ByteArray { val raw = Hk.api.download(d.text("url").removePrefix("/api")); return d.str("enc")?.let { Hk.e2ee.openDoc(it, raw) } ?: raw }
    fun show(d: JsonElement) { busy = d.text("id"); Hk.act({ busy = "" }) { val b = try { read(d) } catch (e: HkError) { throw e } catch (_: Exception) { throw HkError("e2ee_restore") }; val m = meta(d); val mime = m?.mime ?: d.text("mime"); if (mime.startsWith("image/")) Nav.go(Route.Photo(null, b)) else openFile(b, m?.name ?: d.text("name"), mime) } }
    Column(Modifier.fillMaxSize()) {
        Top(tr("Мои документы")) { if (busy == "+") Spin() else IconBtn(R.drawable.ic_plus, tr("Добавить документ")) { add = true } }
        if (st == E2ee.State.RESTORE) Block(Modifier.padding(14.dp, 4.dp)) { SetRow(R.drawable.ic_lock, tr("Откройте переписку на этом устройстве"), note = tr("Документы зашифрованы тем же ключом, что и переписка"), last = true) { Nav.go(Route.Encryption) } }
        Gap(4.dp); Chips(listOf("" to tr("Все"), "xray" to tr("Рентген"), "photo" to tr("Фото"), "file" to tr("Файлы")), f) { f = it }; Gap(8.dp)
        box.Show { all -> val l = all.filter { f.isEmpty() || it.str("kind") == f }; if (l.isEmpty()) Empty(tr("Документов пока нет"), tr("Нажмите плюс, чтобы добавить снимок, фото или файл")) else LazyColumn(contentPadding = PaddingValues(14.dp, 4.dp, 14.dp, 50.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) { items(l, { it.text("id") }) { d -> val m = remember(d, st) { meta(d) }
            Row(Modifier.fillMaxWidth().tap(busy.isEmpty()) { show(d) }.glass(RoundedCornerShape(24.dp)).padding(12.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) { Box(Modifier.size(46.dp).glass(RoundedCornerShape(15.dp)), Alignment.Center) { if (busy == d.text("id")) Spin(20.dp) else Ic(when (d.str("kind")) { "xray" -> R.drawable.ic_xray; "photo" -> R.drawable.ic_image; else -> R.drawable.ic_file }, 22.dp, Blue) }
                Column(Modifier.weight(1f)) { Txt(m?.name ?: d.str("name")?.ifEmpty { null } ?: tr("Зашифрованный документ"), 15.sp, weight = FontWeight.Medium, lines = 1); Txt(tr(mapOf("xray" to "Рентген", "photo" to "Фото")[d.text("kind")] ?: "Файл") + " · " + (instant(d.str("createdAt"))?.let { dayName(it.day()) }.orEmpty()) + " · " + fileSize(m?.size ?: d.num("size")?.toLong() ?: 0), 12.5.sp, Muted, lines = 1) }
                Box(Modifier.size(40.dp).tap(label = tr("Действия")) { pick = d }, Alignment.Center) { Ic(R.drawable.ic_more, 20.dp, Muted) } } } } }
    }
    if (add) Sheet({ add = false }) { Block { SetRow(R.drawable.ic_xray, tr("Рентгеновский снимок")) { kind = "xray"; add = false; photo() }; SetRow(R.drawable.ic_image, tr("Фото")) { kind = "photo"; add = false; photo() }; SetRow(R.drawable.ic_file, tr("Файл"), note = tr("До 15 МБ"), last = true) { kind = "file"; add = false; file() } }
        Txt(tr("Документ шифруется на этом телефоне. HealKap открыть его не может."), 13.sp, Muted, align = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(top = 12.dp)) }
    pick?.let { d -> Sheet({ pick = null }) { Block { SetRow(R.drawable.ic_down, tr("Открыть в другом приложении"), right = {}) { pick = null; Hk.act { val m = meta(d); openFile(read(d), m?.name ?: d.text("name"), m?.mime ?: d.text("mime")) } }; if (d.str("own") != "false") SetRow(R.drawable.ic_trash, tr("Удалить документ"), color = Red, last = true, right = {}) { pick = null; Hk.act { Hk.api.del("/app/me/documents/" + d.text("id")); box.reload(); Hk.say(tr("Документ удалён")) } } } } }
}

/* ---------- личные данные ---------- */

@Composable fun EditScreen() {
    val me = load("me") { Hk.api.get("/app/me") }; val req = load("change") { obj("r" to Hk.api.get("/app/me/profile-change").at("request")) }
    Page(tr("Изменить данные")) { me.Show { m ->
        var login by remember { mutableStateOf(m.text("login")) }; var name by remember { mutableStateOf(m.text("name")) }; var city by remember { mutableStateOf(m.text("city")) }; var mail by remember { mutableStateOf("") }; var sex by remember { mutableStateOf(m.text("sex")) }; var busy by remember { mutableStateOf(false) }
        Column {
            val r = req.value.at("r"); val wait = r.str("status") == "pending"; val names = mapOf("login" to "Логин", "name" to "Имя", "city" to "Город", "email" to "Почта", "sex" to "Пол")
            Block { Column(Modifier.padding(18.dp, 14.dp)) {
                Txt(tr(if (wait) "Изменения на проверке" else if (r.str("status") == "rejected") "Изменения отклонены" else "Изменения проверяет HealKap"), 15.5.sp, if (r.str("status") == "rejected") Red else White, FontWeight.SemiBold)
                Txt(if (wait) tr("Пока HealKap проверяет, везде видны прежние данные") else if (r.str("status") == "rejected") r.str("note")?.let { tr("Причина:") + " " + it } ?: "" else tr("Новые данные и фото появятся после проверки."), 13.5.sp, Muted)
                if (wait) { (r.at("data") as? kotlinx.serialization.json.JsonObject)?.forEach { (k, v) -> names[k]?.let { Txt(tr(it) + ": " + ((v as? JsonPrimitive)?.content ?: ""), 14.sp, modifier = Modifier.padding(top = 5.dp)) } }; if (r.bool("photo")) Txt(tr("Новое фото"), 14.sp, modifier = Modifier.padding(top = 5.dp)); Link(tr("Отозвать заявку"), Modifier.offset((-10).dp), Red) { Hk.act { Hk.api.post("/app/me/profile-change/cancel"); req.reload(); Hk.say(tr("Заявка отозвана")) } } }
            } }
            Gap(12.dp); Block {
                Field(tr("Логин"), login, { login = it.lowercase().filter { c -> c in 'a'..'z' || c in '0'..'9' || c == '_' }.take(16) }); Line()
                Field(tr("Фамилия и имя"), name, { name = it.filter { c -> c in 'A'..'Z' || c in 'a'..'z' || c in " '-" }.take(80) }, tr("Только латинские буквы")); Line(); Field(tr("Город"), city, { city = it.take(60) }); Line()
                Field(tr("Почта"), mail, { mail = it.trim().take(120) }, m.text("emailMask"), type = KeyboardType.Email, action = ImeAction.Done)
                if (m.text("birth").isNotEmpty()) { Line(); SetRow(null, tr("Дата рождения"), note = tr("Исправить её может только администрация HealKap"), value = runCatching { LocalDate.parse(m.text("birth")).let { "%02d.%02d.%d".format(it.dayOfMonth, it.monthValue, it.year) } }.getOrDefault(""), last = true) }
            }
            val real = listOf("Мужской", "Женский")
            Title(tr("Пол")); Tabs(real.map { tr(it) }, real.indexOf(sex)) { sex = real[it] }; Gap(18.dp)
            Btn(tr("Отправить на проверку"), Modifier.fillMaxWidth(), busy = busy) {
                val body = obj("login" to login.takeIf { it != m.text("login") }, "name" to name.trim().takeIf { it != m.text("name") }, "city" to city.trim().takeIf { it != m.text("city") && it.isNotEmpty() }, "sex" to sex.takeIf { it != m.text("sex") }, "email" to mail.takeIf { it.isNotEmpty() })
                val bad = when { body.isEmpty() -> "Вы ничего не изменили"; body.str("login") != null && !Regex("[a-z0-9][a-z0-9_]{2,15}").matches(login) -> "Логин: от 3 до 16 символов, латинские буквы, цифры и подчёркивание"; body.str("name") != null && name.trim().split(Regex("\\s+")).size < 2 -> "Укажите фамилию и имя"; mail.isNotEmpty() && !Regex("[^\\s@]+@[^\\s@]+\\.[^\\s@]+").matches(mail) -> "Проверьте адрес почты"; else -> null }
                if (bad != null) Hk.say(tr(bad)) else { busy = true; Hk.sure({ busy = false }) { Hk.api.post("/app/me/profile-change", body); mail = ""; req.reload(); Hk.say(tr("Изменения отправлены на проверку в HealKap")) } }
            }
        }
    } }
}
