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
import java.time.YearMonth
import java.time.format.DateTimeFormatter

/** Избранные врачи и медцентры живут на телефоне, как и на сайте. */
object Favs {
    var ids by mutableStateOf<Set<String>>(emptySet()); private set
    fun start() { ids = Hk.pref("favs")?.split(',')?.filter { it.isNotEmpty() }?.toSet().orEmpty() }
    fun flip(id: String) { ids = if (id in ids) ids - id else ids + id; Hk.pref("favs", ids.joinToString(",")); Hk.say(tr(if (id in ids) "Добавлено в избранное" else "Убрано из избранного")) }
}

fun JsonElement.title() = docName(text("kind"), text("name"))
private fun JsonElement.strings(k: String) = list(k).map { (it as JsonPrimitive).content }
private fun JsonElement.specs() = (listOf(text("specialty")) + strings("specialtiesExtra")).filter { it.isNotEmpty() }
@Composable fun rate(d: JsonElement): String { val n = d.int("reviews") ?: 0; return if (n == 0) tr("Отзывов пока нет") else "★ %.1f".format(d.num("rating") ?: 0.0).replace(',', '.') + " · " + plural(n, "{1} отзыв", "{1} отзыва", "{1} отзывов") }
@Composable fun about(d: JsonElement): String = if (d.str("kind") == "clinic") tr("Медцентр") + (if (d.text("city").isNotEmpty()) " · " + tr(d.text("city")) else "") else
    tr(d.text("specialty").ifEmpty { "Врач" }) + (d.int("experience")?.takeIf { it > 0 }?.let { ", " + plural(it, "стаж {1} год", "стаж {1} года", "стаж {1} лет") } ?: "") + (if (d.text("city").isNotEmpty()) " · " + tr(d.text("city")) else "")

@Composable fun PersonRow(d: JsonElement, right: (@Composable () -> Unit)? = null) =
    Row(Modifier.padding(horizontal = 14.dp).padding(bottom = 10.dp).fillMaxWidth().tap { Nav.go(Route.Person(d.text("id"))) }.glass(RoundedCornerShape(44.dp)).padding(9.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        Avatar(d.title(), d.str("avatar"), 68.dp, true, d.bool("online"))
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) { Txt(d.title(), 15.5.sp, weight = FontWeight.SemiBold, lines = 1, modifier = Modifier.weight(1f, false)); Badge(d.bool("verified"), d.text("plan"), d.bool("celebrity")) }
            d.str("nick")?.let { Txt("@$it", 12.5.sp, Blue, lines = 1) }; Txt(about(d), 13.sp, Muted, lines = 1); Txt(rate(d), 13.sp, Muted, lines = 1)
        }
        if (right != null) right() else Ic(R.drawable.ic_chev, 18.dp, Muted, modifier = Modifier.padding(end = 10.dp))
    }

@Composable fun SearchScreen() {
    val dir = load("dir") { directory() }; var q by remember { mutableStateOf("") }; var spec by remember { mutableStateOf("") }
    val all = dir.value.orEmpty(); val specs = remember(all) { all.filter { it.str("kind") == "doctor" }.flatMap { it.specs() }.distinct().sorted() }
    val words = q.trim().lowercase().removePrefix("@").split(' ').filter { it.isNotEmpty() }
    val found = all.filter { d -> (spec.isEmpty() || (if (spec == "*") d.str("kind") == "clinic" else spec in d.specs())) && words.all { w -> (listOf(d.text("name"), d.text("nick"), d.text("city"), I18n[d.text("city")]) + d.specs() + d.specs().map { I18n[it] }).any { it.lowercase().contains(w) } } }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 110.dp)) {
        item { Spacer(Modifier.statusBarsPadding().height(10.dp)); Clinics(all) }
        item { Row(Modifier.padding(horizontal = 14.dp).padding(bottom = 12.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) { SearchField(q, tr("Врач, клиника, город или @ник"), Modifier.weight(1f)) { q = it }; Bell() } }
        item { Chips(listOf("" to tr("Все"), "*" to tr("Клиники")) + specs.map { it to tr(it) }, spec) { spec = it } }
        item { if (found.isNotEmpty()) Txt(tr("Найдено: {1}", found.size), 13.sp, Muted, modifier = Modifier.padding(20.dp, 14.dp, 20.dp, 10.dp)) }
        if (found.isEmpty()) item { dir.Show { Empty(tr("Никого не нашли"), tr("Попробуйте другое слово или выберите «Все»")) } } else items(found, { it.text("id") }) { PersonRow(it) }
    }
}

