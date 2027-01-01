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
/** Вид учреждения: роль у всех одна, clinic. В аптеке и лаборатории нет врачей, записаться можно только на анализы (Lab.kt). */
fun orgName(org: String?) = when (org) { "pharmacy" -> "Аптека"; "lab" -> "Лаборатория"; else -> "Медцентр" }
fun JsonElement.lab() = str("org") == "lab"
fun JsonElement.center() = str("kind") == "clinic" && (str("org") ?: "clinic") == "clinic"
fun JsonElement.strings(k: String) = list(k).map { (it as JsonPrimitive).content }
fun JsonElement.specs() = (listOf(text("specialty")) + strings("specialtiesExtra")).filter { it.isNotEmpty() }
@Composable fun rate(d: JsonElement): String { val n = d.int("reviews") ?: 0; return if (n == 0) tr("Отзывов пока нет") else plural(n, "{1} отзыв", "{1} отзыва", "{1} отзывов") }
/** Звезда, оценка и число отзывов одной строкой. */
@Composable fun RateLine(d: JsonElement, size: Float = 12f, none: String = "Отзывов пока нет") = if ((d.int("reviews") ?: 0) == 0) Txt(tr(none), size.sp, Color(0xB3FFFFFF), lines = 1, italic = none != "Отзывов пока нет") else Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) { Ic(R.drawable.ic_star, size.dp); Txt("%.1f".format(java.util.Locale.US, d.num("rating") ?: 0.0), (size + 1).sp, weight = FontWeight.Bold); Txt("· " + rate(d), size.sp, Color(0xB3FFFFFF), lines = 1) }
@Composable fun about(d: JsonElement): String = if (d.str("kind") == "clinic") tr(orgName(d.str("org"))) + (if (d.text("city").isNotEmpty()) ", " + tr("г. {1}", tr(d.text("city"))) else "") else
    tr(d.text("specialty").ifEmpty { "Врач" }) + (d.int("experience")?.takeIf { it > 0 }?.let { ", " + plural(it, "стаж {1} год", "стаж {1} года", "стаж {1} лет") } ?: "") + (if (d.text("city").isNotEmpty()) " · " + tr(d.text("city")) else "")

@Composable fun PersonRow(d: JsonElement, small: Boolean = false, right: (@Composable () -> Unit)? = null) =
    Row(Modifier.padding(horizontal = 14.dp).padding(bottom = 9.dp).fillMaxWidth().heightIn(min = if (small) 82.dp else 100.dp).tap { Nav.go(Route.Person(d.text("id"))) }.glass(RoundedCornerShape(50.dp)).padding(10.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
        Avatar(d.title(), d.str("avatar"), if (small) 62.dp else 78.dp, true, d.bool("online"))
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) { Txt(d.title(), 15.sp, weight = FontWeight.Bold, lines = 1, modifier = Modifier.weight(1f, false)); Badge(d.ticked(), d.text("plan"), d.bool("celebrity")); if (d.str("id") == Hk.me.str("id")) { Spacer(Modifier.width(8.dp)); Mark(tr("Это вы"), Blue) } }
            if (!small) d.str("nick")?.takeIf { it.isNotEmpty() }?.let { Txt("@$it", 13.sp, Muted, lines = 1) }; Txt(about(d), 13.sp, Muted, lines = 1, modifier = Modifier.padding(vertical = 2.dp)); RateLine(d, 13f)
        }
        if (right != null) right() else Ic(R.drawable.ic_chev, 18.dp, White, modifier = Modifier.padding(end = 10.dp))
    }

