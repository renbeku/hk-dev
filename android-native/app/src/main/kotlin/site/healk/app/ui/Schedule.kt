package site.healk.app

import android.app.TimePickerDialog
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import site.healk.core.*

/* «Мой график» врача: те же календарь, прошедшие приёмы и правила, что в schedule.js сайта. Всё хранится на сервере. */

private val WEEK = listOf("Воскресенье", "Понедельник", "Вторник", "Среда", "Четверг", "Пятница", "Суббота")
private val SLOT = mapOf("free" to "Свободно", "booked" to "Запись", "closed" to "Закрыто", "past" to "Прошло", "busy" to "Занято", "full" to "Лимит дня", "later" to "Запись ещё не открыта")
private val WRONG = mapOf("bad_schedule" to "Проверьте время: начало раньше конца, промежутки не пересекаются", "slot_unavailable" to "Это время уже занято. Выберите другое", "bad_day" to "Этот день уже прошёл", "clinic_schedule" to "Часы приёма задаёт медцентр. Чтобы изменить их, напишите администратору.")

private fun day(s: String): LocalDate = LocalDate.parse(s)
private fun dayMonth(d: LocalDate): String = DateTimeFormatter.ofPattern("d MMMM", I18n.locale).format(d)
private fun dayTitle(s: String): String = day(s).let { tr(WEEK[it.dayOfWeek.value % 7]) + ", " + dayMonth(it) }
private fun JsonElement.range(i: Int = 0): Pair<String, String> = items().let { (it[0] as JsonPrimitive).content to (it[1] as JsonPrimitive).content }
private fun spot(vararg s: String) = s.filter { it.isNotEmpty() }.joinToString(", ")
@Composable private fun Hint(s: String) = Txt(s, 13.sp, Muted, FontWeight.Medium, Modifier.padding(2.dp, 10.dp, 2.dp, 0.dp))
@Composable private fun Head(s: String) = Txt(s, 13.sp, Muted, FontWeight.Medium, Modifier.padding(2.dp, 20.dp, 2.dp, 10.dp))

suspend fun calendar(): JsonElement = Hk.api.get("/app/schedule/calendar?days=21")
fun bookedAhead(cal: JsonElement?): Int = cal.list("days").sumOf { d -> d.list("slots").count { it.str("status") == "booked" } }

@Composable fun ScheduleScreen() {
    val box = load("cal") { calendar() }; val cal = box.value; val managed = cal.bool("managed"); var seg by remember { mutableIntStateOf(0) }
    Page(tr("Мой график")) {
        val tabs = listOf(tr("Календарь"), tr("Прошедшие")) + if (cal != null && !managed) listOf(tr("Правила")) else emptyList()
        Tabs(tabs, seg) { seg = it }; Gap(16.dp)
        when (seg) { 0 -> box.Show { CalendarTab(it) { box.reload() } }; 1 -> PastTab(); else -> RulesTab { box.reload() } }
    }
}