@Composable fun SearchField(q: String, hint: String, modifier: Modifier = Modifier, onChange: (String) -> Unit) = Box(modifier.glass(Pill)) {
    Field("", q, onChange, hint, action = ImeAction.Search, trailing = { if (q.isEmpty()) Ic(R.drawable.ic_search, 19.dp, Muted) else Box(Modifier.size(24.dp).tap(label = tr("Очистить")) { onChange("") }, Alignment.Center) { Ic(R.drawable.ic_close, 17.dp, Muted) } })
}

@Composable fun FavsScreen() {
    val dir = load("dir") { directory() }
    Column(Modifier.fillMaxSize()) { Top(tr("Избранные врачи")); Gap(6.dp)
        dir.Show { all -> val l = all.filter { it.str("id") in Favs.ids }
            if (l.isEmpty()) Empty(tr("Пока никого нет"), tr("Нажмите на сердечко в профиле врача, чтобы сохранить его здесь"), action = tr("Найти врача")) { Nav.tab(1) }
            else LazyColumn { items(l, { it.text("id") }) { d -> PersonRow(d) { Box(Modifier.size(48.dp).tap(label = tr("Убрать из избранного")) { Favs.flip(d.text("id")) }, Alignment.Center) { Ic(R.drawable.ic_heartf, 22.dp, Red) } } } }
        }
    }
}

/* ---------- страница врача или медцентра ---------- */

