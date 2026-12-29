package site.healk.app

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import site.healk.core.*
import site.healk.core.E2ee.ResultState.Kind.*

/* Результаты анализов у пациента, как на сайте (results.js). Файл зашифрован HKS для этого человека: открывает его и проверяет подпись лаборатории само приложение. */

class ResData(val items: List<JsonElement> = emptyList(), val labs: JsonElement? = null, val state: Map<String, E2ee.ResultState> = emptyMap(), val metas: Map<String, E2ee.Doc> = emptyMap(), val code: String = "") {
    fun of(appt: String) = items.filter { it.str("appt") == appt }
    fun ready(appt: String) = of(appt).count { it.at("stop") == null && it.at("next") == null }
    fun title(r: JsonElement) = metas[r.text("id")]?.name?.ifEmpty { null } ?: r.testNames().joinToString(", ")
}
private fun JsonElement.testNames() = list("tests").map { (it as? JsonArray)?.getOrNull(1).string() }
private fun JsonElement.sent() = instant(str("createdAt"))?.let { dayName(it.day()) }.orEmpty()
private fun JsonElement.bytes() = num("size")?.toLong() ?: 0

@Composable fun results(): Loaded<ResData> = load("results") { if (Hk.pro) ResData() else readResults() }
private suspend fun readResults(): ResData {
    val d = Hk.api.get("/app/me/results"); val items = d.list("items"); val labs = d.at("labs"); if (items.isEmpty()) return ResData()
    if (Hk.e2ee.init() != E2ee.State.READY) return ResData(items, labs, items.associate { it.text("id") to E2ee.ResultState(BAD, "e2ee_restore") })
    val st = Hk.e2ee.resultStates(items, labs).toMutableMap(); val metas = HashMap<String, E2ee.Doc>()
    withContext(Dispatchers.Default) { for (r in items) { val id = r.text("id"); if (st[id]?.kind == OK || st[id]?.kind == NEXT) try { metas[id] = Hk.e2ee.resultMeta(r) } catch (e: Exception) { st[id] = E2ee.ResultState(BAD, (e as? HkError)?.code ?: "res_forged") } } }
    return ResData(items, labs, st, metas, Hk.e2ee.resultCode())
}

private const val FORGED = "Подпись файла не подтверждена, открывать его нельзя. Сообщите об этом лаборатории"
private val WHY = mapOf(
    "res_key_changed" to "Ключ шифрования лаборатории сменился. Напишите ей и сверьте код в переписке, потом файл откроется",
    "res_key_wait" to "Лаборатория сменила ключ и ещё не подтвердила свои файлы. Загляните позже",
    "res_no_key" to "Файл зашифрован для вашего прежнего ключа. Попросите лабораторию отправить его ещё раз",
    "res_key_gone" to "Лаборатория сменила ключ, и подпись этого файла уже не проверить. Попросите отправить его ещё раз",
    "e2ee_restore" to "Сначала откройте ключ переписки на этом устройстве", "res_forged" to FORGED,
    "res_stopped" to "Лаборатория отозвала этот файл",
)
@Composable private fun note(r: JsonElement, s: E2ee.ResultState?): String = when (s?.kind) {
    null -> tr("Проверяем…"); OK -> ""; NEXT -> tr("Заменён, лаборатория прислала исправленный файл")
    STOP -> when (r.at("stop").str("reason")) { "person" -> tr("Лаборатория отозвала файл: это файл другого человека"); "error" -> tr("Лаборатория отозвала файл: в результате была ошибка"); else -> tr("Лаборатория отозвала файл: причину уточните в лаборатории") }
    BAD -> tr(WHY[s.code] ?: FORGED)
}
private suspend fun openResult(d: ResData, r: JsonElement): Pair<E2ee.Doc, ByteArray> { val raw = Hk.api.download("/app/me/results/${r.text("id")}/file"); return Hk.e2ee.openResult(r, d.labs, raw) }
/** Имя вместе с расширением: по нему телефон понимает, чем открыть файл. */
private fun E2ee.Doc.fileName(): String {
    val n = name.replace(Regex("[\\\\/:*?\"<>|\\u0000-\\u001f]"), " ").trim().ifEmpty { "result" }; val x = mapOf("application/pdf" to ".pdf", "image/jpeg" to ".jpg", "image/png" to ".png")[mime] ?: return n
    return if (n.endsWith(x, true) || (x == ".jpg" && n.endsWith(".jpeg", true))) n else n + x
}
/** Сохранить файл туда, куда выберет человек. */
@Composable private fun saver(): (String, ByteArray) -> Unit {
    var data by remember { mutableStateOf<ByteArray?>(null) }
    val l = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) { u ->
        val b = data; data = null; if (u != null && b != null) Hk.act { withContext(Dispatchers.IO) { Hk.ctx.contentResolver.openOutputStream(u)?.use { it.write(b) } ?: throw HkError("bad_media") }; Hk.say(tr("Файл сохранён")) } }
    return { name, b -> data = b; l.launch(name) }
}