@Composable private fun CalendarTab(cal: JsonElement, reload: () -> Unit) {
    val managed = cal.bool("managed"); val clinics = cal.list("clinics"); val days = cal.list("days"); if (days.isEmpty()) return
    var at by remember { mutableIntStateOf(0) }; var only by remember { mutableStateOf("") }; var hours by remember { mutableStateOf(false) }; var open by remember { mutableStateOf<String?>(null) }; var asking by remember { mutableStateOf(false) }; var sure by remember { mutableStateOf(false) }; var busy by remember { mutableStateOf(false) }
    val d = days[at.coerceIn(days.indices)]; val off = d.bool("off"); val own = d.at("special")?.takeIf { !it.bool("off") }?.list("ranges").orEmpty()
    fun run(ok: String, f: suspend () -> Unit) { if (busy) return; busy = true; Hk.act({ busy = false; reload() }, WRONG) { f(); sure = false; Hk.say(tr(ok)) } }
    fun here(s: JsonElement) = only.isEmpty() || (if (only == "own") s.str("clinic") == null else s.str("clinic") == only)
    fun where(s: JsonElement) = spot(clinics.find { it.str("id") == s.str("clinic") }.text("name"), s.text("place"), s.text("room"))
    fun find(iso: String) = instant(iso).let { i -> days.firstNotNullOfOrNull { x -> x.list("slots").find { instant(it.str("at")) == i }?.let { dayMonth(day(x.text("day"))) + ", " + it.text("t") } } ?: i?.let { dayMonth(it.day()) + ", " + clock(it) }.orEmpty() }

    if (cal.str("booking") == "false") Hint(tr("Пациенты сейчас не могут записаться: запись на приём недоступна на вашем тарифе или отключена HealKap"))
    if (cal.str("connected") == "false") Hint(tr("Пациенты записываются к врачу только через медцентр. Укажите место работы на своей странице, и запись откроется."))
    if (managed) Hint(tr("Часы приёма задаёт медцентр. Чтобы изменить их, напишите администратору."))
    if (clinics.size + (if (managed) 0 else 1) >= 2) { Gap(12.dp); Box(Modifier.wide(23.dp)) { Chips(listOf("" to tr("Все")) + clinics.map { it.text("id") to it.text("name") } + if (managed) emptyList() else listOf("own" to tr("Личный график")), only, PaddingValues(horizontal = 23.dp)) { only = it; open = null; asking = false } } }

    val strip = rememberLazyListState()
    LazyRow(Modifier.wide(23.dp).padding(top = if (managed || clinics.isNotEmpty()) 14.dp else 0.dp), strip, PaddingValues(horizontal = 23.dp), horizontalArrangement = Arrangement.spacedBy(9.dp)) { items(days.size) { i -> val x = days[i]; val dt = day(x.text("day")); val n = x.list("slots").count { it.str("status") == "booked" && here(it) }
        Box {
            Column(Modifier.size(65.dp).tap(label = dayTitle(x.text("day"))) { at = i; hours = false; open = null; asking = false; sure = false }.then(if (i == at) Modifier.pick(true, CircleShape) else Modifier.glass(CircleShape)), Arrangement.Center, Alignment.CenterHorizontally) {
                Txt(weekday(dt), 12.sp, if (i == at) White else Muted, FontWeight.Medium); androidx.compose.material3.Text("${dt.dayOfMonth}", color = if (x.bool("off")) Muted else White, fontSize = 20.sp, lineHeight = 23.sp, fontWeight = FontWeight.Bold, textDecoration = if (x.bool("off")) TextDecoration.LineThrough else null) }
            if (n > 0) Count(n, Modifier.align(Alignment.TopEnd))
        } } }

    Gap(14.dp); Block { Column(Modifier.padding(16.dp)) {
        Txt(dayTitle(d.text("day")), 17.sp, weight = FontWeight.Bold)
        Txt(if (off) tr("Выходной") else if (own.isNotEmpty()) tr("Особые часы:") + " " + own.joinToString(", ") { r -> r.range().let { tr("с {1} до {2}", it.first, it.second) } } else tr(if (managed) "По сменам медцентра" else "По обычному графику"), 13.sp, Muted, FontWeight.Medium, Modifier.padding(top = 1.dp))
        if (!managed) Flow(Modifier.padding(top = 14.dp)) {
            val path = "/app/schedule/days/" + d.text("day")
            Row(Modifier.height(43.dp).tap(label = tr("Выходной")) { hours = false
                run(if (off) "День снова рабочий" else "День отмечен выходным") { if (!off) Hk.api.put(path, obj("off" to true)) else if (d.at("special") != null) Hk.api.post("$path/reset") else Hk.api.put(path, obj("off" to false, "ranges" to listOf(listOf("09:00", "18:00")))) } }.glass(Pill).padding(start = 15.dp, end = 6.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) { Txt(tr("Выходной"), 14.sp, weight = FontWeight.Medium); Switch(off) }
            Small(tr(if (own.isNotEmpty()) "Изменить часы" else "Другие часы"), color = White) { hours = !hours }
            if (d.at("special") != null) Small(tr("Как обычно"), color = White) { hours = false; run("День по обычному графику") { Hk.api.post("$path/reset") } }
            if (hours) { val now = own.firstOrNull()?.range() ?: cal.at("rules").at("week")?.list(d.text("dow"))?.firstOrNull()?.range() ?: ("09:00" to "18:00"); var a by remember(at) { mutableStateOf(now.first) }; var b by remember(at) { mutableStateOf(now.second) }
                Column(Modifier.fillMaxWidth()) { Times(a, b, { a = it }, { b = it }); Gap(10.dp); Small(tr("Сохранить часы"), Modifier.fillMaxWidth()) { if (a >= b) Hk.say(tr("Время начала должно быть раньше конца")) else { hours = false; run("Часы на этот день сохранены") { Hk.api.put(path, obj("off" to false, "ranges" to listOf(listOf(a, b)))) } } } } }
        }
        val all = d.list("slots").filter(::here); val slots = all.filter { it.str("status") != "past" }
        all.filter { it.str("clinic") != null }.distinctBy(::where).filter { where(it).isNotEmpty() }.forEach { s -> Row(Modifier.padding(top = 8.dp), Arrangement.spacedBy(10.dp)) { Txt(s.text("t"), 13.sp, weight = FontWeight.SemiBold); Txt(where(s), 13.sp, Muted, FontWeight.Medium) } }
        if (slots.isEmpty()) Hint(tr(if (off) "В этот день приёма нет." else "Нет окон приёма в этот день."))
        else {
            if (slots.any { it.str("clinic") == null && it.str("status") != "booked" }) Hint(tr("Нажмите на свободное окно, чтобы закрыть его для записи. Нажмите ещё раз, и оно откроется."))
            Gap(12.dp); Slots(slots, { s -> val st = s.text("status"); st == "booked" || (s.str("clinic") == null && st in listOf("free", "closed", "full")) }, { s -> if (s.str("status") == "booked") s.at("appt").text("patient").split(' ').take(2).joinToString(" ") else tr(SLOT[s.text("status")].orEmpty()) }) { s ->
                if (s.str("status") == "booked") { open = s.at("appt").text("id"); asking = false; sure = false } else { val close = s.str("status") != "closed"; run(if (close) "Окно закрыто для записи" else "Окно открыто для записи") { Hk.api.post("/app/schedule/blocks", obj("at" to s.text("at"), "on" to close)) } }
            }
        }
    } }

    val booked = d.list("slots").filter { it.str("status") == "booked" && here(it) }
    if (booked.isNotEmpty()) Head(tr("Записи на этот день"))
    booked.forEach { s -> val a = s.at("appt")!!; val id = a.text("id"); val clinic = s.str("clinic"); val ask = a.str("ask")
        Block(Modifier.padding(bottom = 10.dp)) { Column(Modifier.padding(16.dp)) {
            Row(Modifier.fillMaxWidth().tap { open = if (open == id) null else id; asking = false; sure = false }, Arrangement.spacedBy(14.dp)) { Txt(s.text("t"), 17.sp, weight = FontWeight.Bold); Column(Modifier.weight(1f)) {
                Txt(a.text("patient"), 15.sp, weight = FontWeight.SemiBold); Txt(service(a.text("service")) + " · " + tr("{1} мин", a.text("minutes")), 13.sp, Muted); if (clinic != null) Txt(where(s), 13.sp, Muted)
                Txt(tr(if (a.bool("wait")) "Ожидает подтверждения" else "Подтверждена"), 13.sp, if (a.bool("wait")) Blue else Green, FontWeight.Medium); if (ask != null) Txt(tr("Вы просили перенести: {1}", find(ask)), 13.sp, Muted) } }
            if (open == id && (instant(s.str("at")) ?: Instant.MIN) > Instant.now()) {
                Flow(Modifier.padding(top = 14.dp)) {
                    if (clinic != null) if (ask != null) Small(tr("Отозвать просьбу"), color = White) { run("Просьба отозвана") { Hk.api.post("/app/appointments/$id/ask-move/cancel") } } else Small(tr("Попросить перенести"), color = if (asking) Blue else White) { asking = !asking }
                    Small(tr(if (sure) "Точно отменить?" else "Отменить запись"), color = Red) { if (!sure) sure = true else run("Запись отменена") { Hk.api.post("/app/appointments/$id/cancel"); open = null } }
                }
                if (asking && clinic != null && ask == null) AskMove(days, s, cal.at("rules").int("slot") ?: 30, at) { x -> run("Просьба отправлена администратору") { Hk.api.post("/app/appointments/$id/ask-move", obj("at" to x)); asking = false } }
            }
        } }
    }
}

private fun service(s: String): String = if (s.isEmpty()) tr("Приём") else if (s.startsWith("Консультация: ")) tr("Консультация") + ": " + tr(s.substringAfter(": ").replaceFirstChar { it.uppercase() }).replaceFirstChar { it.lowercase() } else tr(s)

/** Время в медцентре задают смены: врач предлагает свободное окно того же медцентра, переносит администратор. */
@Composable private fun AskMove(days: List<JsonElement>, s: JsonElement, slot: Int, now: Int, onPick: (String) -> Unit) {
    val minutes = Duration.ofMinutes((s.at("appt").int("minutes") ?: slot).toLong()); val step = Duration.ofMinutes((s.int("step") ?: slot).toLong()); val start = instant(s.str("at"))!!
    val map = days.flatMap { it.list("slots") }.associateBy { instant(it.str("at")) }
    // Приём должен поместиться целиком: свободны и следующие окна этой же смены. Своё прежнее время не мешает.
    fun fits(x: JsonElement): Boolean { var t = instant(x.str("at"))!!; if (t == start) return false; val end = t + minutes
        while (t < end) { val y = map[t] ?: return false; val mine = t == start || (y.str("status") == "busy" && t > start && t < start + minutes); if (y.str("place") != x.str("place") || y.str("clinic") != s.str("clinic") || !(y.str("status") == "free" || mine)) return false; t += step }; return true }
    val free = days.mapIndexed { i, d -> Triple(i, d, d.list("slots").filter { it.str("status") == "free" && it.str("clinic") == s.str("clinic") && fits(it) }) }.filter { it.third.isNotEmpty() }
    if (free.isEmpty()) { Hint(tr("Нет свободных окон")); return }
    var pick by remember { mutableIntStateOf(now) }; val cur = free.find { it.first == pick } ?: free.first(); val many = free.flatMap { it.third }.map { it.text("place") }.distinct().size > 1
    Hint(tr("Выберите новое время. Запись перенесёт администратор медцентра")); Gap(10.dp)
    Chips(free.map { "${it.first}" to dayMonth(day(it.second.text("day"))) }, "${cur.first}", PaddingValues()) { pick = it.toInt() }; Gap(10.dp)
    Slots(cur.third, { true }, { if (many) it.text("place").substringBefore(',') else tr("Свободно") }) { onPick(it.text("at")) }
}

@Composable private fun Slots(all: List<JsonElement>, can: (JsonElement) -> Boolean, sub: (JsonElement) -> String, onPick: (JsonElement) -> Unit) = Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { all.chunked(3).forEach { r -> Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
    r.forEach { s -> val st = s.text("status"); val ok = can(s)
        Column(Modifier.weight(1f).height(56.dp).alpha(if (ok || st == "booked") 1f else .6f).tap(ok) { onPick(s) }.then(if (st == "booked") Modifier.pick(true, RoundedCornerShape(18.dp)) else Modifier.glass(RoundedCornerShape(18.dp))).padding(horizontal = 6.dp), Arrangement.Center, Alignment.CenterHorizontally) {
            Txt(s.text("t"), 16.sp, if (st == "closed") Muted else White, FontWeight.Bold); Txt(sub(s), 11.5.sp, if (st == "free") Green else if (st == "full") Blue else if (st == "booked") White else Muted, FontWeight.Medium, lines = 1) } }
    repeat(3 - r.size) { Spacer(Modifier.weight(1f)) }
} } }

