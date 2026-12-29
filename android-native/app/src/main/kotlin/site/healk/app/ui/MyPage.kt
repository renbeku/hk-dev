package site.healk.app

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import java.time.LocalDate
import kotlinx.coroutines.delay
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import site.healk.core.*

/* «Моя страница», «Дипломы и сертификаты» и «Подписка» врача: mypage.js, cabinet.js и subs.js сайта. */

/** Пояснение над формой: что увидят люди и что сейчас на проверке. */
@Composable fun TopNote(title: String, note: String, color: Color = White) = Column(Modifier.fillMaxWidth().padding(4.dp, 6.dp, 4.dp, 0.dp), horizontalAlignment = Alignment.CenterHorizontally) { Txt(title, 15.sp, color, FontWeight.SemiBold, align = TextAlign.Center); if (note.isNotEmpty()) Txt(note, 13.sp, Muted, align = TextAlign.Center, modifier = Modifier.padding(top = 2.dp)) }

private class Svc(name: String, val note: String, price: String) { var name by mutableStateOf(name); var price by mutableStateOf(price) }
private class Part(title: String, all: List<Svc>) { var title by mutableStateOf(title); val items = mutableStateListOf<Svc>().apply { addAll(all) } }
private val PARTS = mapOf("bio" to "Описание", "experienceYears" to "Стаж", "address" to "Адрес", "publicPhone" to "Телефон", "hours" to "График", "languages" to "Языки", "services" to "Услуги и цены")
private fun words(l: List<JsonElement>) = l.map { (it as JsonPrimitive).content }