@Composable fun ResultsScreen(appt: String?) {
    val box = results(); val appts = load("appts") { Hk.api.get("/app/appointments").items() }; val a = appts.value?.find { appt != null && it.str("id") == appt }
    var del by remember { mutableStateOf<JsonElement?>(null) }; var send by remember { mutableStateOf<Pair<E2ee.Doc, ByteArray>?>(null) }; var busy by remember { mutableStateOf("") }; val save = saver()
    fun run(r: JsonElement, key: String, f: (E2ee.Doc, ByteArray) -> Unit) { busy = r.text("id") + key; Hk.act({ busy = "" }, WHY) { try { val (m, b) = openResult(box.value ?: return@act, r); f(m, b) } catch (e: HkError) { if (!e.net) box.reload(); throw e } } }
    Page(tr("Результаты")) { box.Show { d -> val l = if (appt == null) d.items else d.of(appt)
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            if (a != null) Block { Column(Modifier.padding(16.dp)) { Txt(a.at("doctor").text("name"), 16.sp, weight = FontWeight.SemiBold); Txt(tr("Лаборатория"), 13.sp, Muted); val day = runCatching { java.time.LocalDate.parse(a.text("day")) }.getOrNull(); Txt((day?.let { dayName(it) + ", " } ?: "") + a.text("t"), 14.sp, modifier = Modifier.padding(top = 8.dp)) } }
            if (l.isEmpty()) Empty(tr("Результатов пока нет"), tr("Когда лаборатория пришлёт файл, он появится здесь"))
            l.forEach { r -> val id = r.text("id"); val s = d.state[id]; val m = d.metas[id]; val live = s?.kind == OK || s?.kind == NEXT; val why = note(r, s)
                Block(Modifier.alpha(if (s?.kind == NEXT || s?.kind == STOP) .7f else 1f)) { Column(Modifier.padding(16.dp)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) { FileMark(); Column(Modifier.weight(1f)) {
                        Txt(d.title(r), 15.5.sp, weight = FontWeight.SemiBold); if (m != null) Txt(r.testNames().joinToString(", "), 13.sp, Muted); Txt(tr("Отправлен {1}, {2}", r.sent().replaceFirstChar { it.lowercase() }, fileSize(r.bytes())), 13.sp, Muted) } }
                    if (why.isNotEmpty()) Txt(why, 13.5.sp, if (s?.kind == BAD) White else Muted, modifier = Modifier.padding(top = 10.dp))
                    Gap(12.dp); Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (live && m != null) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Btn(tr("Открыть"), Modifier.weight(1f), Kind.GLASS, busy == id + "o", busy.isEmpty() || busy == id + "o", height = 42.dp) { run(r, "o") { x, b -> if (x.mime.startsWith("image/")) Nav.go(Route.Photo(null, b)) else openFile(b, x.fileName(), x.mime) } }
                            Btn(tr("Скачать"), Modifier.weight(1f), Kind.GLASS, busy == id + "s", busy.isEmpty() || busy == id + "s", height = 42.dp) { run(r, "s") { x, b -> save(x.fileName(), b) } } }
                        if (s?.kind == OK && m != null) Btn(tr("Отправить врачу"), Modifier.fillMaxWidth(), busy = busy == id + "d", enabled = busy.isEmpty() || busy == id + "d", height = 42.dp) { run(r, "d") { x, b -> send = x to b } }
                        if (s?.code == "res_key_changed" && !d.labs.at(r.text("lab")).bool("gone")) Btn(tr("Написать в лабораторию"), Modifier.fillMaxWidth(), height = 42.dp) { Access.gate { Hk.act { Nav.go(Route.Room(Hk.chats.start(r.text("lab")))) } } }
                        Btn(tr("Удалить"), Modifier.fillMaxWidth(), Kind.RED, height = 42.dp) { del = r }
                    }
                } }
            }
            // Чего ещё ждать: анализы записи, которых нет ни в одном действующем файле.
            val got = l.filter { it.at("stop") == null }.flatMap { it.testNames() }.toSet()
            if (a != null && l.isNotEmpty()) a.list("tests").filter { it.text("name") !in got }.forEach { t -> Block { Row(Modifier.padding(16.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) { FileMark(R.drawable.ic_calendar); Column(Modifier.weight(1f)) {
                Txt(t.text("name"), 15.sp, weight = FontWeight.SemiBold); val on = t.int("ready")?.let { n -> instant(a.str("at"))?.day()?.plusDays(n.toLong()) }; Txt(if (on == null) tr("Ещё не готов") else tr("Ещё не готов, ждите {1}", dayName(on).replaceFirstChar { it.lowercase() }), 13.sp, Muted) } } } }
            if (l.isNotEmpty()) Column(Modifier.fillMaxWidth().padding(10.dp, 4.dp), Arrangement.spacedBy(8.dp)) {
                Txt(tr("Файл зашифрован HKS: его открываете только вы и лаборатория, она хранит свою копию 12 месяцев."), 13.sp, Muted, align = TextAlign.Center, modifier = Modifier.fillMaxWidth())
                Txt(tr("Результат не диагноз, обсудите его с врачом."), 13.sp, Muted, align = TextAlign.Center, modifier = Modifier.fillMaxWidth())
                if (d.code.isNotEmpty()) { Txt(tr("Если лаборатория спросит код, назовите его:"), 13.sp, Muted, align = TextAlign.Center, modifier = Modifier.fillMaxWidth()); Txt(d.code, 15.sp, weight = FontWeight.SemiBold, align = TextAlign.Center, modifier = Modifier.fillMaxWidth()) } }
        } }
    }
    del?.let { r -> Ask(tr("Удалить файл?"), box.value?.title(r).orEmpty(), tr("Удалить"), true, onNo = { del = null }) { Hk.act { Hk.api.del("/app/me/results/" + r.text("id")); box.reload(); Hk.say(tr("Файл удалён")) } } }
    send?.let { (m, b) -> ToDoctor(m, b) { send = null } }
}
@Composable private fun FileMark(ic: Int = R.drawable.ic_file) = Box(Modifier.size(46.dp).glass(RoundedCornerShape(15.dp)), Alignment.Center) { Ic(ic, 22.dp, Blue) }