@Composable fun PersonScreen(id: String) {
    val dir = load("dir") { directory() }; val d = dir.value?.find { it.str("id") == id }
    if (d == null) { Column { Top(""); dir.Show { Empty(tr("Профиль сейчас недоступен"), tr("Возможно, страница скрыта или удалена")) } }; return }
    val clinic = d.str("kind") == "clinic"; val all = dir.value.orEmpty(); var tab by remember { mutableStateOf("about") }; var book by remember { mutableStateOf(false) }
    val page = load("page$id") { Hk.api.get("/app/profiles/$id/page") }; val reviews = load("rev$id") { Hk.api.get("/public/profiles/$id/reviews").items() }
    val posts = load("feed") { Hk.api.get("/app/hk/feed?limit=20").items() }; val work = all.filter { it.str("kind") == "clinic" && id in it.strings("staff") }
    val demo = d.bool("demo"); val canBook = if (demo) false else if (clinic) d.strings("staff").isNotEmpty() || !d.bool("cabinet") else work.isNotEmpty()
    fun write(call: Boolean? = null) = Hk.act { val c = Hk.chats.start(id); if (call == null) Nav.go(Route.Room(c)) else { Hk.chats.open(c); Calls.start(c, id, d.title(), d.str("avatar"), call) } }
    val mic = permission(android.Manifest.permission.RECORD_AUDIO) { ok -> if (ok) write(false) else Hk.say(tr("Нет доступа к микрофону")) }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 40.dp)) {
        item { Row(Modifier.fillMaxWidth().statusBarsPadding().padding(12.dp, 8.dp), Arrangement.spacedBy(8.dp)) {
            IconBtn(R.drawable.ic_back, tr("Назад")) { Nav.back() }; Spacer(Modifier.weight(1f))
            IconBtn(if (id in Favs.ids) R.drawable.ic_heartf else R.drawable.ic_heart, tr("В избранное"), color = if (id in Favs.ids) Red else White) { Favs.flip(id) }
            d.str("nick")?.let { n -> IconBtn(R.drawable.ic_share, tr("Поделиться")) { share("https://healk.site/$n") } }
        } }
        item { Column(Modifier.fillMaxWidth().padding(horizontal = 14.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Box(Modifier.tap(d.str("avatar") != null) { Nav.go(Route.Photo(Hk.url(d.str("avatar")))) }) { Avatar(d.title(), d.str("avatar"), 150.dp, true, d.bool("online")) }; Gap(14.dp)
            Row(Modifier.padding(horizontal = 10.dp), verticalAlignment = Alignment.CenterVertically) { Txt(d.title(), 23.sp, weight = FontWeight.Bold, align = TextAlign.Center, modifier = Modifier.weight(1f, false)); Badge(d.bool("verified"), d.text("plan"), d.bool("celebrity"), 21.dp) }
            d.str("nick")?.let { Txt("@$it", 14.5.sp, Blue) }
            Txt(if (clinic) tr("Медцентр") + d.text("city").let { if (it.isEmpty()) "" else ", " + tr("г. {1}", tr(it)) } else (d.specs().ifEmpty { listOf("Врач") }).map { tr(it) }.joinToString(", "), 14.5.sp, Muted, align = TextAlign.Center)
            if (!clinic) Txt(listOfNotNull(d.int("experience")?.takeIf { it > 0 }?.let { plural(it, "стаж {1} год", "стаж {1} года", "стаж {1} лет") }, d.text("city").ifEmpty { null }?.let { tr(it) }).joinToString(" · "), 14.sp, Muted)
            Txt(if ((d.int("reviews") ?: 0) == 0) tr("Рейтинга пока нет") else rate(d), 14.sp, Muted); Gap(if (demo) 4.dp else 16.dp)
            if (!demo) Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                if (canBook) Btn(tr("Запись на приём"), Modifier.weight(1f)) { book = true } else Btn(tr("Написать"), Modifier.weight(1f), icon = R.drawable.ic_chat) { write() }
                IconBtn(R.drawable.ic_phonef, tr("Позвонить"), 50.dp) { mic() }; if (canBook) IconBtn(R.drawable.ic_chat, tr("Написать"), 50.dp) { write() }
            }
            Gap(12.dp); Txt(tr(if (demo) "Демо аккаунт. Запись, переписка и звонки отключены" else if (!d.bool("verified")) "Документы ещё не проверены HealKap" else if (clinic) "Лицензия проверена!" else "Документы проверены!"), 14.sp, if (d.bool("verified")) Green else Muted, FontWeight.Medium)
            Gap(14.dp)
            Chips(listOfNotNull("about" to tr(if (clinic) "О нас" else "О враче"), if (d.bool("hasServices")) "services" to tr("Услуги") else null, if (d.bool("hasGallery")) "gallery" to tr("Галерея") else null, if (d.bool("hasPosts")) "posts" to tr("Посты") else null, "reviews" to tr("Отзывы")), tab) { tab = it }
        } }
        item { Column(Modifier.padding(horizontal = 14.dp)) { when (tab) {
            "about" -> About(d, all, work)
            "services" -> page.Show { p -> Column { p.list("services").forEach { s -> Title(tr(s.text("title"))); Block { val l = s.list("items"); l.forEachIndexed { i, x ->
                Row(Modifier.fillMaxWidth().padding(18.dp, 12.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) { Txt(x.text("name"), 15.sp, weight = FontWeight.Medium); if (x.text("note").isNotEmpty()) Txt(x.text("note"), 13.sp, Muted) }
                    x.num("price")?.let { v -> Txt(if (v == 0.0) tr("Бесплатно") else if (x.bool("from")) tr("Цена от {1}", money(v, x.text("cur"))) else money(v, x.text("cur")), 14.5.sp, Blue, FontWeight.SemiBold) }
                }; if (i < l.lastIndex) Line() } } } } }
            "gallery" -> page.Show { p -> Column(Modifier.padding(top = 16.dp), Arrangement.spacedBy(8.dp)) { p.strings("gallery").chunked(3).forEach { r -> Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { r.forEach { u -> AsyncImage(Hk.url(u), tr("Фото"), Modifier.weight(1f).aspectRatio(1f).tap { Nav.go(Route.Photo(Hk.url(u))) }.clip(RoundedCornerShape(18.dp)), contentScale = ContentScale.Crop) }; repeat(3 - r.size) { Spacer(Modifier.weight(1f)) } } } } }
            "posts" -> {}
            else -> reviews.Show { l -> if (l.isEmpty()) Empty(tr("Отзывов пока нет"), tr("Отзыв появится после приёма или заказа и проверки HealKap")) else Column(Modifier.padding(top = 16.dp), Arrangement.spacedBy(10.dp)) { l.forEach { r -> Block { Column(Modifier.padding(16.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) { Avatar(r.text("author"), r.str("photo"), 40.dp); Column(Modifier.weight(1f)) { Txt(r.text("author").ifEmpty { tr("Пациент") }, 14.5.sp, weight = FontWeight.SemiBold, lines = 1); Txt(instant(r.str("created_at"))?.let { dayName(it.day()) }.orEmpty(), 12.sp, Muted) }; Stars(r.int("rating") ?: 0) }
                Gap(9.dp); Txt(r.text("body"), 15.sp) } } } } }
        } } }
        if (tab == "posts") { val mine = posts.value.orEmpty().filter { it.at("author").str("id") == id }; item { Gap(16.dp); if (mine.isEmpty()) Empty(tr("Публикаций пока нет")) }
            items(mine, { it.text("id") }) { p -> var x by remember { mutableStateOf(p) }; PostCard(x, all, onChange = { x = it }) { Nav.go(Route.Post(p.text("id"))) } } }
    }
    if (book) BookSheet(d, all) { book = false }
}