@Composable fun SearchScreen() {
    val dir = load("dir") { directory() }; var q by remember { mutableStateOf("") }; var spec by remember { mutableStateOf("") }
    val all = dir.value.orEmpty(); val specs = remember(all) { all.filter { it.str("kind") == "doctor" }.flatMap { it.specs() }.distinct().sorted() }
    val words = q.trim().lowercase().removePrefix("@").split(' ').filter { it.isNotEmpty() }
    val found = all.filter { d -> (spec.isEmpty() || (if (spec == "*") d.center() else if (spec.startsWith("*")) d.str("org") == spec.drop(1) else spec in d.specs())) && words.all { w -> (listOf(d.text("name"), d.text("nick"), d.text("city"), d.text("cityWords")) + d.specs() + d.specs().map { I18n[it] } + if (d.str("kind") == "clinic") listOf(orgName(d.str("org")), I18n[orgName(d.str("org"))]) else emptyList()).any { it.lowercase().contains(w) } } }.sortedByDescending { it.str("id") == Hk.me.str("id") }
    // Пациент по нику: только точное совпадение, до ответа видны ник и фото.
    var hit by remember { mutableStateOf<JsonElement?>(null) }; val nick = q.trim().removePrefix("@").lowercase()
    LaunchedEffect(nick) { hit = null; if (Regex("[a-z0-9][a-z0-9_.]{2,29}").matches(nick)) { kotlinx.coroutines.delay(350); hit = try { Hk.api.get("/app/users/by-nick?nick=" + android.net.Uri.encode(nick)) } catch (_: site.healk.core.HkError) { null } } }
    val extra = hit?.takeIf { h -> found.none { it.str("id") == h.str("id") } }
    // Верх стоит на месте: содержимое уходит под него, как в ленте.
    Column(Modifier.fillMaxSize()) {
        Box(Modifier.statusBarsPadding().padding(top = 8.dp)) { People(all, 12.dp) }
        Row(Modifier.padding(horizontal = 14.dp).padding(bottom = 12.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) { SearchField(q, tr("Врач, клиника, город или @ник"), Modifier.weight(1f)) { q = it } }
        Chips(listOf("" to tr("Все"), "*" to tr("Клиники")) + listOf("*pharmacy" to tr("Аптеки"), "*lab" to tr("Лаборатории")).filter { (k, _) -> all.any { it.str("org") == k.drop(1) } } + specs.map { it to tr(it) }, spec) { spec = it }
        TopList(Modifier.weight(1f).padding(top = 4.dp), fresh = { q to spec }) {
            item { if (found.isNotEmpty() && extra == null) Txt(tr("Найдено: {1}", found.size), 13.sp, Muted, modifier = Modifier.padding(20.dp, 14.dp, 20.dp, 10.dp)) }
            extra?.let { h -> item { Gap(12.dp); val pro = h.bool("pro"); Row(Modifier.padding(horizontal = 14.dp).padding(bottom = 9.dp).fillMaxWidth().tap { Access.gate { Hk.act { Nav.go(Route.Room(Hk.chats.start(h.text("id")))) } } }.glass(RoundedCornerShape(50.dp)).padding(10.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                Avatar(if (pro) h.text("name") else h.text("nick"), h.str("avatar"), 78.dp, pro)
                Column(Modifier.weight(1f)) { Txt(if (pro) h.text("name") else "@" + h.text("nick"), 15.sp, weight = FontWeight.Bold, lines = 1); if (pro) Txt("@" + h.text("nick"), 13.sp, Muted, lines = 1); Txt(tr(when (h.str("role")) { "doctor" -> "Врач"; "clinic" -> orgName(h.str("org")); else -> "Пациент" }), 13.sp, Muted); Txt(tr("Написать"), 13.sp, Blue, FontWeight.SemiBold) }
                Ic(R.drawable.ic_chev, 18.dp, modifier = Modifier.padding(end = 10.dp)) } } }
            if (found.isEmpty() && extra == null) item { dir.Show { Empty(tr("Никого не нашли"), tr("Попробуйте другое слово или выберите «Все»")) } } else items(found, { it.text("id") }) { PersonRow(it) }
        }
    }
}

@Composable fun SearchField(q: String, hint: String, modifier: Modifier = Modifier, onChange: (String) -> Unit) = Box(modifier.glass(Pill)) {
    Field("", q, onChange, hint, action = ImeAction.Search, start = R.drawable.ic_search, trailing = { if (q.isNotEmpty()) Box(Modifier.size(24.dp).tap(label = tr("Очистить")) { onChange("") }, Alignment.Center) { Ic(R.drawable.ic_close, 17.dp, Muted) } })
}

@Composable fun FavsScreen() {
    val dir = load("dir") { directory() }
    Column(Modifier.fillMaxSize()) { Top(tr("Избранные врачи")); Gap(6.dp)
        dir.Show { all -> val l = all.filter { it.str("id") in Favs.ids }
            if (l.isEmpty()) Empty(tr("Пока никого нет"), tr("Нажмите на сердечко в профиле врача, чтобы сохранить его здесь"), action = tr("Найти врача")) { Nav.tab(1) }
            else TopList { items(l, { it.text("id") }) { d -> PersonRow(d) { Box(Modifier.size(48.dp).tap(label = tr("Убрать из избранного")) { Favs.flip(d.text("id")) }, Alignment.Center) { Ic(R.drawable.ic_heartf, 22.dp, Red) } } } }
        }
    }
}

private suspend fun personReviews(id: String): List<JsonElement> {
    val result = linkedMapOf<String, JsonElement>()
    val cursors = hashSetOf<String>()
    var next: String? = null
    do {
        val page = Hk.api.get("/public/profiles/$id/reviews?paged=true&limit=100" + (next?.let { "&cursor=" + android.net.Uri.encode(it) } ?: ""))
        if (page is kotlinx.serialization.json.JsonArray) return page.items() // older server
        if (page.at("items") !is kotlinx.serialization.json.JsonArray) throw HkError("bad_answer")
        for (r in page.list("items")) r.str("id")?.let { result[it] = r }
        next = page.str("next")
        if (next != null && !cursors.add(next)) throw HkError("bad_answer")
    } while (next != null)
    return result.values.toList()
}

/* ---------- страница врача или медцентра ---------- */

@Composable fun PersonScreen(id: String) {
    val dir = load("dir") { directory() }; val d = dir.value?.find { it.str("id") == id }
    if (d == null) { Column { Top(""); dir.Show { Empty(tr("Профиль сейчас недоступен"), tr("Возможно, страница скрыта или удалена")) } }; return }
    val clinic = d.str("kind") == "clinic"; val center = d.center(); val all = dir.value.orEmpty(); var tab by remember { mutableStateOf("about") }; var book by remember { mutableStateOf(false) }
    val page = load("page$id") { Hk.api.get("/app/profiles/$id/page") }; val reviews = load("rev$id") { personReviews(id) }
    val posts = load("feed") { Hk.api.get("/app/hk/feed?limit=20").items() }; val work = all.filter { it.str("kind") == "clinic" && id in it.strings("staff") }
    val own = id == Hk.me.str("id"); var off by remember { mutableStateOf(false) }
    val demo = d.bool("demo"); val canBook = !Hk.pro && !demo && if (d.lab()) d.bool("hasServices") else if (clinic) center && (d.strings("staff").isNotEmpty() || !d.bool("cabinet")) else work.isNotEmpty()
    fun write(call: Boolean? = null) = Access.gate { Hk.act { val c = Hk.chats.start(id); if (call == null) Nav.go(Route.Room(c)) else { Hk.chats.open(c); Calls.start(c, id, d.title(), d.str("avatar"), call) } } }
    val mic = permission(android.Manifest.permission.RECORD_AUDIO) { ok -> if (ok) write(false) else Hk.say(tr("Нет доступа к микрофону")) }
    // Верх стоит на месте: содержимое уходит под него, как в ленте.
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().statusBarsPadding().padding(14.dp, 10.dp), Arrangement.spacedBy(8.dp)) {
            IconBtn(R.drawable.ic_back, tr("Назад")) { Nav.back() }; Spacer(Modifier.weight(1f))
            if (!Hk.pro) IconBtn(if (id in Favs.ids) R.drawable.ic_heartf else R.drawable.ic_heart, tr("В избранное"), color = if (id in Favs.ids) Red else White) { Favs.flip(id) }
            if (own) IconBtn(R.drawable.ic_gear, tr("Настройки")) { Nav.tab(4) }
            IconBtn(R.drawable.ic_share, tr("Поделиться")) { sharePage(d) }
        }
        TopList(Modifier.weight(1f)) {
            item { Column(Modifier.fillMaxWidth().padding(horizontal = 23.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Box(Modifier.tap(d.str("avatar") != null) { Nav.go(Route.Photo(Hk.url(d.str("avatar")))) }) { Avatar(d.title(), d.str("avatar"), 167.dp, true, d.bool("online")) }; Gap(11.dp)
                Row(Modifier.padding(horizontal = 10.dp), verticalAlignment = Alignment.CenterVertically) { Txt(d.text("name"), 21.sp, weight = FontWeight.Bold, align = TextAlign.Center, modifier = Modifier.weight(1f, false)); Badge(d.ticked(), d.text("plan"), d.bool("celebrity"), 27.dp) }
                d.str("nick")?.takeIf { it.isNotEmpty() }?.let { Txt("@$it", 14.sp, Color(0x99FFFFFF), modifier = Modifier.padding(top = 4.dp, bottom = 6.dp)) }
                Txt(if (clinic) tr(orgName(d.str("org"))) + d.text("city").let { if (it.isEmpty()) "" else ", " + tr("г. {1}", tr(it)) } else (d.specs().ifEmpty { listOf("Врач") }).map { tr(it) }.joinToString(", ") + (d.int("experience")?.takeIf { it > 0 }?.let { ", " + plural(it, "стаж {1} год", "стаж {1} года", "стаж {1} лет") } ?: ""), 16.5.sp, Color(0xFFF0F0F0), FontWeight.Medium, align = TextAlign.Center)
                Gap(6.dp); RateLine(d, 15f, "Рейтинга пока нет"); Gap(20.dp)
                if (!own && !demo) { Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(11.dp), Alignment.CenterVertically) {
                    if (canBook) { Btn(tr(if (d.lab()) "Запись на анализы" else "Запись на приём"), Modifier.weight(1f), height = 45.dp) { Access.gate(true) { book = true } }; IconBtn(R.drawable.ic_phone, tr("Позвонить"), 45.dp) { Access.gate { mic() } }; IconBtn(R.drawable.ic_chat, tr("Написать"), 45.dp) { write() } }
                    else { Btn(tr("Позвонить"), Modifier.weight(1f), Kind.GLASS, icon = R.drawable.ic_phone, height = 50.dp) { Access.gate { mic() } }; Btn(tr("Написать"), Modifier.weight(1f), Kind.GLASS, icon = R.drawable.ic_chat, height = 50.dp) { write() } }
                }; Gap(11.dp) }
                Row(Modifier.fillMaxWidth().heightIn(min = 60.dp).glass(Pill).padding(23.dp, 12.dp), Arrangement.spacedBy(13.dp), Alignment.CenterVertically) { Ic(R.drawable.ic_shield, 23.dp, if (d.bool("verified")) Green else Muted); Txt(tr(if (demo) "Демо аккаунт. Запись, переписка и звонки отключены" else if (!d.bool("verified")) "Документы ещё не проверены HealKap" else if (clinic) "Лицензия проверена!" else "Документы проверены!"), 15.sp, if (d.bool("verified")) Green else Muted, FontWeight.Medium) }
                Gap(11.dp)
                PageTabs(listOfNotNull("about" to tr(if (clinic) "О нас" else "О враче"), if (d.bool("hasServices")) "services" to tr(if (d.str("org") == "lab") "Анализы" else "Услуги") else null, if (d.bool("hasGallery")) "gallery" to tr("Галерея") else null, if (d.bool("hasPosts")) "posts" to tr("Посты") else null, "reviews" to tr("Отзывы")), tab) { tab = it }
            } }
            item { Column(Modifier.padding(horizontal = 23.dp)) { when (tab) {
                "about" -> if (clinic && !center) { if (d.text("bio").isNotEmpty()) { Title(tr("О нас")); Block { Txt(d.text("bio"), 15.sp, Color(0xDBFFFFFF), modifier = Modifier.padding(18.dp, 14.dp)) } }; page.Show { p -> Column { Places(p.list("branches")) } } } else About(d, all, work)
                "services" -> page.Show { p -> Column { p.list("services").forEach { s -> Gap(16.dp); Block { Txt(s.text("title").let { if (d.lab()) it else tr(it) }, 18.sp, weight = FontWeight.Bold, modifier = Modifier.padding(20.dp, 16.dp, 20.dp, 4.dp)); val l = s.list("items"); l.forEachIndexed { i, x ->
                    Row(Modifier.fillMaxWidth().padding(18.dp, 12.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) { Txt(x.text("name"), 15.sp, weight = FontWeight.Medium); if (x.text("note").isNotEmpty()) Txt(x.text("note"), 13.sp, Muted); TestHints(x) }
                        x.num("price")?.let { v -> Txt(if (v == 0.0) tr("Бесплатно") else if (x.bool("from")) tr("Цена от {1}", money(v, x.text("cur"))) else money(v, x.text("cur")), 15.sp, Blue, FontWeight.Medium) }
                    }; if (i < l.lastIndex) Line() }; if (canBook) { Small(tr("Записаться"), Modifier.align(Alignment.CenterHorizontally).padding(top = 6.dp, bottom = 16.dp).width(140.dp)) { Access.gate(true) { book = true } } } } } } }
                "gallery" -> page.Show { p -> Column(Modifier.padding(top = 16.dp), Arrangement.spacedBy(8.dp)) { p.strings("gallery").chunked(3).forEach { r -> Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { r.forEach { u -> AsyncImage(Hk.url(u), tr("Фото"), Modifier.weight(1f).aspectRatio(1f).tap { Nav.go(Route.Photo(Hk.url(u))) }.clip(RoundedCornerShape(18.dp)), contentScale = ContentScale.Crop) }; repeat(3 - r.size) { Spacer(Modifier.weight(1f)) } } } } }
                "posts" -> {}
                else -> reviews.Show { l -> Column(Modifier.padding(top = 16.dp), Arrangement.spacedBy(12.dp)) {
                    Row(Modifier.fillMaxWidth().glass().padding(16.dp), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) { Box(Modifier.size(45.dp).glass(CircleShape), Alignment.Center) { Ic(R.drawable.ic_star, 21.dp) }; Column { val n = d.int("reviews") ?: 0; Txt(if (n == 0) tr("Отзывов пока нет") else rate(d), 15.sp, weight = FontWeight.SemiBold); Txt(if (n == 0) tr(if (d.lab()) "Отзыв можно оставить после визита или заказа" else if (clinic && !center) "Отзыв можно оставить после заказа" else "Отзыв можно оставить после приёма или заказа") else tr("Средний рейтинг:") + " %.1f ★".format(java.util.Locale.US, d.num("rating") ?: 0.0), 13.sp, Muted) } }
                    if (!own && !demo && (!clinic || center)) Column(Modifier.fillMaxWidth().tap { off = true }.glass().padding(20.dp, 16.dp)) { Txt(tr("Были на приёме вне HealKap?"), 17.sp, weight = FontWeight.SemiBold); Txt(tr("Оставьте отзыв и приложите консультативный лист. После проверки он появится здесь"), 14.sp, Muted, modifier = Modifier.padding(top = 3.dp)) }
                    if (l.isEmpty()) Nothing(tr("Отзывов пока нет"), tr(if (d.lab()) "Отзыв появится после визита или заказа и проверки HealKap" else if (clinic && !center) "Отзыв появится после заказа и проверки HealKap" else "Отзыв появится после приёма или заказа и проверки HealKap")) else l.forEach { r -> Block { Column(Modifier.padding(16.dp)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) { Avatar(r.text("author"), r.str("photo"), 45.dp); Column(Modifier.weight(1f)) { Txt(r.text("author").ifEmpty { tr("Пациент") }, 15.sp, weight = FontWeight.SemiBold); Txt(tr(when (r.str("kind")) { "order" -> "Покупка в HealMarket"; "visit" -> "Приём подтверждён документом"; "appointment" -> if (d.lab()) "Визит в лабораторию" else if (clinic) "Визит в медцентр" else "Приём у врача"; else -> "Отзыв" }), 13.sp, Muted) } }
                    Gap(10.dp); Txt(r.text("body"), 15.sp); Row(Modifier.fillMaxWidth().padding(top = 10.dp), Arrangement.SpaceBetween, Alignment.CenterVertically) { Txt(instant(r.str("created_at"))?.let { dayName(it.day()) }.orEmpty(), 13.sp, Muted); Stars(r.int("rating") ?: 0, 14.dp) } } } } } }
            } } }
            if (tab == "posts") { val mine = posts.value.orEmpty().filter { it.at("author").str("id") == id }; item { Gap(16.dp); if (mine.isEmpty()) Empty(tr("Публикаций пока нет")) }
                items(mine, { it.text("id") }) { p -> var x by remember { mutableStateOf(p) }; PostCard(x, all, onChange = { x = it }) { Nav.go(Route.Post(p.text("id"))) } } }
        }
    }
    if (book) { if (d.lab()) LabSheet(d) { book = false } else BookSheet(d, all) { book = false } }
    if (off) OfflineReview(d) { off = false }
}