/** Кому отправить: врачи из переписок, записей и избранного. */
@Composable private fun ToDoctor(m: E2ee.Doc, bytes: ByteArray, onClose: () -> Unit) = Sheet(onClose) {
    val chats by Hk.chats.list.collectAsState(); val dir = load("dir") { directory() }; val appts = load("appts") { Hk.api.get("/app/appointments").items() }; var to by remember { mutableStateOf("") }; var busy by remember { mutableStateOf(false) }
    val shut = chats.orEmpty().filter { it.blocked }.map { it.peer }; val ids = (chats.orEmpty().filter { !it.request && !it.pending }.map { it.peer } + appts.value.orEmpty().filter { !it.bool("lab") }.map { it.at("doctor").text("id") } + Favs.ids).distinct() - shut.toSet()
    val l = ids.mapNotNull { id -> dir.value?.find { it.str("id") == id } }.filter { !it.bool("demo") }
    LaunchedEffect(Unit) { runCatching { Hk.chats.refresh() } }
    Txt(tr("Отправить врачу"), 19.sp, weight = FontWeight.Bold); Gap(8.dp)
    if (dir.value == null) Box(Modifier.fillMaxWidth().padding(30.dp), Alignment.Center) { Spin() }
    else if (l.isEmpty()) Empty(tr("Сначала начните переписку с врачом, потом отправьте файл"))
    else { LazyColumn(Modifier.weight(1f, false)) { items(l, { it.text("id") }) { d -> val on = to == d.text("id"); Row(Modifier.fillMaxWidth().tap { to = d.text("id") }.padding(vertical = 7.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            Avatar(d.title(), d.str("avatar"), 44.dp, true); Column(Modifier.weight(1f)) { Txt(d.title(), 15.5.sp, lines = 1); Txt(about(d), 12.5.sp, Muted, lines = 1) }; Box(Modifier.size(24.dp).pick(on, CircleShape), Alignment.Center) { if (on) Ic(R.drawable.ic_check1, 13.dp, Blue) } } } }
        Gap(12.dp); Btn(tr("Отправить"), Modifier.fillMaxWidth(), busy = busy, enabled = to.isNotEmpty()) { Access.gate { busy = true; Hk.act({ busy = false }) {
            val id = Hk.chats.start(to); Hk.chats.open(id); val pic = m.mime.startsWith("image/"); Hk.chats.send(if (pic) "photo" else "doc", bytes = if (pic) shrink(bytes) else bytes, mime = if (pic) "image/jpeg" else m.mime, name = if (pic) "photo.jpg" else m.fileName()); onClose(); Nav.go(Route.Room(id)) } } } }
}

/* ---------- «Мои записи», «Мои документы», разрешение ---------- */

/** Строка под записью в лабораторию: открыть результаты или разрешить их присылать. */
@Composable fun ResultButton(a: JsonElement, res: ResData?) {
    if (Hk.pro || !a.bool("lab") || a.str("status") == "cancelled" || a.bool("wait") || res == null) return
    val id = a.text("id"); val lab = a.at("doctor").text("id"); val n = res.ready(id)
    if (res.of(id).isNotEmpty()) { Gap(12.dp); Btn(if (n > 0) tr("Результаты: {1}", n) else tr("Результаты"), Modifier.fillMaxWidth(), height = 42.dp) { Nav.go(Route.Results(id)) }; return }
    val ask = load("resask:$lab") { Hk.api.get("/app/me/result-access/$lab") }; var open by remember { mutableStateOf(false) }; var busy by remember { mutableStateOf(false) }
    if (ask.value.bool("ask")) { Gap(12.dp); Btn(tr("Разрешить присылать результаты"), Modifier.fillMaxWidth(), Kind.GLASS, height = 42.dp) { open = true } }
    if (open) Sheet({ open = false }) {
        Txt(tr("Результаты анализов"), 19.sp, weight = FontWeight.Bold); Gap(10.dp)
        Txt(tr("Лаборатория будет присылать файлы с вашими результатами в HealKap. Отозвать разрешение можно в разделе «Конфиденциальность»."), 14.sp, Muted); Gap(8.dp)
        Txt(tr("Файл зашифрован HKS: его открываете только вы и лаборатория, она хранит свою копию 12 месяцев."), 14.sp, Muted)
        Link(tr("Политика конфиденциальности"), size = 13.sp) { open = false; Nav.go(Route.Legal("privacy")) }; Gap(8.dp)
        Btn(tr("Разрешить"), Modifier.fillMaxWidth(), busy = busy) { busy = true; Hk.act({ busy = false }, mapOf("results_off" to "Результаты анализов сейчас недоступны")) { Hk.api.put("/app/me/result-access/$lab", obj("version" to Legal.version, "lang" to I18n.lang)); open = false; ask.reload(); Cache.drop("privacy"); Hk.say(tr("Разрешение сохранено")) } }
    }
}

/** Файл из лаборатории в «Моих документах». */
@Composable fun ResultRow(d: ResData, r: JsonElement) = Row(Modifier.fillMaxWidth().tap { Nav.go(Route.Results(r.str("appt"))) }.glass(RoundedCornerShape(24.dp)).padding(12.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
    FileMark(); Column(Modifier.weight(1f)) { Txt(d.title(r), 15.sp, weight = FontWeight.Medium, lines = 1); Txt(tr("Анализы") + " · " + r.sent() + " · " + fileSize(r.bytes()), 12.5.sp, Muted, lines = 1) }; Ic(R.drawable.ic_chev, 18.dp, Muted) }

/** Лаборатории, которым разрешено присылать результаты: в «Конфиденциальности» разрешение можно отозвать. */
@Composable fun ResultAccess(l: List<JsonElement>, onChange: () -> Unit) {
    var off by remember { mutableStateOf<JsonElement?>(null) }; if (l.isEmpty() && off == null) return
    Title(tr("Результаты анализов")); Block { l.forEachIndexed { i, c -> SetRow(null, c.text("name"), note = tr("Может присылать вам результаты"), last = i == l.lastIndex, right = { Link(tr("Отозвать"), color = Red) { off = c } }) } }
    off?.let { c -> Ask(tr("Отозвать разрешение"), tr("Лаборатория «{1}» больше не сможет присылать вам результаты анализов. Файлы, которые уже пришли, останутся у вас.", c.text("name")), tr("Отозвать"), true, onNo = { off = null }) { Hk.act({ onChange() }) { Hk.api.del("/app/me/result-access/" + c.text("id")); Cache.drop("resask:" + c.text("id")); Hk.say(tr("Разрешение отозвано")) } } }
}
