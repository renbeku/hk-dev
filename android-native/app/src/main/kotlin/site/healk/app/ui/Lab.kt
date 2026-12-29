package site.healk.app

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.serialization.json.JsonElement
import site.healk.core.*
import java.time.LocalDate

/** Анализ: как подготовиться, когда готов результат и можно ли прийти без записи. Подготовку пишет лаборатория, её не переводим. */
@Composable fun TestHints(x: JsonElement) {
    if (x.text("prep").isNotEmpty()) Txt(tr("Подготовка") + ": " + x.text("prep"), 13.sp, Muted)
    x.int("ready")?.let { Txt(if (it == 0) tr("Результат в тот же день") else tr("Результат через {1} дн.", it), 13.sp, Muted) }
    if (x.bool("walkIn")) Txt(tr("Можно прийти без записи"), 13.sp, Muted)
}
private const val MAX_TESTS = 30
@Composable private fun priceOf(x: JsonElement): String = x.num("price")?.let { v -> if (v == 0.0) tr("Бесплатно") else money(v, x.text("cur")).let { m -> if (x.bool("from")) tr("Цена от {1}", m) else m } }.orEmpty()

/** Запись на анализы: филиал и анализы, затем время. Врача нет, запись подтверждает лаборатория. [names]: что было в прошлой записи. */
@Composable fun LabSheet(d: JsonElement, names: List<String> = emptyList(), onClose: () -> Unit) {
    val id = d.text("id"); var menu by remember { mutableStateOf<JsonElement?>(null) }; var err by remember { mutableStateOf<String?>(null) }; var n by remember { mutableIntStateOf(0) }; var keep by remember { mutableStateOf(names) }
    var branch by remember { mutableStateOf("") }; var on by remember { mutableStateOf<Set<String>>(emptySet()) }; var q by remember { mutableStateOf("") }
    var time by remember { mutableStateOf(false) }; var data by remember { mutableStateOf<JsonElement?>(null) }; var day by remember { mutableIntStateOf(0) }; var at by remember { mutableStateOf<String?>(null) }; var consent by remember { mutableStateOf(false) }; var files by remember { mutableStateOf(false) }; var busy by remember { mutableStateOf(false) }
    fun fits(t: JsonElement, b: String) = t.strings("branches").let { it.isEmpty() || b in it }
    val tests = menu?.list("tests").orEmpty().filter { fits(it, branch) }; val picked = tests.filter { it.text("id") in on }
    LaunchedEffect(n) { err = null; menu = null
        try { val r = Hk.api.get("/app/labs/$id"); val best = r.list("branches").maxByOrNull { b -> r.list("tests").count { fits(it, b.text("id")) } }?.text("id").orEmpty()
            if (r.list("branches").none { it.str("id") == branch }) branch = best; on = r.list("tests").filter { it.text("name") in keep }.map { it.text("id") }.toSet(); menu = r }
        catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (e: Exception) { err = errText(e) } }
    /* Лаборатория убрала анализ или филиал, пока человек выбирал: список берём заново, остальной выбор остаётся. */
    fun changed(e: Exception): Boolean { if ((e as? HkError)?.code !in listOf("test_gone", "test_elsewhere", "branch_not_found")) return false; keep = picked.map { it.text("name") }; time = false; n++; Hk.say(tr("Лаборатория изменила список анализов. Выберите ещё раз")); return true }
    var turn by remember { mutableIntStateOf(0) }
    LaunchedEffect(time, turn) { if (!time) return@LaunchedEffect; data = null; err = null; at = null; day = 0
        try { data = Hk.api.post("/app/labs/$id/slots", obj("branchId" to branch, "tests" to picked.map { it.text("id") })) }
        catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (e: Exception) { if (!changed(e)) err = errText(e) } }
    val days = data?.list("days").orEmpty(); val slot = days.getOrNull(day)?.list("slots")?.find { it.str("at") == at }; val booked = data?.str("booked") != null
    Sheet(onClose) {
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            Avatar(d.title(), d.str("avatar"), 54.dp, true)
            Column(Modifier.weight(1f)) { Row(verticalAlignment = Alignment.CenterVertically) { Txt(d.title(), 17.sp, weight = FontWeight.Bold, lines = 1, modifier = Modifier.weight(1f, false)); Badge(d.bool("verified"), d.text("plan"), d.bool("celebrity")) }
                val sum = picked.filter { it.num("price") != null }.groupBy { it.text("cur") }.mapValues { (_, l) -> l.sumOf { it.num("price") ?: 0.0 } }.filter { it.value > 0 }.map { money(it.value, it.key) }.joinToString(" + ")
                Txt(if (picked.isEmpty()) tr("Запись на анализы") else listOf(tr("Выбрано: {1}", picked.size), if (sum.isEmpty()) "" else if (picked.any { it.bool("from") }) tr("Итого от {1}", sum) else tr("Итого") + ": " + sum).filter { it.isNotEmpty() }.joinToString(", "), 13.sp, Muted) }
            IconBtn(R.drawable.ic_close, tr("Закрыть")) { onClose() }
        }
        val places = menu?.list("branches").orEmpty()
        if (!time && menu != null && tests.size > 7) { Gap(14.dp); SearchField(q, tr("Найти анализ")) { q = it } }
        Column(Modifier.weight(1f, false).scroll()) {
            val m = menu
            if (err != null) Empty(tr("Не удалось загрузить"), err!!, action = tr("Повторить")) { if (time) turn++ else n++ }
            else if (m == null || (time && data == null)) Box(Modifier.fillMaxWidth().padding(40.dp), Alignment.Center) { Spin() }
            else if (!m.bool("booking")) Empty(tr("Запись онлайн сейчас недоступна"))
            else if (!time) {
                if (places.size > 1) { Gap(14.dp); LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) { items(places) { b -> Column(Modifier.widthIn(max = 260.dp).tap { branch = b.text("id") }.pick(branch == b.str("id"), RoundedCornerShape(28.dp)).padding(18.dp, 9.dp)) { Txt(tr(b.text("name")), 14.sp, weight = FontWeight.SemiBold, lines = 1); if (b.text("place").isNotEmpty()) Txt(b.text("place"), 12.sp, Muted, lines = 1) } } } }
                val seen = tests.filter { q.isBlank() || (it.text("name") + " " + it.text("group")).contains(q.trim(), true) }
                if (seen.isEmpty()) Empty(tr("Ничего не нашлось"))
                seen.groupBy { it.text("group") }.forEach { (g, l) -> Title(g); Block { l.forEachIndexed { i, t -> val yes = t.text("id") in on
                    Row(Modifier.fillMaxWidth().tap(role = Role.Checkbox) { if (yes) on = on - t.text("id") else if (picked.size >= MAX_TESTS) Hk.say(tr("За один раз можно выбрать до 30 анализов")) else on = on + t.text("id") }.semantics { selected = yes }.padding(16.dp, 12.dp), Arrangement.spacedBy(12.dp)) {
                        Box(Modifier.size(24.dp).clip(CircleShape).then(if (yes) Modifier.background(Blue) else Modifier.border(1.5.dp, Color(0x59FFFFFF), CircleShape)), Alignment.Center) { if (yes) Ic(R.drawable.ic_check1, 15.dp) }
                        Column(Modifier.weight(1f)) { Txt(t.text("name"), 15.sp, weight = FontWeight.SemiBold); if (t.text("note").isNotEmpty()) Txt(t.text("note"), 13.sp, Muted); TestHints(t) }
                        Txt(priceOf(t), 14.sp, weight = FontWeight.SemiBold)
                    }; if (i < l.lastIndex) Line() } } }
            } else {
                Gap(14.dp); Row(Modifier.fillMaxWidth().tap(!busy) { time = false; err = null }.glass(RoundedCornerShape(26.dp)).padding(18.dp, 11.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) { Txt(picked.joinToString(", ") { it.text("name") }, 14.sp, weight = FontWeight.SemiBold, lines = 2); if (places.size > 1) Txt(tr(places.find { it.str("id") == branch }?.text("name").orEmpty()), 12.sp, Muted, lines = 1) }
                    Txt(tr("Изменить"), 14.sp, Blue, FontWeight.SemiBold) }
                if (booked) Empty(tr("У вас уже есть запись в эту лабораторию. Сначала отмените её")) else if (days.isEmpty()) Empty(tr("Свободного времени для записи пока нет"))
                else { DayTime(days, day, at, null, { day = it; at = null }) { at = it }
                    m.at("share")?.let { ShareBlock(it, "Разрешаю лаборатории «{1}» видеть мои дату рождения, пол и город из аккаунта HealKap", consent, onClose) { x -> consent = x } }
                    if (m.bool("results")) { Gap(10.dp); Block { SwitchRow(null, tr("Разрешаю лаборатории «{1}» присылать мне результаты анализов в HealKap", d.title()), tr("Записаться можно и без этого. Отозвать можно в настройках."), files, last = true) { files = it } }; if (m.at("share") == null) Link(tr("Политика конфиденциальности"), size = 13.sp) { onClose(); Nav.go(Route.Legal("privacy")) } } }
            }
        }
        Gap(14.dp); val dt = days.getOrNull(day)?.let { LocalDate.parse(it.text("day")) }
        if (!time) Btn(tr(if (picked.isEmpty()) "Выберите анализы" else "Выбрать время"), Modifier.fillMaxWidth(), enabled = picked.isNotEmpty() && menu.bool("booking")) { on = picked.map { it.text("id") }.toSet(); data = null; time = true }
        else Btn(if (slot == null || dt == null) tr("Выберите время") else tr("Записаться на {1}, {2}", dayName(dt).replaceFirstChar { it.lowercase() }, slot.text("t")), Modifier.fillMaxWidth(), busy = busy, enabled = slot != null && !booked) {
            busy = true; val label = dayName(dt!!).replaceFirstChar { it.lowercase() } + ", " + slot.text("t")
            Hk.act({ busy = false }, mapOf("already_booked" to "У вас уже есть запись в эту лабораторию. Сначала отмените её", "patient_busy" to "На это время у вас уже есть другая запись")) {
                try {
                    Hk.api.post("/app/labs/$id/appointments", obj("branchId" to branch, "tests" to picked.map { it.text("id") }, "at" to at, "share" to if (consent) obj("clinicId" to id, "version" to Legal.version, "lang" to I18n.lang) else null, "results" to if (files && menu.bool("results")) obj("version" to Legal.version, "lang" to I18n.lang) else null))
                    Hk.say(tr("Заявка отправлена: {1}. Лаборатория её подтвердит", label)); onClose(); Cache.drop("appts"); Cache.drop("resask:$id"); Nav.go(Route.Appts)
                } catch (e: HkError) { if (!changed(e)) { turn++; throw e } }
            }
        }
    }
}