@Composable private fun About(d: JsonElement, all: List<JsonElement>, work: List<JsonElement>) {
    val clinic = d.str("kind") == "clinic"
    if (d.text("bio").isNotEmpty()) { Title(tr(if (clinic) "О нас" else "О себе")); Block { Txt(d.text("bio"), 15.sp, modifier = Modifier.padding(18.dp, 14.dp)) } }
    val rows = listOfNotNull(d.str("phone")?.let { Triple(R.drawable.ic_phone, tr("Номер телефона"), it) }, d.str("hours")?.let { Triple(R.drawable.ic_clock, tr("График работы"), it) }, d.str("address")?.let { Triple(R.drawable.ic_pinf, tr("Адрес"), it) }).filter { it.third.isNotEmpty() }
    if (rows.isNotEmpty()) { Title(tr("Контакты")); Block { rows.forEachIndexed { i, (ic, t, v) -> SetRow(ic, t, note = v, last = i == rows.lastIndex, onClick = if (ic == R.drawable.ic_clock) null else ({ link(if (ic == R.drawable.ic_phone) "tel:" + v.filter { it.isDigit() || it == '+' } else "geo:0,0?q=" + android.net.Uri.encode(v)) })) } } }
    if (d.text("education").isNotEmpty()) { Title(tr("Образование")); Block { Txt(d.text("education"), 15.sp, modifier = Modifier.padding(18.dp, 14.dp)) } }
    if (work.isNotEmpty()) { Title(tr("Место работы")); work.forEach { Wide { PersonRow(it) } } }
    val staff = all.filter { it.str("id") in d.strings("staff") }
    if (clinic && staff.isNotEmpty()) { var q by remember { mutableStateOf("") }
        Title(tr("Врачи медцентра")); if (staff.size > 5) { SearchField(q, tr("Поиск")) { q = it }; Gap(10.dp) }
        staff.filter { s -> q.isBlank() || (s.specs().map { I18n[it] } + s.text("name")).any { it.contains(q.trim(), true) } }.forEach { Wide { PersonRow(it) } } }
}

/** Строка врача сама держит отступ от края экрана, поэтому внутри страницы он не нужен дважды. */
@Composable private fun Wide(content: @Composable () -> Unit) = Box(Modifier.wide(14.dp)) { content() }

/* ---------- запись на приём ---------- */

private class Pick(val doctor: String, val clinic: String?, val name: String, val sub: String, val avatar: String?, val service: String)