/** Небольшое поле в сером блоке: услуга, цена, характеристика товара. */
@Composable fun Small(value: String, hint: String, modifier: Modifier = Modifier, type: KeyboardType = KeyboardType.Text, bold: Boolean = false, end: Boolean = false, plain: Boolean = false, onChange: (String) -> Unit) = Box(modifier.heightIn(min = 45.dp).then(if (plain) Modifier else Modifier.clip(RoundedCornerShape(15.dp)).background(Color(0xFF161618)).padding(horizontal = 14.dp)), Alignment.CenterStart) {
    BasicTextField(value, onChange, Modifier.fillMaxWidth().semantics { contentDescription = hint }, singleLine = true, textStyle = TextStyle(White, if (bold) 17.sp else 16.sp, fontWeight = if (bold) FontWeight.Bold else FontWeight.Normal, textAlign = if (end) TextAlign.End else TextAlign.Start), cursorBrush = SolidColor(Blue), keyboardOptions = KeyboardOptions(keyboardType = type, imeAction = ImeAction.Next),
        decorationBox = { inner -> if (value.isEmpty()) Txt(hint, if (bold) 17.sp else 16.sp, Dim, lines = 1, align = if (end) TextAlign.End else TextAlign.Start, modifier = Modifier.fillMaxWidth()); inner() })
}
@Composable fun Cross(label: String, onClick: () -> Unit) = Box(Modifier.size(36.dp).tap(label = label, onClick = onClick).clip(CircleShape).background(Color(0xFF242426)), Alignment.Center) { Ic(R.drawable.ic_close, 15.dp) }
@Composable fun Plus(text: String, modifier: Modifier = Modifier, onClick: () -> Unit) = Row(modifier.heightIn(min = 46.dp).tap(onClick = onClick).padding(horizontal = 6.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) { Ic(R.drawable.ic_plus, 20.dp); Txt(text, 16.sp, Blue, FontWeight.SemiBold) }

@Composable fun MyPageScreen() {
    val box = load("mypage") { Hk.api.get("/app/me/page") }
    Page(tr("Моя страница")) { box.Show { b -> Column {
        val wait = b.at("pending") as? JsonObject; val p = JsonObject((b.at("page") as? JsonObject).orEmpty() + wait.orEmpty())
        if (wait != null) TopNote(tr("Изменения на проверке"), wait.keys.map { tr(PARTS[it] ?: it) }.joinToString(", ") + ". " + tr("Пока HealKap проверяет, пациенты видят прежнее."), Blue) else TopNote(tr("Эту страницу видят пациенты"), tr("Изменения появятся после проверки HealKap."))
        key(b) {
            var bio by remember { mutableStateOf(p.text("bio")) }; var years by remember { mutableStateOf(p.text("experienceYears")) }; var address by remember { mutableStateOf(p.text("address")) }; var hours by remember { mutableStateOf(p.text("hours")) }; var langs by remember { mutableStateOf(words(p.list("languages")).joinToString(", ")) }; var busy by remember { mutableStateOf(false) }
            val svc = remember { mutableStateListOf<Part>().apply { p.list("services").forEach { c -> add(Part(c.text("title"), c.list("items").map { Svc(it.text("name"), it.text("note"), it.num("price")?.toLong()?.toString().orEmpty()) })) } } }
            Title(tr("О странице")); Block {
                Field(tr("О себе"), bio, { bio = it.take(3000) }, tr("Расскажите пациентам о себе: опыт, подход, чем помогаете"), single = false, minLines = 4); Line()
                Field(tr("Стаж, лет"), years, { years = it.filter(Char::isDigit).take(2) }, tr("Например, 10"), type = KeyboardType.Number); Line(); Field(tr("Адрес приёма"), address, { address = it.take(200) }, tr("Город, улица, дом")); Line()
                Field(tr("График работы"), hours, { hours = it.take(120) }, tr("С Пн по Пт, с 9:00 до 18:00")); Line(); Field(tr("Языки"), langs, { langs = it.take(200) }, tr("Русский, Армянский, Английский"), action = ImeAction.Done)
            }
            Title(tr("Услуги и цены"))
            svc.forEach { c -> Block(Modifier.padding(bottom = 10.dp)) { Column(Modifier.padding(19.dp, 8.dp)) {
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(9.dp), Alignment.CenterVertically) { Small(c.title, tr("Раздел, например «Консультации»"), Modifier.weight(1f), bold = true, plain = true) { c.title = it.take(120) }; Cross(tr("Убрать раздел")) { svc.remove(c) } }
                c.items.forEach { i -> Box(Modifier.padding(vertical = 6.dp).fillMaxWidth().height(1.dp).background(Hair)); Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(9.dp), Alignment.CenterVertically) {
                    Small(i.name, tr("Услуга"), Modifier.weight(1.8f)) { i.name = it.take(160) }; Small(i.price, tr("Цена"), Modifier.weight(1f), KeyboardType.Number, end = true) { i.price = it.filter(Char::isDigit).take(9) }; Cross(tr("Убрать услугу")) { c.items.remove(i); if (c.items.isEmpty()) svc.remove(c) } } }
                Box(Modifier.padding(top = 6.dp).fillMaxWidth().height(1.dp).background(Hair)); Plus(tr("Добавить услугу")) { c.items.add(Svc("", "", "")) }
            } } }
            Plus(tr(if (svc.isEmpty()) "Добавить услуги и цены" else "Добавить раздел")) { svc.add(Part("", listOf(Svc("", "", "")))) }
            Gap(12.dp); Btn(tr("Отправить на проверку"), Modifier.fillMaxWidth(), busy = busy) { busy = true
                Hk.act({ busy = false }, mapOf("nothing_to_change" to "Вы ничего не изменили", "bad_request" to "Проверьте поля: некоторые заполнены неверно")) {
                    val parts = svc.map { c -> obj("title" to c.title.trim(), "items" to c.items.filter { it.name.isNotBlank() }.map { JsonObject(obj("name" to it.name.trim(), "note" to it.note) + ("price" to toJson(it.price.toLongOrNull()))) }) }.filter { it.text("title").isNotEmpty() && it.list("items").isNotEmpty() }
                    val page = JsonObject(obj("bio" to bio.trim(), "address" to address.trim(), "hours" to hours.trim(), "languages" to langs.split(',').map { it.trim() }.filter { it.isNotEmpty() }.distinct().take(10), "services" to parts) + ("experienceYears" to toJson(years.toIntOrNull()?.coerceAtMost(80))))
                    val r = Hk.api.post("/app/me/profile-change", obj("page" to page)); Hk.say(tr(if (r.str("pending") == "false") "Изменения отменены" else "Изменения отправлены на проверку в HealKap")); box.reload() } }
        }
        Title(tr("Место работы")); Work()
    } } }
}