@Composable private fun Times(a: String, b: String, onA: (String) -> Unit, onB: (String) -> Unit) = Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) { Clock(a, onA); Box(Modifier.size(12.dp, 1.5.dp).background(Muted)); Clock(b, onB) }
/** Время выбирают в часах телефона, как и на сайте. */
@Composable private fun RowScope.Clock(v: String, onChange: (String) -> Unit) { val ctx = LocalContext.current
    Box(Modifier.weight(1f).height(41.dp).tap { TimePickerDialog(ctx, { _, h, m -> onChange("%02d:%02d".format(h, m)) }, v.take(2).toInt(), v.takeLast(2).toInt(), true).show() }.glass(Pill), Alignment.Center) { Txt(v, 17.sp, weight = FontWeight.SemiBold) } }

@Composable private fun PastTab() {
    val box = load("past") { Hk.api.get("/app/schedule/past") }; var more by remember(box.value) { mutableStateOf(emptyList<JsonElement>()) }; var next by remember(box.value) { mutableStateOf(box.value.bool("more")) }; var busy by remember { mutableStateOf(false) }
    box.Show { v -> val all = v.list("items") + more
        if (all.isEmpty()) Nothing(tr("Прошедших приёмов нет")) else Column { all.forEachIndexed { i, a ->
            if (i == 0 || all[i - 1].str("day") != a.str("day")) Head(dayTitle(a.text("day"))) else Gap(10.dp)
            Block { Row(Modifier.padding(16.dp), Arrangement.spacedBy(14.dp)) { Txt(a.text("t"), 17.sp, weight = FontWeight.Bold); Column(Modifier.weight(1f)) { Txt(a.text("patient"), 15.sp, weight = FontWeight.SemiBold); Txt(service(a.text("service")) + " · " + tr("{1} мин", a.text("minutes")), 13.sp, Muted); spot(a.text("clinic"), a.text("place"), a.text("room")).let { if (it.isNotEmpty()) Txt(it, 13.sp, Muted) }; if (a.bool("missed")) Txt(tr("Пациент не пришёл"), 13.sp, Red) } } }
        }
            if (next) { Gap(14.dp); Btn(tr("Показать ещё"), Modifier.fillMaxWidth(), Kind.GLASS, busy = busy) { busy = true; Hk.act({ busy = false }) { val r = Hk.api.get("/app/schedule/past?before=" + android.net.Uri.encode(all.last().text("at"))); more = more + r.list("items"); next = r.bool("more") } } } }
    }
}

