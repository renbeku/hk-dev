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
    val me = Hk.me; val pro = Hk.pro; val res = results().value; val appts = load("appts") { Hk.api.get("/app/appointments").items() }; val fresh = load("me") { Hk.api.get("/app/me") }; val orders = load("orders") { Hk.api.get("/app/orders").list("orders") }; val dir = load("dir") { directory() }; val coins = load("coins") { Hk.api.get("/app/coins") }
    var out by remember { mutableStateOf(false) }; var del by remember { mutableStateOf(false) }; var photo by remember { mutableStateOf(false) }; val pick = avatarPicker { fresh.reload() }
    Column(Modifier.fillMaxSize().scroll()) {
        val m = fresh.value ?: me; val card = dir.value?.find { it.str("id") == me.str("id") }
        Top(tr("Настройки"), false) { if (pro) IconBtn(R.drawable.ic_share, tr("Поделиться")) { sharePage(me) } }
        Column(Modifier.fillMaxWidth().padding(23.dp, 24.dp, 23.dp, 4.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Box(Modifier.tap(label = tr("Фото профиля")) { photo = true }) { Avatar(m.text("name"), m.str("photo"), 167.dp, pro, online = true) }; Gap(11.dp)
            Row(verticalAlignment = Alignment.CenterVertically) { Txt(m.text("name"), 21.sp, weight = FontWeight.Bold, align = TextAlign.Center, modifier = Modifier.weight(1f, false)); card?.let { Badge(it.ticked(), it.text("plan"), it.bool("celebrity"), 27.dp) } }
            if (m.text("login").isNotEmpty()) Txt("@" + m.text("login"), 14.sp, Blue, FontWeight.Medium, Modifier.padding(top = 4.dp, bottom = 9.dp))
            if (card != null) { Txt(card.specs().ifEmpty { listOf("Врач") }.joinToString(", ") { tr(it) } + (card.int("experience")?.takeIf { it > 0 }?.let { ", " + plural(it, "стаж {1} год", "стаж {1} года", "стаж {1} лет") } ?: ""), 16.sp, Color(0xFFF0F0F0), FontWeight.Medium, align = TextAlign.Center); Gap(7.dp); RateLine(card, 14f, "Рейтинга пока нет") }
            else if (m.text("city").isNotEmpty()) Txt(tr(m.text("city")), 16.sp, Color(0xFFF0F0F0), FontWeight.Medium)
        }
        Column(Modifier.padding(horizontal = 23.dp)) {
            if (pro) WorkRows()
            val n = orders.value?.size ?: 0; val sum = if (orders.value == null) "" else if (n == 0) tr("Пока нет") else plural(n, "{1} заказ", "{1} заказа", "{1} заказов")
            Title(tr("Моё")); Block {
                if (!pro) { val next = appts.value.orEmpty().count { it.str("status") == "booked" && !it.bool("past") }; val docs = load("docs") { Hk.api.get("/app/me/documents").list("items") }
                    SetRow(R.drawable.ic_calendar, tr("Мои записи"), value = if (appts.value == null) "" else if (next > 0) plural(next, "{1} предстоящая", "{1} предстоящие", "{1} предстоящих") else tr("Нет предстоящих")) { Nav.go(Route.Appts) }
                    SetRow(R.drawable.ic_folder, tr("Мои документы"), value = docs.value?.size?.let { it + (res?.items?.size ?: 0) }?.toString().orEmpty()) { Nav.go(Route.Docs) }
                    SetRow(R.drawable.ic_heart, tr("Избранные врачи"), value = "${Favs.ids.size}") { Nav.go(Route.Favs) } }
                SetRow(R.drawable.ic_bag, tr("Мои заказы"), value = sum) { Nav.go(Route.Orders) }
                SetRow(R.drawable.ic_coin, "HealPay", value = coins.value.str("balance").orEmpty(), last = true) { Nav.go(Route.HealPay) }
            }
            Title(tr("Аккаунт")); Block {
                SetRow(R.drawable.ic_idcard, tr("Изменить данные")) { Nav.go(Route.Edit) }
                if (pro) SetRow(R.drawable.ic_badge, tr("Подписка"), value = PLAN[card?.text("plan")].orEmpty()) { Nav.go(Route.Subscription) }
                SetRow(R.drawable.ic_lock, tr("Пароль и безопасность")) { Nav.go(Route.Security) }; SetRow(R.drawable.ic_shield, tr("Шифрование переписки")) { Nav.go(Route.Encryption) }
                SetRow(R.drawable.ic_user, tr("Конфиденциальность")) { Nav.go(Route.Privacy) }; SetRow(R.drawable.ic_devices, tr("Связанные устройства"), last = true) { Nav.go(Route.Devices) }
            }
            Title(tr("Приложение")); Block {
                SetRow(R.drawable.ic_bell, tr("Уведомления")) { Nav.go(Route.PushPrefs) }; SetRow(R.drawable.ic_globe, tr("Язык"), value = I18n.LANGS.first { it.first == I18n.lang }.second) { Nav.go(Route.Language) }
                SwitchRow(R.drawable.ic_haptic, tr("Виброотклик"), on = Hk.haptics, last = true) { Hk.haptics = it; Hk.pref("haptics", if (it) null else "off") }
            }
            Title(tr("Документы")); Block { SetRow(R.drawable.ic_docs, tr("Условия использования")) { Nav.go(Route.Legal("terms")) }; SetRow(R.drawable.ic_shield, tr("Политика конфиденциальности"), last = true) { Nav.go(Route.Legal("privacy")) } }
            AboutBlock()
            Gap(18.dp); Danger(tr("Выйти из аккаунта")) { out = true }; Gap(12.dp); Danger(tr("Удалить аккаунт")) { del = true }
            Gap(134.dp)
        }
    }
    if (out) Ask(tr("Выйти из аккаунта?"), tr("Вы сможете войти снова в любое время."), tr("Выйти"), onNo = { out = false }) { Hk.act { Hk.signOut() } }
    if (del) Ask(tr("Удалить аккаунт?"), tr("Заявку рассмотрит администрация HealKap и исполнит её в течение 30 дней. После удаления аккаунт ещё 30 дней можно восстановить по обращению, затем данные стираются."), tr("Отправить заявку"), true, onNo = { del = false }) { Hk.sure { Hk.api.post("/app/me/deletion-request"); Hk.say(tr("Заявка на удаление принята")) } }
    if (photo) PhotoSheet(fresh.value.str("photo") ?: me.str("photo"), pick) { photo = false }
}