private val LINK = mapOf("awaiting" to ("Ждёт ответа" to Blue), "moderation" to ("На проверке HealKap" to Blue), "declined" to ("Отклонено" to Red), "rejected" to ("Не подтверждено HealKap" to Red))

/** Место работы: врач указывает медцентр или принимает приглашение, вторая сторона подтверждает, затем проверяет HealKap. */
@Composable private fun Work() {
    val box = load("work") { Hk.api.get("/app/workplaces") }; var sure by remember { mutableStateOf("") }; var leave by remember { mutableStateOf<Pair<String, List<JsonElement>>?>(null) }; var q by remember { mutableStateOf("") }; var found by remember { mutableStateOf<List<JsonElement>?>(null) }; var busy by remember { mutableStateOf(false) }
    val words = mapOf("already_requested" to "Предложение уже отправлено", "already_linked" to "Вы уже связаны", "bad_state" to "Уже неактуально")
    fun run(ok: String, f: suspend () -> Unit) { if (busy) return; busy = true; Hk.act({ busy = false; box.reload(); Cache.drop("dir") }, words) { f(); Hk.say(tr(ok)) } }
    LaunchedEffect(q) { if (q.trim().length < 2) { found = null; return@LaunchedEffect }; delay(300); found = runCatching { Hk.api.get("/app/workplaces/search?q=" + android.net.Uri.encode(q.trim())).list("items") }.getOrDefault(emptyList()) }
    val w = box.value ?: return box.Show { }
    val links = w.list("links"); val (inc, other) = links.partition { !it.bool("mine") && it.str("status") == "awaiting" }; val now = w.list("current")
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (inc.isNotEmpty()) Block { Column(Modifier.padding(19.dp, 12.dp)) { Txt(tr("Вас приглашают в медцентр"), 14.sp, Blue, FontWeight.Medium); inc.forEach { l -> Peer(l.at("peer")!!, l.at("peer").text("city")); Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { Tiny(tr("Принять"), Modifier.weight(1f), Blue) { run("Принято. Осталась проверка HealKap") { Hk.api.post("/app/workplaces/${l.text("id")}/accept") } }; Tiny(tr("Отклонить"), Modifier.weight(1f)) { run("Отклонено") { Hk.api.post("/app/workplaces/${l.text("id")}/decline") } } } } } }
        if (now.isNotEmpty() || other.isNotEmpty()) Block { Column(Modifier.padding(19.dp, 6.dp)) {
            now.forEach { p -> val id = p.text("id"); Peer(p, p.text("city")) { Tiny(tr(if (sure == id) "Точно убрать?" else "Убрать"), fill = if (sure == id) RedBtn else null) { if (sure != id) sure = id else { sure = ""; busy = true
                Hk.scope.launch0({ busy = false; box.reload() }) { try { Hk.api.post("/app/workplaces/remove", obj("peerId" to id)); Cache.drop("dir"); Hk.say(tr("Связь убрана")) } catch (e: HkError) { if (e.code == "doctor_has_appts") leave = id to e.data.list("appts") else throw e } } } } }
                leave?.takeIf { it.first == id }?.let { (_, l) -> Txt(tr("У вас есть будущие записи в этом медцентре"), 14.sp, Blue, FontWeight.Medium, Modifier.padding(top = 8.dp)); l.forEach { a -> Txt(a.text("patient"), 15.sp, weight = FontWeight.SemiBold, modifier = Modifier.padding(top = 8.dp)); Txt(LocalDate.parse(a.text("day")).let { weekday(it) + ", " + dayName(it) } + " · " + a.text("t"), 13.sp, Muted) }
                    Txt(tr("Перенести их к другому врачу может медцентр. Если уйти сейчас, записи отменятся, а пациенты получат уведомление."), 14.sp, Muted, modifier = Modifier.padding(vertical = 10.dp)); Flow(Modifier.padding(bottom = 8.dp)) { Tiny(tr("Назад")) { leave = null }; Tiny(tr("Отменить записи и уйти"), fill = RedBtn) { leave = null; run("Связь убрана") { Hk.api.post("/app/workplaces/remove", obj("peerId" to id, "appts" to "cancel")) } } } } }
            other.forEach { l -> val (t, c) = LINK[l.text("status")] ?: ("" to Muted); Peer(l.at("peer")!!, tr(t) + l.text("note").let { if (it.isEmpty()) "" else " · $it" }, c) { if (l.bool("mine") && l.str("status") in listOf("awaiting", "moderation")) Tiny(tr("Отозвать")) { run("Отозвано") { Hk.api.post("/app/workplaces/${l.text("id")}/cancel") } } } }
        } }
        Block { Field(tr("Указать медцентр"), q, { q = it.take(80) }, tr("Название, имя или ник медцентра"), action = ImeAction.Search); found?.let { l -> Column(Modifier.padding(horizontal = 19.dp)) {
            val busyIds = links.filter { it.str("status") in listOf("awaiting", "moderation") }.associate { it.at("peer").text("id") to if (it.str("status") == "moderation") "На проверке" else if (it.bool("mine")) "Запрос отправлен" else "Ждёт вашего ответа" } + now.associate { it.text("id") to "Уже место работы" }
            if (l.isEmpty()) Txt(tr("Никого не нашли"), 14.sp, Muted, modifier = Modifier.padding(vertical = 10.dp)) else l.forEach { p -> Peer(p, p.text("city")) { val st = busyIds[p.text("id")]; if (st != null) Txt(tr(st), 13.5.sp, Blue, FontWeight.SemiBold) else Tiny(tr("Выбрать"), fill = Blue) { run("Запрос отправлен медцентру") { Hk.api.post("/app/workplaces", obj("peerId" to p.text("id"))); q = "" } } } }; Gap(6.dp) } } }
    }
}
@Composable private fun Peer(p: JsonElement, sub: String, color: Color = Muted, right: @Composable () -> Unit = {}) = Row(Modifier.fillMaxWidth().padding(vertical = 11.dp), Arrangement.spacedBy(13.dp), Alignment.CenterVertically) { Avatar(p.text("name"), p.str("avatar"), 49.dp); Column(Modifier.weight(1f)) { Txt(p.text("name"), 17.sp, weight = FontWeight.SemiBold, lines = 2); if (sub.isNotEmpty()) Txt(sub, 14.sp, color, lines = 3) }; right() }
@Composable private fun Tiny(text: String, modifier: Modifier = Modifier, fill: Color? = null, onClick: () -> Unit) = Box(modifier.heightIn(min = 38.dp).tap(onClick = onClick).glass(Pill, fill ?: Glass).padding(horizontal = 15.dp, vertical = 8.dp), Alignment.Center) { Txt(text, 15.sp, weight = FontWeight.SemiBold, align = TextAlign.Center) }