/** Филиалы аптеки и лаборатории: адрес, открыто ли сейчас, телефон. Нажатие на часы открывает неделю. */
@Composable private fun Places(list: List<JsonElement>) {
    var week by remember { mutableStateOf<JsonElement?>(null) }; if (list.isEmpty()) return
    Title(tr(if (list.size > 1) "Филиалы" else "Контакты"))
    Block { list.forEachIndexed { i, b -> val address = b.text("address"); val phone = b.text("phone"); val end = i == list.lastIndex
        SetRow(R.drawable.ic_pinf, if (list.size > 1) tr(b.text("name")) else tr("Адрес"), note = address.ifEmpty { tr("Не указан") }, onClick = if (address.isEmpty()) null else ({ link("geo:0,0?q=" + android.net.Uri.encode(address)) }))
        val now = if (b.bool("allDay")) tr("Круглосуточно") else b.str("openTill")?.let { tr("Открыто до {1}", it) } ?: tr("Закрыто")
        SetRow(R.drawable.ic_clock, tr("График работы"), note = now + if (b.bool("duty")) " · " + tr("Дежурная аптека") else "", last = end && phone.isEmpty(), onClick = { week = b })
        if (phone.isNotEmpty()) SetRow(R.drawable.ic_phone, tr("Номер телефона"), note = phone, last = end, onClick = { link("tel:" + phone.filter { it.isDigit() || it == '+' }) }) } }
    week?.let { b -> Sheet({ week = null }) { Txt(tr("График работы"), 19.sp, weight = FontWeight.Bold, modifier = Modifier.padding(6.dp, 4.dp, 6.dp, 14.dp))
        fun spans(l: List<JsonElement>) = l.map { r -> r.items().map { (it as JsonPrimitive).content } }.joinToString(", ") { tr("с {1} до {2}", it[0], it[1]) }
        val breaks = b.list("breaks")
        Block { (1..7).forEach { n -> SetRow(null, weekday(LocalDate.of(2024, 1, n)), note = spans(b.at("week").list("${n % 7}")).ifEmpty { tr("Выходной") }, last = n == 7 && breaks.isEmpty()) }; if (breaks.isNotEmpty()) SetRow(null, tr("Перерыв"), note = spans(breaks), last = true) } } }
}