/** Окно записи и переноса. Свободное время, причины отказа и подтверждение решает сервер. [move]: номер записи, которую переносят. */
@Composable fun BookSheet(d: JsonElement, all: List<JsonElement>, move: String? = null, onClose: () -> Unit) {
    val org = d.str("kind") == "clinic"
    fun service(x: JsonElement) = x.text("specialty").let { if (it.isEmpty()) "Консультация" else "Консультация: " + it.replaceFirstChar { c -> c.lowercase() } }
    val picks = remember { if (move != null) listOf(Pick(d.text("id"), null, "", "", null, "")) else if (!org) all.filter { d.str("id") in it.strings("staff") }.map { Pick(d.text("id"), it.text("id"), it.text("name"), it.text("city"), it.str("avatar"), service(d)) }
        else all.filter { it.str("id") in d.strings("staff") }.map { Pick(it.text("id"), d.text("id"), it.title(), it.text("specialty"), it.str("avatar"), "Консультация") } + if (d.bool("cabinet")) emptyList() else listOf(Pick(d.text("id"), null, tr("Любой врач"), "", d.str("avatar"), "Консультация")) }
    var to by remember { mutableStateOf(if (!org || picks.size == 1) picks.firstOrNull() else null) }; var data by remember { mutableStateOf<JsonElement?>(null) }; var err by remember { mutableStateOf<String?>(null) }; var n by remember { mutableIntStateOf(0) }
    var day by remember { mutableIntStateOf(0) }; var at by remember { mutableStateOf<String?>(null) }; var consent by remember { mutableStateOf(false) }; var busy by remember { mutableStateOf(false) }
    LaunchedEffect(to, n) { val p = to ?: return@LaunchedEffect; data = null; err = null; at = null; consent = false
        try { val r = Hk.api.get("/app/doctors/${p.doctor}/slots?days=181" + (p.clinic?.let { "&clinic=$it" } ?: "")); val l = r.list("days").filter { it.list("slots").isNotEmpty() }; day = maxOf(0, l.indexOfFirst { x -> x.list("slots").any { it.bool("free") } }); data = r }
        catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (e: Exception) { err = errText(e) } }
    val days = data?.list("days").orEmpty().filter { it.list("slots").isNotEmpty() }; val slot = days.getOrNull(day)?.list("slots")?.find { it.str("at") == at }; val booked = move == null && data.bool("booked")
    Sheet(onClose) {
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            Avatar(d.title(), d.str("avatar"), 54.dp, true)
            Column(Modifier.weight(1f)) { Row(verticalAlignment = Alignment.CenterVertically) { Txt(d.title(), 17.sp, weight = FontWeight.Bold, lines = 1, modifier = Modifier.weight(1f, false)); Badge(d.bool("verified"), d.text("plan"), d.bool("celebrity")) }
                Txt(listOfNotNull(if (org || move != null || d.text("specialty").isEmpty()) tr("Консультация") else tr("Консультация") + ": " + tr(d.text("specialty")).replaceFirstChar { it.lowercase() }, data?.int("slot")?.let { tr("{1} мин", it) }, slot.str("place")).joinToString(" · "), 13.sp, Muted) }
            IconBtn(R.drawable.ic_close, tr("Закрыть")) { onClose() }
        }
        Column(Modifier.weight(1f, false).scroll()) {
            if (picks.isEmpty()) Empty(tr("К этому врачу сейчас нельзя записаться: он не подключён к медцентру"))
            else {
                if (move == null && (org || picks.size > 1)) { Title(tr(if (org) "Врач" else "Медцентр")); LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) { items(picks) { p -> Row(Modifier.tap(!busy) { to = p }.pick(to === p, RoundedCornerShape(28.dp)).padding(6.dp, 6.dp, 16.dp, 6.dp), Arrangement.spacedBy(9.dp), Alignment.CenterVertically) { Avatar(p.name, p.avatar, 40.dp, true); Column { Txt(p.name, 14.sp, weight = FontWeight.SemiBold, lines = 1); if (p.sub.isNotEmpty()) Txt(tr(p.sub), 12.sp, Muted, lines = 1) } } } } }
                val why = data?.at("why"); val reason = why?.let { when (it.str("code")) { "late" -> tr("Записаться можно не позже чем за {1} ч до приёма", it.text("hours")); "later" -> tr("Запись на эти дни ещё не открыта"); else -> tr("На ближайшие дни все места заняты") } }
                if (to == null) Empty(tr("Выберите врача")) else if (err != null) Empty(tr("Не удалось загрузить"), err!!, action = tr("Повторить")) { n++ } else if (data == null) Box(Modifier.fillMaxWidth().padding(40.dp), Alignment.Center) { Spin() }
                else if (booked) Empty(tr("У вас уже есть запись к этому врачу. Сначала отмените её")) else if (data.str("booking") == "false") Empty(tr("Запись онлайн сейчас недоступна")) else if (days.isEmpty()) Empty(tr("Свободного времени для записи пока нет"), reason.orEmpty())
                else {
                    Title(tr("День")); var mon = YearMonth.now()
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) { days.forEachIndexed { i, x -> val dt = LocalDate.parse(x.text("day")); val ym = YearMonth.from(dt); if (ym != mon) { mon = ym; item { Txt(DateTimeFormatter.ofPattern("LLLL", I18n.locale).format(dt), 13.sp, Muted, FontWeight.Medium, Modifier.padding(horizontal = 6.dp)) } }
                        item { Column(Modifier.size(56.dp, 66.dp).tap { day = i; at = null }.pick(i == day, RoundedCornerShape(22.dp)), Arrangement.Center, Alignment.CenterHorizontally) { Txt(weekday(dt), 12.sp, Muted); Txt("${dt.dayOfMonth}", 18.sp, weight = FontWeight.Bold) } } } }
                    Title(tr("Время")); if (day == 0 && reason != null) Txt(reason, 13.sp, Muted, modifier = Modifier.padding(4.dp, 0.dp, 4.dp, 10.dp))
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { days[day].list("slots").chunked(4).forEach { r -> Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { r.forEach { s -> val free = s.bool("free"); Box(Modifier.weight(1f).height(46.dp).alpha(if (free) 1f else .35f).tap(free) { at = s.str("at") }.pick(at == s.str("at"), Pill), Alignment.Center) { Txt(s.text("t"), 15.sp, weight = FontWeight.SemiBold) } }; repeat(4 - r.size) { Spacer(Modifier.weight(1f)) } } } }
                    val sh = data?.at("share")
                    if (move == null && sh != null) { Gap(16.dp); Block { SwitchRow(null, tr("Разрешаю медцентру «{1}» видеть мои дату рождения, пол и город из аккаунта HealKap", sh.text("name")), tr("Нужно для учёта пациентов. Записаться можно и без этого. Отозвать можно в настройках."), consent, last = true) { consent = it } }; Link(tr("Политика конфиденциальности"), size = 13.sp) { onClose(); Nav.go(Route.Legal("privacy")) } }
                }
            }
        }
        Gap(14.dp); val dt = days.getOrNull(day)?.let { LocalDate.parse(it.text("day")) }
        Btn(if (to == null) tr("Выберите врача") else if (slot == null || dt == null) tr("Выберите время") else tr(if (move != null) "Перенести на {1}, {2}" else "Записаться на {1}, {2}", dayName(dt).replaceFirstChar { it.lowercase() }, slot.text("t")), Modifier.fillMaxWidth(), busy = busy, enabled = slot != null && !booked) {
            busy = true; val p = to!!; val label = dayName(dt!!).replaceFirstChar { it.lowercase() } + ", " + slot.text("t")
            Hk.scope.launch0({ busy = false }) {
                try {
                    val r = if (move != null) Hk.api.post("/app/appointments/$move/move", obj("at" to at)) else Hk.api.post("/app/appointments", obj("doctorId" to p.doctor, "clinicId" to p.clinic, "at" to at, "service" to p.service, "share" to if (consent) obj("clinicId" to data.at("share").text("id"), "version" to Legal.version, "lang" to I18n.lang) else null))
                    Hk.say(if (r.bool("wait")) tr("Заявка отправлена: {1}. Медцентр её подтвердит", label) else tr(if (move != null) "Запись перенесена: {1}" else "Вы записаны: {1}", label)); onClose(); Cache.drop("appts"); if (move == null) Nav.go(Route.Appts)
                } catch (e: HkError) { n++; throw e }
            }
        }
    }
}