@Composable private fun Danger(t: String, onClick: () -> Unit) = Block { Box(Modifier.fillMaxWidth().heightIn(min = 56.dp).tap(onClick = onClick), Alignment.Center) { Txt(t, 16.sp, Red, FontWeight.Medium) } }

/** Работа врача: страница, график, дипломы, посты и прежние заказы покупателей, если они есть. */
@Composable private fun WorkRows() {
    val cal = load("cal") { calendar() }; val posts = load("myposts") { myPosts() }; val sales = load("sales") { mySales() }
    val writes = posts.value.bool("can") || posts.value.list("items").isNotEmpty(); val sold = !sales.value.isNullOrEmpty()
    Title(tr("Работа")); Block {
        SetRow(R.drawable.ic_user, tr("Моя страница")) { Nav.go(Route.MyPage) }
        SetRow(R.drawable.ic_clock, tr("Мой график"), value = bookedAhead(cal.value).takeIf { it > 0 }?.let { plural(it, "{1} запись", "{1} записи", "{1} записей") }.orEmpty()) { Nav.go(Route.Schedule) }
        SetRow(R.drawable.ic_docs, tr("Дипломы и сертификаты"), last = !writes && !sold) { Nav.go(Route.Diplomas) }
        if (writes) SetRow(R.drawable.ic_comment, tr("Мои посты"), value = posts.value.list("items").size.takeIf { it > 0 }?.toString().orEmpty(), last = !sold) { Nav.go(Route.MyPosts) }
        if (sold) SetRow(R.drawable.ic_truck, tr("Заказы покупателей"), value = sales.value.orEmpty().count { it.str("status") == "new" }.takeIf { it > 0 }?.let { plural(it, "{1} новый", "{1} новых", "{1} новых") }.orEmpty(), last = true) { Nav.go(Route.Sales) }
    }
}