@Composable private fun About(d: JsonElement, all: List<JsonElement>, work: List<JsonElement>) {
    val clinic = d.str("kind") == "clinic"
    val exp = d.int("experience")?.takeIf { it > 0 }?.let { ", " + plural(it, "стаж {1} год", "стаж {1} года", "стаж {1} лет") }.orEmpty()
    val bio = d.text("bio").ifEmpty { if (clinic) d.text("name") + d.text("city").let { if (it.isEmpty()) "" else ", " + tr(it) } + ". " + tr("Врачей в HealKap: {1}", d.strings("staff").size) + "." else d.title() + ", " + tr(d.text("specialty").ifEmpty { "Врач" }).lowercase(I18n.locale) + exp + ". " + tr("Врач пока не добавил описание.") }
    run { Title(tr(if (clinic) "О нас" else "О себе")); Block { Txt(bio, 15.sp, Color(0xDBFFFFFF), modifier = Modifier.padding(18.dp, 14.dp)) } }
    val rows = listOfNotNull(d.str("phone")?.let { Triple(R.drawable.ic_phone, tr("Номер телефона"), it) }, d.str("hours")?.let { Triple(R.drawable.ic_clock, tr("График работы"), it) }, d.str("address")?.let { Triple(R.drawable.ic_pinf, tr("Адрес"), it) }).filter { it.third.isNotEmpty() }
    if (clinic && rows.isNotEmpty()) { Title(tr("Контакты")); Block { rows.forEachIndexed { i, (ic, t, v) -> SetRow(ic, t, note = v, last = i == rows.lastIndex, onClick = if (ic == R.drawable.ic_clock) null else ({ link(if (ic == R.drawable.ic_phone) "tel:" + v.filter { it.isDigit() || it == '+' } else "geo:0,0?q=" + android.net.Uri.encode(v)) })) } } }
    if (work.isNotEmpty()) { Title(tr("Место работы")); work.forEach { Wide { PersonRow(it, true) } } }
    if (!clinic) { var edu by remember { mutableStateOf(false) }; Title(tr("Подробнее")); Block { SetRow(R.drawable.ic_docs, tr("Образование и сертификаты"), note = tr("Дипломы и сертификаты"), last = true) { edu = true } }; if (edu) Education(d) { edu = false } }
    val staff = all.filter { it.str("id") in d.strings("staff") }
    if (clinic && staff.isNotEmpty()) { var q by remember { mutableStateOf("") }; var spec by remember { mutableStateOf("") }; val specs = staff.flatMap { it.specs() }.distinct()
        Gap(24.dp); Block { Txt(tr("Врачи медцентра"), 18.sp, weight = FontWeight.Bold, modifier = Modifier.padding(20.dp, 16.dp, 20.dp, 10.dp)); Column(Modifier.padding(14.dp, 0.dp, 14.dp, 14.dp), Arrangement.spacedBy(9.dp)) { SearchField(q, tr("Поиск")) { q = it }; Block { PickField(tr("Специальность"), spec, listOf("" to tr("Все")) + specs.map { it to tr(it) }) { spec = it } } } }; Gap(12.dp)
        staff.filter { s -> (spec.isEmpty() || spec in s.specs()) && (q.isBlank() || (s.specs().map { I18n[it] } + s.text("name")).any { it.contains(q.trim(), true) }) }.forEach { Wide { PersonRow(it, true) } } }
}