@Composable private fun RulesTab(onSaved: () -> Unit) = load("rules") { Hk.api.get("/app/schedule").at("rules")!! }.Show { r ->
    fun num(k: String) = r.int(k) ?: 0
    var slot by remember(r) { mutableIntStateOf(num("slot")) }; var horizon by remember(r) { mutableIntStateOf(num("horizon")) }; var notice by remember(r) { mutableIntStateOf(num("notice")) }; var max by remember(r) { mutableIntStateOf(num("maxPerDay")) }; var busy by remember { mutableStateOf(false) }
    val week = remember(r) { mutableStateMapOf<Int, Triple<Boolean, String, String>>().apply { for (d in 0..6) { val x = r.at("week")?.list("$d")?.firstOrNull()?.range(); put(d, Triple(x != null, x?.first ?: "09:00", x?.second ?: "18:00")) }; val b = r.list("breaks").firstOrNull()?.range(); put(7, Triple(b != null, b?.first ?: "13:00", b?.second ?: "14:00")) } }
    @Composable fun Choose(t: String, now: Int, all: List<Int>, word: (Int) -> String, set: (Int) -> Unit) = PickField(tr(t), "$now", (all + now).distinct().sorted().map { "$it" to word(it) }) { set(it.toInt()) }
    @Composable fun Hours(d: Int, title: String, last: Boolean) { val (on, a, b) = week[d]!!
        Column(Modifier.padding(horizontal = 20.dp, vertical = 11.dp)) { Row(Modifier.fillMaxWidth().tap(label = title) { week[d] = Triple(!on, a, b) }, Arrangement.spacedBy(10.dp), Alignment.CenterVertically) { Switch(on); Txt(title, 15.sp, weight = FontWeight.Medium) }; if (on) { Gap(12.dp); Times(a, b, { week[d] = Triple(true, it, b) }, { week[d] = Triple(true, a, it) }) } }; if (!last) Line() }
    Column {
        Txt(tr("Приём"), 13.sp, Muted, FontWeight.Medium, Modifier.padding(2.dp, 4.dp, 2.dp, 10.dp)); Block {
            Choose("Длительность приёма", slot, listOf(15, 20, 30, 40, 45, 60, 90), { tr("{1} мин", it) }) { slot = it }; Line(); Choose("Запись открыта вперёд на", horizon, listOf(7, 14, 30, 60, 90), { tr("{1} дн.", it) }) { horizon = it }; Line()
            Choose("Записаться можно не позже чем за", notice, listOf(0, 1, 2, 3, 6, 12, 24), { if (it == 0) tr("в любое время") else tr("{1} ч до приёма", it) }) { notice = it }; Line(); Choose("Записей в день не больше", max, listOf(0, 4, 6, 8, 10, 12, 16, 20), { if (it == 0) tr("без ограничения") else "$it" }) { max = it }
        }
        Head(tr("Рабочие дни и часы")); Block { listOf(1, 2, 3, 4, 5, 6, 0).forEach { Hours(it, tr(WEEK[it]), it == 0) } }
        Head(tr("Перерыв")); Block { Hours(7, tr("Перерыв каждый день"), true) }
        Gap(18.dp); Btn(tr("Сохранить правила"), Modifier.fillMaxWidth(), busy = busy) {
            val bad = (listOf(1, 2, 3, 4, 5, 6, 0, 7)).find { week[it]!!.let { (on, a, b) -> on && a >= b } }
            if (bad != null) Hk.say(tr(if (bad == 7) "Перерыв" else WEEK[bad]) + ": " + tr("время начала должно быть раньше конца")) else { busy = true; Hk.act({ busy = false }, WRONG) {
                fun one(d: Int) = week[d]!!.let { (on, a, b) -> if (on) listOf(listOf(a, b)) else emptyList() }
                Cache.put("rules", Hk.api.put("/app/schedule/rules", obj("rules" to obj("slot" to slot, "horizon" to horizon, "notice" to notice, "maxPerDay" to max, "week" to obj(*(0..6).map { "$it" to one(it) }.toTypedArray()), "breaks" to one(7)))).at("rules")!!); Hk.say(tr("Правила графика сохранены")); onSaved() } }
        }
        Hint(tr("Пациенты видят только свободные окна по этим правилам. Уже сделанные записи сохраняются, даже если правила изменятся."))
    }
}