/** Выбор фото живёт на самом экране: шторка закрывается сразу, иначе она заслонила бы кадрирование. */
@Composable private fun PhotoSheet(now: String?, pick: () -> Unit, onClose: () -> Unit) {
    Sheet(onClose) { Block { if (now != null) SetRow(R.drawable.ic_eye, tr("Посмотреть фото"), right = {}) { onClose(); Nav.go(Route.Photo(Hk.url(now))) }; SetRow(R.drawable.ic_image, tr("Выбрать новое фото"), note = tr("Новое фото появится после проверки HealKap"), last = true, right = {}) { onClose(); pick() } } }
}
/** Фото профиля: выбор, кадр в круге, отправка на проверку. */
@Composable fun avatarPicker(after: () -> Unit = {}): () -> Unit = photoPicker { p -> Hk.act { val b = Crop.ask(p.bytes, true, 800) ?: return@act; Hk.say(tr("Отправляем фото…")); Hk.api.upload("/app/me/avatar", b); Cache.drop("change"); Hk.refresh(); after(); Hk.say(tr("Фото отправлено на проверку в HealKap")) } }

/* ---------- уведомления ---------- */

@Composable fun NotesScreen() {
    val box = load("notes") { Hk.api.get("/app/notifications?lang=" + I18n.lang).list("items") }; val due = load("due") { Hk.api.get("/app/reviews/due").list("items") }; var wipe by remember { mutableStateOf(false) }
    val chats by Hk.chats.list.collectAsState(); val asks = chats.orEmpty().filter { it.request }
    LaunchedEffect(box.value) { if (box.value?.any { !it.bool("read") } == true) { runCatching { Hk.api.post("/app/notifications/read") }; Hk.unreadNotes = 0 } }
    Column(Modifier.fillMaxSize()) {
        Top(tr("Уведомления")) { if (!box.value.isNullOrEmpty()) IconBtn(R.drawable.ic_trash, tr("Очистить")) { wipe = true } }
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp, 4.dp, 14.dp, 130.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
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
private fun noteIcon(k: String) = if (k.startsWith("result")) R.drawable.ic_file else if (k.startsWith("appt") || k.startsWith("schedule")) R.drawable.ic_calendar else if (k.startsWith("order") || k.startsWith("product")) R.drawable.ic_bag else if (k.contains("comment")) R.drawable.ic_comment else if (k.contains("approved") || k == "verified") R.drawable.ic_check1 else R.drawable.ic_bell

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
    val box = load("appts") { Hk.api.get("/app/appointments").items() }; val res = results().value; val dir = load("dir") { directory() }; var past by remember { mutableStateOf(false) }; var cancel by remember { mutableStateOf<JsonElement?>(null) }; var move by remember { mutableStateOf<JsonElement?>(null) }; var again by remember { mutableStateOf<Pair<JsonElement, List<String>>?>(null) }
    Column(Modifier.fillMaxSize()) {
        Top(tr("Мои записи")) { IconBtn(R.drawable.ic_plus, tr("Новая запись")) { Nav.tab(1) } }; Tabs(listOf(tr("Предстоящие"), tr("Прошедшие")), if (past) 1 else 0, Modifier.padding(23.dp, 14.dp, 23.dp, 14.dp)) { past = it == 1 }
        box.Show { all -> val l = all.filter { (it.str("status") != "booked" || it.bool("past")) == past }.let { x -> if (past) x.sortedByDescending { it.text("at") } else x.sortedBy { it.text("at") } }
            if (l.isEmpty()) Box(Modifier.padding(horizontal = 23.dp)) { Nothing(tr(if (past) "Прошедших записей пока нет" else "Предстоящих записей нет"), tr("Выберите врача и удобное время"), tr("Найти врача")) { Nav.tab(1) } }
            else LazyColumn(contentPadding = PaddingValues(23.dp, 0.dp, 23.dp, 130.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) { items(l, { it.text("id") }) { a ->
                val doc = a.at("doctor"); val d = dir.value?.find { it.str("id") == doc.str("id") }; val off = a.str("status") == "cancelled"
                Block { Column(Modifier.padding(16.dp)) {
                    Row(Modifier.tap(d != null) { Nav.go(Route.Person(doc.text("id"))) }, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) { Avatar(doc.text("name"), d?.str("avatar"), 50.dp, true); Column(Modifier.weight(1f)) { Row(verticalAlignment = Alignment.CenterVertically) { Txt(d?.title() ?: docName(doc.text("role"), doc.text("name")), 15.5.sp, weight = FontWeight.SemiBold, lines = 1, modifier = Modifier.weight(1f, false)); d?.let { Badge(it.ticked(), it.text("plan"), it.bool("celebrity"), 15.dp) } }; d?.let { Txt(about(it), 12.5.sp, Muted, lines = 1) } } }
                    Gap(12.dp); val st = if (off) "Отменена" to Red else if (a.bool("lab") && (res?.ready(a.text("id")) ?: 0) > 0) "Результат готов" to Green else if (past) "Приём состоялся" to Muted else if (a.bool("wait")) "Ожидает подтверждения" to Muted else "Подтверждена" to Green; Txt(tr(st.first), 13.5.sp, st.second, FontWeight.SemiBold)
                    val day = runCatching { LocalDate.parse(a.text("day")) }.getOrNull(); Info(R.drawable.ic_calendar, (day?.let { dayName(it) + ", " + weekday(it) + ", " } ?: "") + a.text("t") + (a.int("minutes")?.let { " · " + tr("{1} мин", it) } ?: ""), true)
                    listOf(a.at("clinic").str("name") ?: a.text("clinic").takeIf { !it.startsWith("{") }, a.str("address")).filter { !it.isNullOrEmpty() }.joinToString(", ").let { if (it.isNotEmpty()) Info(R.drawable.ic_pinf, it) }
                    if (a.bool("lab")) a.list("tests").forEach { t -> Info(R.drawable.ic_docs, t.text("name")); if (!past) Column(Modifier.padding(start = 26.dp)) { TestHints(t) } }
                    else Info(R.drawable.ic_docs, a.text("service").let { s -> if (s.startsWith("Консультация: ")) tr("Консультация") + ": " + tr(s.substringAfter(": ").replaceFirstChar { it.uppercase() }).replaceFirstChar { it.lowercase() } else tr(s) })
                    ResultButton(a, res)
                    Gap(12.dp); val rv = a.at("review")
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        if (!past) { if (a.bool("movable") && a.str("clinic") == null && a.at("clinic") == null && d != null) Btn(tr("Перенести"), Modifier.weight(1f), Kind.GLASS, height = 42.dp) { Access.gate(true) { move = a } }; Btn(tr("Отменить"), Modifier.weight(1f), Kind.RED, height = 42.dp) { cancel = a } }
                        else { if (d != null) Btn(tr("Записаться снова"), Modifier.weight(1f), Kind.GLASS, height = 42.dp) { Access.gate(true) { again = d to a.list("tests").map { it.text("name") } } }; if (!off && rv == null && a.bool("finished")) Btn(tr("Оставить отзыв"), Modifier.weight(1f), height = 42.dp) { Nav.go(Route.Review("appointment", a.text("id"), d?.title() ?: doc.text("name"))) } }
                        IconBtn(R.drawable.ic_chat, tr(if (a.bool("lab")) "Написать" else "Написать врачу")) { Access.gate { Hk.act { Nav.go(Route.Room(Hk.chats.start(doc.text("id")))) } } }
                    }
                    if (rv != null) Row(Modifier.padding(top = 10.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) { Txt(tr(if (rv.str("status") == "pending") "На проверке" else "Ваша оценка"), 13.sp, Muted); Stars(rv.int("rating") ?: 0, 14.dp) }
                } }
            } }
        }
    }
    cancel?.let { a -> Ask(tr("Отменить запись?"), tr("Время снова станет свободным для других пациентов."), tr("Отменить запись"), true, tr("Назад"), { cancel = null }) { Hk.act { Hk.api.post("/app/appointments/${a.text("id")}/cancel"); box.reload(); Hk.say(tr("Запись отменена")) } } }
    move?.let { a -> dir.value?.find { it.str("id") == a.at("doctor").str("id") }?.let { d -> BookSheet(d, dir.value, a.text("id")) { move = null; box.reload() } } }
    again?.let { (d, tests) -> if (d.lab()) LabSheet(d, tests) { again = null; box.reload() } else BookSheet(d, dir.value.orEmpty()) { again = null; box.reload() } }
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
    val res = results().value ?: ResData(); val some = res.items.isNotEmpty()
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
        Gap(4.dp); Chips(listOfNotNull("" to tr("Все"), ("res" to tr("Анализы")).takeIf { some }, "xray" to tr("Рентген"), "photo" to tr("Фото"), "file" to tr("Файлы")), f) { f = it }; Gap(8.dp)
        box.Show { all -> val l = all.filter { f.isEmpty() || it.str("kind") == f }; val lab = if (f.isEmpty() || f == "res") res.items else emptyList(); if (l.isEmpty() && lab.isEmpty()) Empty(tr("Документов пока нет"), tr("Нажмите плюс, чтобы добавить снимок, фото или файл")) else LazyColumn(contentPadding = PaddingValues(14.dp, 4.dp, 14.dp, 130.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) { items(lab, { "r" + it.text("id") }) { ResultRow(res, it) }; items(l, { it.text("id") }) { d -> val m = remember(d, st) { meta(d) }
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
    val me = load("me") { Hk.api.get("/app/me") }; val req = load("change") { obj("r" to Hk.api.get("/app/me/profile-change").at("request")) }; val sp = load("specs") { if (Hk.pro) Hk.api.get("/app/me/specialties") else obj() }; val pick = avatarPicker { req.reload() }
    Page(tr("Изменить данные")) { me.Show { m -> sp.Show { x ->
        val was = x.list("specialties").map { (it as JsonPrimitive).content }; val all = x.list("catalog").map { (it as JsonPrimitive).content }
        var login by remember { mutableStateOf(m.text("login")) }; var name by remember { mutableStateOf(m.text("name")) }; var city by remember { mutableStateOf(m.text("city")) }; var mail by remember { mutableStateOf("") }; var sex by remember { mutableStateOf(m.text("sex")) }; var busy by remember { mutableStateOf(false) }
        var main by remember { mutableStateOf(was.firstOrNull().orEmpty()) }; var extra by remember { mutableStateOf(was.drop(1)) }; var add by remember { mutableStateOf(false) }
        val r = req.value.at("r"); val wait = r.str("status") == "pending"
        // Форма показывает то, что уже отправлено на проверку, и отличия считает от него. Начатую правку пришедшая заявка не трогает.
        val pend = if (wait) r.at("data") ?: EMPTY else EMPTY; var base by remember { mutableStateOf<JsonElement>(EMPTY) }
        fun of(p: JsonElement, k: String) = p.str(k) ?: if (k == "email") "" else m.text(k)
        fun specsOf(p: JsonElement) = if (p.at("specialties") != null) p.list("specialties").map { (it as JsonPrimitive).content } else was
        LaunchedEffect(pend) {
            if (login == of(base, "login")) login = of(pend, "login"); if (name == of(base, "name")) name = of(pend, "name"); if (city == of(base, "city")) city = of(pend, "city"); if (sex == of(base, "sex")) sex = of(pend, "sex"); if (mail == of(base, "email")) mail = of(pend, "email")
            if (listOf(main) + extra == specsOf(base).ifEmpty { listOf("") }) { main = specsOf(pend).firstOrNull().orEmpty(); extra = specsOf(pend).drop(1) }
            base = pend
        }
        Column {
            val no = r.str("status") == "rejected"; val names = mapOf("login" to "Логин", "name" to "ФИО", "city" to "Город", "email" to "Почта", "sex" to "Пол", "specialties" to "Специальности")
            Column(Modifier.fillMaxWidth().padding(top = 18.dp, bottom = 10.dp), horizontalAlignment = Alignment.CenterHorizontally) { Avatar(m.text("name"), m.str("photo"), 104.dp); Link(tr("Изменить фото"), size = 14.sp) { pick() } }
            TopNote(tr(if (wait) "Изменения на проверке" else if (no) "Изменения отклонены" else "Изменения проверяет HealKap"), if (wait) tr("Пока HealKap проверяет, везде видны прежние данные") else if (no) r.str("note")?.let { tr("Причина:") + " " + it }.orEmpty() else tr("Новые данные и фото появятся после проверки."), if (no) Red else if (wait) Blue else White)
            if (wait) Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
                (r.at("data") as? kotlinx.serialization.json.JsonObject)?.forEach { (k, v) -> names[k]?.let { t -> Txt(tr(t) + ": " + if (v is JsonPrimitive) tr(v.content) else v.items().joinToString(", ") { tr((it as JsonPrimitive).content) }, 14.sp, align = TextAlign.Center, modifier = Modifier.padding(top = 5.dp)) } }
                if (r.bool("photo")) Txt(tr("Новое фото"), 14.sp, modifier = Modifier.padding(top = 5.dp)); Link(tr("Отозвать заявку"), color = Red) { Hk.act { Hk.api.post("/app/me/profile-change/cancel"); req.reload(); Hk.say(tr("Заявка отозвана")) } } }
            Gap(16.dp); Block {
                Field(tr("Логин"), login, { login = it.lowercase().filter { c -> c in 'a'..'z' || c in '0'..'9' || c == '_' }.take(16) }); Line()
                Field(tr("ФИО"), name, { name = it.filter { c -> c in 'A'..'Z' || c in 'a'..'z' || c in " '-" }.take(80) }, tr("Только латинские буквы")); Line()
                if (m.text("birth").isNotEmpty()) { ReadField(tr("Дата рождения"), runCatching { LocalDate.parse(m.text("birth")).let { "%02d.%02d.%d".format(it.dayOfMonth, it.monthValue, it.year) } }.getOrDefault("")) { Hk.say(tr("Исправить её может только администрация HealKap")) }; Line() }
                if (!Hk.pro) { PickField(tr("Пол"), sex, listOf("Мужской", "Женский").map { it to tr(it) }, tr("Не указан")) { sex = it }; Line() }
                Field(tr("Почта"), mail, { mail = it.trim().take(120) }, m.text("emailMask"), type = KeyboardType.Email, action = ImeAction.Done); Line()
                PickField(tr("Город"), city, (CITIES + city).filter { it.isNotEmpty() }.distinct().map { it to tr(it) }, tr("Выберите город")) { city = it }
                if (Hk.pro) { Line(); PickField(tr("Основная специальность"), main, all.map { it to tr(it) }, tr("Выберите специальность")) { main = it; extra = extra - it }; Line()
                    Column(Modifier.padding(20.dp, 11.dp)) { Txt(tr("Дополнительные специальности"), 13.sp, Muted, FontWeight.Medium)
                        if (extra.isEmpty()) Txt(tr("Нет, можно добавить до 4"), 15.sp, Dim, modifier = Modifier.padding(vertical = 6.dp)) else Flow(Modifier.padding(vertical = 8.dp)) { extra.forEach { s -> Row(Modifier.glass(Pill).padding(14.dp, 3.dp, 3.dp, 3.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) { Txt(tr(s), 14.sp); Cross(tr("Убрать") + ": " + tr(s)) { extra = extra - s } } } }
                        if (extra.size < 4) Plus(tr("Добавить специальность")) { add = true } } }
            }
            Gap(16.dp); Btn(tr("Отправить на проверку"), Modifier.fillMaxWidth(), busy = busy) {
                val list = listOf(main) + extra
                val body = obj("login" to login.takeIf { it != of(base, "login") }, "name" to name.trim().takeIf { it != of(base, "name") }, "city" to city.takeIf { it != of(base, "city") && it.isNotEmpty() }, "sex" to sex.takeIf { !Hk.pro && it != of(base, "sex") }, "email" to mail.takeIf { it != of(base, "email") }, "specialties" to list.takeIf { Hk.pro && main.isNotEmpty() && it != specsOf(base) })
                val bad = when { body.isEmpty() -> "Вы ничего не изменили"; body.str("login") != null && !Regex("[a-z0-9][a-z0-9_]{2,15}").matches(login) -> "Логин: от 3 до 16 символов, латинские буквы, цифры и подчёркивание"; body.str("name") != null && name.trim().split(Regex("\\s+")).size < 2 -> "Укажите фамилию и имя"; mail.isNotEmpty() && !Regex("[^\\s@]+@[^\\s@]+\\.[^\\s@]+").matches(mail) -> "Проверьте адрес почты"; else -> null }
                if (bad != null) Hk.say(tr(bad)) else { busy = true; Hk.sure({ busy = false }) { val done = Hk.api.post("/app/me/profile-change", body); req.reload(); Hk.say(tr(if (done.str("pending") == "false") "Изменения отменены" else "Изменения отправлены на проверку в HealKap")) } }
            }
        }
        if (add) Sheet({ add = false }) { Title(tr("Добавить специальность")); Column(Modifier.scroll()) { Block { val l = all - main - extra.toSet(); l.forEachIndexed { i, s -> SetRow(null, tr(s), last = i == l.lastIndex, right = {}) { extra = extra + s; add = false } } } } }
    } } }
}