/** Строка врача сама держит отступ от края экрана, поэтому внутри страницы он не нужен дважды. */
@Composable private fun Wide(content: @Composable () -> Unit) = Box(Modifier.wide(14.dp)) { content() }

/** Образование и сертификаты врача: у каждого проверенного документа можно открыть фото. */
@Composable private fun Education(d: JsonElement, onClose: () -> Unit) = Sheet(onClose) { Txt(tr("Образование и сертификаты"), 19.sp, weight = FontWeight.Bold, modifier = Modifier.padding(6.dp, 4.dp, 6.dp, 14.dp)); Column(Modifier.weight(1f, false).scroll(), Arrangement.spacedBy(9.dp)) { val l = d.list("education")
    if (l.isEmpty()) Nothing(tr("Дипломов пока нет"))
    l.forEach { x -> val url = x.str("photo"); val pdf = x.bool("pdf"); Row(Modifier.fillMaxWidth().tap(url != null) { if (pdf) Hk.act { openFile(Hk.api.download(url!!.removePrefix("/api")), x.text("title") + ".pdf", "application/pdf") } else { onClose(); Nav.go(Route.Photo(Hk.url(url))) } }.glass().padding(14.dp), Arrangement.spacedBy(13.dp), Alignment.CenterVertically) {
        Box(Modifier.size(45.dp).glass(RoundedCornerShape(14.dp)), Alignment.Center) { if (url != null && !pdf) AsyncImage(Hk.url(url), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) else Ic(R.drawable.ic_docs, 21.dp) }
        Column(Modifier.weight(1f)) { Txt(x.text("title"), 15.sp, weight = FontWeight.Medium); listOf(x.text("place"), x.text("year")).filter { it.isNotEmpty() }.joinToString(" · ").let { if (it.isNotEmpty()) Txt(it, 13.sp, Muted) }; if (url != null) { Gap(5.dp); Mark(tr("Фото документа проверено HealKap"), Green) } } } }
    val ok = d.bool("verified"); Txt(tr(if (ok) "Документы проверены HealKap" else "Документы ещё не проверены HealKap"), 13.sp, if (ok) Green else Muted, FontWeight.Medium, Modifier.padding(4.dp, 4.dp)) } }