/* ---------- дипломы и сертификаты ---------- */

private val DIPLOMA = mapOf("pending" to ("На проверке" to Blue), "approved" to ("Одобрен, виден пациентам" to Green), "rejected" to ("Отклонён" to Red))

@Composable fun DiplomasScreen() {
    val box = load("diplomas") { obj("edu" to Hk.api.get("/app/me/education"), "mine" to Hk.api.get("/app/me/diplomas").list("items")) }; var pick by remember { mutableStateOf<Picked?>(null) }; var how by remember { mutableStateOf(false) }; var del by remember { mutableStateOf<JsonElement?>(null) }; var busy by remember { mutableStateOf(false) }
    val photo = photoPicker { pick = Picked(shrink(it.bytes, 2600, 90), it.name, "image/jpeg") }; val file = filePicker(10) { if (it.mime == "application/pdf" || it.mime.startsWith("image/")) pick = it else Hk.say(tr("Подходит фото или PDF до 10 МБ")) }
    Page(tr("Дипломы и сертификаты"), actions = { IconBtn(R.drawable.ic_plus, tr("Добавить диплом")) { how = true } }) {
        pick?.let { p -> var title by remember(p) { mutableStateOf("") }; var place by remember(p) { mutableStateOf("") }; var year by remember(p) { mutableStateOf("") }; val img = remember(p) { if (p.mime == "application/pdf") null else decode(p.bytes, 700)?.asImageBitmap() }
            Block {
                Box(Modifier.fillMaxWidth().padding(20.dp, 14.dp), Alignment.Center) { if (img != null) androidx.compose.foundation.Image(img, null, Modifier.heightIn(max = 145.dp).clip(RoundedCornerShape(13.dp)), contentScale = ContentScale.Fit) else Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) { Ic(R.drawable.ic_file, 26.dp); Txt(p.name, 15.sp, weight = FontWeight.SemiBold) } }; Line()
                Field(tr("Название"), title, { title = it.take(160) }, tr("Например, диплом терапевта")); Line(); Field(tr("Где выдан"), place, { place = it.take(160) }, tr("Университет, центр, курс")); Line(); Field(tr("Год"), year, { year = it.filter(Char::isDigit).take(4) }, tr("Например, 2015"), type = KeyboardType.Number, action = ImeAction.Done)
            }
            Row(Modifier.padding(top = 13.dp), Arrangement.spacedBy(11.dp)) { Btn(tr("Отмена"), Modifier.weight(1f), Kind.GLASS) { pick = null }; Btn(tr("Отправить"), Modifier.weight(1f), busy = busy) {
                if (title.isBlank()) Hk.say(tr("Напишите название диплома")) else if (year.isNotEmpty() && year.length != 4) Hk.say(tr("Укажите год четырьмя цифрами, например 2015")) else { busy = true; val e = { s: String -> android.net.Uri.encode(s.trim()) }
                    Hk.act({ busy = false }, mapOf("bad_media" to "Подходит фото или PDF до 10 МБ", "too_many_diplomas" to "Слишком много дипломов: не больше 30", "bad_year" to "Проверьте год")) { Hk.api.upload("/app/me/diplomas?title=${e(title)}&place=${e(place)}&year=$year", p.bytes); pick = null; box.reload(); Hk.say(tr("Отправлено на проверку HealKap")) } } } }
            Txt(tr("Диплом проверит HealKap. После одобрения он появится на вашей странице вместе с фото."), 13.sp, Muted, modifier = Modifier.padding(4.dp, 10.dp, 4.dp, 16.dp)) }
        box.Show { v -> Column(verticalArrangement = Arrangement.spacedBy(10.dp)) { val mine = v.list("mine"); val hk = v.at("edu").list("education")
            if (mine.isEmpty() && hk.isEmpty()) Nothing(tr("Пока ничего нет"), tr("Нажмите «+» вверху, чтобы добавить фото диплома или сертификата. После проверки HealKap он появится на вашей странице"))
            mine.forEach { x -> val (st, c) = DIPLOMA[x.text("status")] ?: ("" to Muted); val pdf = x.str("mime") == "application/pdf"; val url = x.text("url").removePrefix("/api")
                Row(Modifier.fillMaxWidth().tap { if (!pdf) Nav.go(Route.Photo(Hk.url(x.text("url")))) else Hk.act { openFile(Hk.api.download(url), x.text("title") + ".pdf", "application/pdf") } }.glass().padding(14.dp), Arrangement.spacedBy(13.dp), Alignment.CenterVertically) {
                    Box(Modifier.size(48.dp).clip(RoundedCornerShape(14.dp)).background(Color(0xFF161618)), Alignment.Center) { if (pdf) Ic(R.drawable.ic_file, 22.dp) else AsyncImage(Hk.url(x.text("url")), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
                    Column(Modifier.weight(1f)) { Txt(x.text("title"), 15.sp, weight = FontWeight.Medium); listOf(x.text("place"), x.text("year")).filter { it.isNotEmpty() }.joinToString(" · ").let { if (it.isNotEmpty()) Txt(it, 13.sp, Muted) }; Gap(5.dp); Mark(tr(st), c); if (x.str("status") == "rejected" && x.text("note").isNotEmpty()) Txt(tr("Причина:") + " " + x.text("note"), 13.sp, Red, modifier = Modifier.padding(top = 4.dp)) }
                    Box(Modifier.size(40.dp).tap(label = tr("Удалить")) { del = x }, Alignment.Center) { Ic(R.drawable.ic_trash, 21.dp, Muted) } } }
            hk.forEach { x -> Row(Modifier.fillMaxWidth().glass().padding(14.dp), Arrangement.spacedBy(13.dp), Alignment.CenterVertically) { Box(Modifier.size(45.dp).glass(CircleShape), Alignment.Center) { Ic(R.drawable.ic_folder, 21.dp) }; Column(Modifier.weight(1f)) { Txt(x.text("title"), 15.sp, weight = FontWeight.Medium); Txt(listOf(x.text("place"), x.text("year")).filter { it.isNotEmpty() }.joinToString(" · "), 13.sp, Muted); Gap(5.dp); Mark(tr("Добавлено HealKap"), Green) } } }
            val ok = v.at("edu").bool("verified"); Txt(tr(if (ok) "Документы проверены HealKap" else "Документы ещё не проверены HealKap"), 13.sp, if (ok) Green else Muted, FontWeight.Medium, Modifier.padding(horizontal = 2.dp))
        } }
    }
    if (how) Sheet({ how = false }) { Block { SetRow(R.drawable.ic_image, tr("Фото"), right = {}) { how = false; photo() }; SetRow(R.drawable.ic_file, tr("Файл PDF"), note = tr("До 10 МБ"), last = true, right = {}) { how = false; file() } } }
    del?.let { x -> Ask(tr("Удалить этот документ?"), if (x.str("status") == "approved") tr("Он пропадёт с вашей страницы.") else "", tr("Удалить"), true, onNo = { del = null }) { Hk.act { Hk.api.del(x.text("url").removePrefix("/api")); box.reload(); Hk.say(tr("Удалено")) } } }
}

/* ---------- подписка: оплаты здесь нет, есть только пробный период ---------- */

val PLAN = mapOf("free" to "Free", "light" to "Light", "pro" to "Pro")
private val TERM = mapOf(1 to "1 месяц", 3 to "3 месяца", 6 to "6 месяцев", 12 to "1 год")
private val WHY = mapOf("trial_used" to "Пробный период уже использован", "has_plan" to "Подписку назначил HealKap", "account_inactive" to "Сначала HealKap проверит ваш аккаунт", "trial_off" to "Пробный период сейчас недоступен")

@Composable fun SubscriptionScreen() {
    val box = load("sub") { Hk.api.get("/app/subscription") }; var months by remember { mutableIntStateOf(1) }; var arm by remember { mutableStateOf("") }; var busy by remember { mutableStateOf(false) }
    // Смена подписки открывает и закрывает посты, товары и значок у имени: всё это перечитывается.
    fun run(id: String, ok: String, f: suspend () -> Unit) { if (busy) return; if (arm != id) { arm = id; return }; busy = true; Hk.act({ busy = false; arm = ""; listOf("myposts", "dir").forEach(Cache::drop); box.reload() }, WHY) { f(); Hk.say(tr(ok)) } }
    Page(tr("Подписка")) { box.Show { s -> Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        fun d(x: String?) = instant(x)?.let { dayName(it.day()) }.orEmpty()
        val t = s.at("trial"); val now = s.text("plan"); val on = t.bool("active"); val terms = s.list("plans").flatMap { it.list("prices") }.mapNotNull { it.int("months") }.distinct().sorted(); if (terms.isNotEmpty() && months !in terms) months = terms.first()
        Block { Column(Modifier.padding(18.dp, 15.dp)) { Txt(tr("Ваша подписка"), 13.sp, Muted); Txt(PLAN[now].orEmpty(), 19.sp, weight = FontWeight.Bold); Txt(if (on) tr("Пробный период до {1}", d(t.str("endsAt"))) else if (now == "free") tr("Бесплатно, без ограничения срока") else if (s.at("next") != null) tr("Действует до {1}", d(s.at("next").str("at"))) else tr("Подписку назначил HealKap"), 13.sp, Muted) } }
        if (terms.size > 1) Tabs(terms.map { tr(TERM[it].orEmpty()) }, terms.indexOf(months)) { months = terms[it] }
        Txt(if (t.bool("can")) tr("Пробный период, дней: {1}", t.text("days")) + ". " + tr("Даётся один раз, карта не нужна. Потом вернётся «Free», ваши данные сохранятся.") else (WHY[t.text("reason")]?.takeIf { !on && now == "free" }?.let { tr(it) + ". " } ?: "") + tr("Оплата пока не подключена. Когда она появится, подписку можно будет продлить здесь."), 13.sp, Muted, modifier = Modifier.padding(4.dp, 0.dp, 4.dp, 3.dp))
        s.list("plans").forEach { p -> val id = p.text("id"); val f = p.at("features"); val goods = if (f.bool("marketplace.publish")) f.int("marketplace.items") ?: 0 else 0
            Column(Modifier.fillMaxWidth().then(if (id == now) Modifier.pick(true, Card) else Modifier.glass()).padding(18.dp, 16.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) { Badge(true, id, false, 25.dp); Txt(PLAN[id].orEmpty(), 20.sp, weight = FontWeight.Bold, modifier = Modifier.weight(1f).padding(start = 9.dp)); if (id == now) Mark(tr("Сейчас"), Green) }
                p.list("prices").find { it.int("months") == months }?.let { x -> Row(Modifier.padding(top = 6.dp), Arrangement.spacedBy(5.dp), Alignment.Bottom) { Txt(money(x.num("amount") ?: 0.0, s.text("currency")), 22.sp, weight = FontWeight.Bold); Txt(tr(TERM[months].orEmpty()), 14.sp, Muted) } }
                listOfNotNull(tr("Запись на приём").takeIf { f.bool("booking") }, tr("Переписка с пациентами").takeIf { f.bool("chat.reply") }, tr("Посты в ленте").takeIf { f.bool("feed.publish") }, tr("Товары в HealMarket: до {1}", goods).takeIf { goods > 0 }, tr("Приоритет в бегущей строке").takeIf { f.bool("capsule.priority") }).forEach { x -> Row(Modifier.padding(top = 9.dp), Arrangement.spacedBy(9.dp)) { Ic(R.drawable.ic_check1, 20.dp, Green); Txt(x, 16.5.sp) } }
                if (id == now && on) { Gap(16.dp); Small(tr(if (arm == id) "Точно завершить?" else "Завершить пробный период"), Modifier.fillMaxWidth(), Red, !busy) { run(id, "Пробный период завершён") { Hk.api.post("/app/subscription/trial/end") } } }
                else if (id != now && id != "free" && (on || t.bool("can"))) { Gap(16.dp); Small(tr(if (on) (if (arm == id) "Точно перейти?" else "Перейти") else if (arm == id) "Точно начать?" else "Попробовать бесплатно"), Modifier.fillMaxWidth(), enabled = !busy) { run(id, if (on) "Подписка изменена" else "Пробный период начался") { Hk.api.post("/app/subscription/trial", obj("plan" to id)) } } }
            } }
        val past = s.list("history"); if (past.size > 1) { Title(tr("История подписки")); Block { past.forEachIndexed { i, x -> Row(Modifier.fillMaxWidth().padding(18.dp, 12.dp), Arrangement.SpaceBetween) { Txt(PLAN[x.text("plan")].orEmpty(), 16.sp, weight = FontWeight.SemiBold); Txt((if (x.str("source") == "trial") tr("Пробный период") + " " else "") + d(x.str("at")), 14.sp, Muted) }; if (i < past.lastIndex) Line() } } }
    } } }
}