private val WORD = listOf("Нажмите на звезду", "Ужасно", "Плохо", "Нормально", "Хорошо", "Отлично")
/** Отзыв о приёме вне HealKap: документ о приёме видит только HealKap при проверке. */
@Composable private fun OfflineReview(d: JsonElement, onClose: () -> Unit) {
    var stars by remember { mutableIntStateOf(0) }; var date by remember { mutableStateOf("") }; var text by remember { mutableStateOf("") }; val files = remember { mutableStateListOf<Picked>() }; var busy by remember { mutableStateOf(false) }; val day = birthOf(date)?.takeIf { it > LocalDate.now().minusYears(3) }
    val add = filePicker(10) { p -> if (p.mime in listOf("image/jpeg", "image/png", "image/webp", "application/pdf")) files.add(p) else Hk.say(tr("Подходят фото (JPG, PNG) или PDF")) }
    Sheet({ if (!busy) onClose() }) { Column(Modifier.weight(1f, false).scroll(), horizontalAlignment = Alignment.CenterHorizontally) {
        Txt(tr(if (d.str("kind") == "clinic") "Отзыв о визите в медцентр" else "Отзыв о приёме у врача"), 19.sp, weight = FontWeight.Bold); Gap(14.dp); Avatar(d.title(), d.str("avatar"), 78.dp, true); Txt(d.title(), 16.sp, weight = FontWeight.SemiBold, modifier = Modifier.padding(top = 8.dp)); Txt(tr("Приём был вне HealKap"), 13.sp, Muted); Gap(14.dp)
        Stars(stars, 34.dp) { stars = it }; Txt(tr(WORD[stars]), 14.sp, Blue, FontWeight.SemiBold, Modifier.padding(top = 8.dp, bottom = 14.dp))
        Block { DateField(tr("Дата приёма"), date) { date = it }; Line(); Field("", text, { text = it.take(3000) }, tr("Расскажите, как прошёл приём"), single = false, minLines = 4) }; val n = text.trim().length; Txt(if (n >= 10) "$n / 3000" else tr("Минимум 10 символов"), 12.sp, Muted, modifier = Modifier.padding(top = 6.dp, bottom = 14.dp))
        Block { Column(Modifier.padding(20.dp, 16.dp)) { Txt(tr("Подтверждение приёма"), 15.sp, weight = FontWeight.SemiBold); Txt(tr("Консультативный лист, заключение, чек или направление: фото или PDF, до 5 файлов. Документы увидит только HealKap при проверке, публично они не показываются."), 13.sp, Muted, modifier = Modifier.padding(top = 3.dp))
            files.toList().forEach { f -> Row(Modifier.fillMaxWidth().padding(top = 10.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) { Ic(if (f.mime == "application/pdf") R.drawable.ic_file else R.drawable.ic_image, 20.dp); Txt(f.name, 14.sp, lines = 1, modifier = Modifier.weight(1f)); Txt(fileSize(f.bytes.size.toLong()), 12.sp, Muted); Cross(tr("Убрать")) { files.remove(f) } } }
            if (files.size < 5) Plus(tr("Прикрепить документ")) { add() } } }
        Txt(tr("Отзыв появится после проверки документов. Удалить отправленный отзыв нельзя."), 13.sp, Muted, align = TextAlign.Center, modifier = Modifier.padding(6.dp, 12.dp))
        Btn(tr("Отправить на проверку"), Modifier.fillMaxWidth(), busy = busy, enabled = stars > 0 && n >= 10 && day != null && files.isNotEmpty()) { busy = true
            Hk.act({ busy = false }, mapOf("bad_doc" to "Файл не подходит: нужен JPG, PNG или PDF", "bad_visit_date" to "Проверьте дату приёма", "too_many_docs" to "Слишком много файлов. Попробуйте завтра")) {
                val ids = files.map { Hk.api.upload("/app/reviews/docs?name=" + android.net.Uri.encode(it.name), it.bytes).text("id") }
                Hk.api.post("/app/reviews", obj("profileId" to d.text("id"), "visitDate" to day.toString(), "rating" to stars, "body" to text.trim(), "docIds" to ids)); Hk.say(tr("Спасибо! Отзыв и документы отправлены на проверку")); onClose() } }
    } }
}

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
            Column(Modifier.weight(1f)) { Row(verticalAlignment = Alignment.CenterVertically) { Txt(d.title(), 17.sp, weight = FontWeight.Bold, lines = 1, modifier = Modifier.weight(1f, false)); Badge(d.ticked(), d.text("plan"), d.bool("celebrity")) }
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
                    DayTime(days, day, at, reason, { day = it; at = null }) { at = it }
                    data?.at("share")?.takeIf { move == null }?.let { ShareBlock(it, "Разрешаю медцентру «{1}» видеть мои дату рождения, пол и город из аккаунта HealKap", consent, onClose) { x -> consent = x } }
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

/** Дни и время, общие для записи к врачу и на анализы. */
@Composable fun DayTime(days: List<JsonElement>, day: Int, at: String?, reason: String?, onDay: (Int) -> Unit, onTime: (String?) -> Unit) {
    Title(tr("День")); var mon = YearMonth.now()
    LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) { days.forEachIndexed { i, x -> val dt = LocalDate.parse(x.text("day")); val ym = YearMonth.from(dt); if (ym != mon) { mon = ym; item { Txt(DateTimeFormatter.ofPattern("LLLL", I18n.locale).format(dt), 13.sp, Muted, FontWeight.Medium, Modifier.padding(horizontal = 6.dp)) } }
        item { Column(Modifier.size(56.dp, 66.dp).tap { onDay(i) }.pick(i == day, RoundedCornerShape(22.dp)), Arrangement.Center, Alignment.CenterHorizontally) { Txt(weekday(dt), 12.sp, Muted); Txt("${dt.dayOfMonth}", 18.sp, weight = FontWeight.Bold) } } } }
    Title(tr("Время")); if (day == 0 && reason != null) Txt(reason, 13.sp, Muted, modifier = Modifier.padding(4.dp, 0.dp, 4.dp, 10.dp))
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { days[day].list("slots").chunked(4).forEach { r -> Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { r.forEach { s -> val free = s.bool("free"); Box(Modifier.weight(1f).height(46.dp).alpha(if (free) 1f else .35f).tap(free) { onTime(s.str("at")) }.pick(at == s.str("at"), Pill), Alignment.Center) { Txt(s.text("t"), 15.sp, weight = FontWeight.SemiBold) } }; repeat(4 - r.size) { Spacer(Modifier.weight(1f)) } } } }
}
/** Разрешение видеть дату рождения, пол и город. Изначально снято, на запись не влияет. */
@Composable fun ShareBlock(to: JsonElement, title: String, on: Boolean, onClose: () -> Unit, onChange: (Boolean) -> Unit) {
    Gap(16.dp); Block { SwitchRow(null, tr(title, to.text("name")), tr("Нужно для учёта пациентов. Записаться можно и без этого. Отозвать можно в настройках."), on, last = true) { onChange(it) } }
    Link(tr("Политика конфиденциальности"), size = 13.sp) { onClose(); Nav.go(Route.Legal("privacy")) }
}
