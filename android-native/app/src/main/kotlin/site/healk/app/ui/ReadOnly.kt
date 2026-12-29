package site.healk.app

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.time.LocalDate
import kotlinx.serialization.json.JsonElement
import site.healk.core.*

/* Режим чтения, readonly.js сайта: новый аккаунт смотрит всё, но пишет, звонит, записывается и покупает только после того, как открыт.
   Почему закрыт, говорит сервер (/app/me, поле access), он же и запрещает: ответ 403 read_only. Поля нет: аккаунт открыт, ничего не показываем. */

private const val NOW = "Сейчас можно смотреть врачей, медцентры, цены и ленту. Записи, переписка, звонки, заказы и отзывы откроются сразу после последнего шага."
private const val SHUT = "HealKap закрыл доступ к записям, переписке, звонкам, заказам и отзывам. Смотреть всё можно, как раньше."
private const val FIX = "Исправьте её и отправьте снова. Пока её не одобрят, можно только смотреть."
private const val CHECK = "Сейчас можно смотреть ленту, врачей и медцентры. Записи, переписка и звонки откроются, когда анкету одобрят."

private class Todo(val icon: Int, val done: String, val title: String, val note: String, val go: String)
private val STEPS = linkedMapOf(
    "email" to Todo(R.drawable.ic_mail, "Почта подтверждена", "Подтвердите почту", "Пришлём 6 цифр на почту вашего аккаунта", "Получить код"),
    "form" to Todo(R.drawable.ic_idcard, "Анкета заполнена", "Заполните анкету", "ФИО, дата рождения, пол и город", "Продолжить"),
    "key" to Todo(R.drawable.ic_key, "Ключ создан", "Создайте ключ", "Вход по лицу или отпечатку", "Создать ключ"),
    "photo" to Todo(R.drawable.ic_camera, "Фото добавлено", "Добавьте фото", "Врач увидит, кто к нему придёт", "Добавить фото"))

object Access {
    /** Почему закрыт. null: аккаунт открыт. */
    val why: JsonElement? get() = Hk.me.at("access")
    val steps: JsonElement? get() = why.at("steps")
    var sheet by mutableStateOf(false)
    /** Аккаунт только что открыли: true у пациента, прошедшего шаги. */
    var opened by mutableStateOf<Boolean?>(null)
    private class After(val book: Boolean, val tab: Int, val pages: List<Route>, val run: () -> Unit)
    private var after: After? = null; private var noKey = false

    /** Закрытое действие: открытый человек его делает, закрытому показываем, что осталось, и возвращаем к нему после последнего шага. */
    fun gate(book: Boolean = false, f: () -> Unit) { if (why == null) f() else { after = After(book, Nav.tab, Nav.stack.toList(), f); sheet = true } }

    /** Сервер ответил read_only: состояние на телефоне устарело. */
    fun refused(e: Throwable): Boolean { if ((e as? HkError)?.code != "read_only") return false; Hk.go { Hk.refresh(); if (why != null) { after = null; sheet = true } }; return true }

    /** Ключа входа в приложении нет (вход по коду), поэтому «ключ не нужен», если его ещё не создали на сайте. */
    fun changed(was: JsonElement, now: JsonElement) {
        if (now.str("id") == null || was.str("id") != now.str("id")) { sheet = false; opened = null; after = null; noKey = false }
        else if (was.at("access") != null && now.at("access") == null) { sheet = false; opened = was.at("access").at("steps") != null; Hk.tick(true) }
        val s = now.at("access").at("steps")
        if (s != null && !s.bool("key") && !noKey) { noKey = true; Hk.scope.launch0({}) { try { Hk.api.post("/app/me/no-key"); Hk.refresh() } catch (e: HkError) { noKey = false } } }
    }

    fun free() = why.bool("noKey") || !steps.bool("key")
    fun order() = STEPS.keys.filter { !(it == "key" && free()) }
    fun left() = order().filter { !steps.bool(it) }
    /** Вернуться к начатому можно, пока человек на том же экране. */
    fun next(): String? = after?.takeIf { it.tab == Nav.tab && it.pages == Nav.stack.toList() }?.let { if (it.book) "Продолжить запись" else "Продолжить" }
    fun resume() { val a = after; after = null; opened = null; a?.run?.invoke() }
    fun later() { after = null; sheet = false; opened = null }
}

private val Soft = Color(0xA6FFFFFF)

@Composable private fun StepRow(icon: Int, color: Color, title: String, note: String = "", end: String = "", endColor: Color = Green, dim: Boolean = false, onClick: (() -> Unit)? = null) =
    Row((if (onClick != null) Modifier.tap(onClick = onClick) else Modifier).fillMaxWidth().heightIn(min = 65.dp).padding(horizontal = 5.dp, vertical = 11.dp), Arrangement.spacedBy(13.dp), Alignment.CenterVertically) {
        Box(Modifier.size(40.dp).border(1.dp, if (color == White) Color(0x38FFFFFF) else color, CircleShape), Alignment.Center) { Ic(icon, 20.dp, color) }
        Column(Modifier.weight(1f)) { Txt(tr(title), 18.sp, if (dim) Soft else White, FontWeight.Medium); if (note.isNotEmpty()) Txt(tr(note), 14.5.sp, Soft) }
        if (onClick != null) Ic(R.drawable.ic_chev, 18.dp) else if (end.isNotEmpty()) Txt(tr(end), 14.5.sp, endColor)
    }

@Composable private fun StepRows(run: (String) -> Unit) {
    val need = Access.left(); val rows = Access.order().filter { it !in need } + need; val free = Access.free()
    rows.forEachIndexed { i, k -> val s = STEPS.getValue(k); if (i > 0) Line(5.dp); if (k in need) StepRow(s.icon, White, s.title, s.note) { run(k) } else StepRow(R.drawable.ic_check1, Green, s.done, end = "Готово", dim = true) }
    if (free) { Line(5.dp); StepRow(R.drawable.ic_key, White, "Ключ не нужен", "Это устройство его не поддерживает. Входить будете по коду из письма", dim = true) }
}

@Composable private fun Why(text: String) { if (text.isNotEmpty()) Column(Modifier.padding(bottom = 13.dp).fillMaxWidth().clip(RoundedCornerShape(20.dp)).background(Color(0x0FFFFFFF)).padding(16.dp, 13.dp)) { Txt(tr("Причина"), 14.5.sp, Soft); Txt(text, 17.sp, modifier = Modifier.padding(top = 2.dp)) } }

/** Карточка первой в «Ленте»: что осталось, что проверяют или почему доступ закрыт. */
@Composable fun AccessCard() {
    val a = Access.why ?: return; val run = steps()
    @Composable fun card(title: String, count: String, text: String, rest: @Composable ColumnScope.() -> Unit = {}) = Column(Modifier.fillMaxWidth().glass(RoundedCornerShape(29.dp)).padding(18.dp, 20.dp, 18.dp, 9.dp)) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 5.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) { Txt(tr(title), 20.sp, weight = FontWeight.SemiBold, modifier = Modifier.weight(1f)); if (count.isNotEmpty()) Txt(count, 14.5.sp, Soft) }
        Txt(tr(text), 15.5.sp, Color(0xB3FFFFFF), modifier = Modifier.padding(5.dp, 7.dp, 5.dp, 13.dp)); rest()
    }
    @Composable fun note(t: String) = Txt(tr(t), 14.5.sp, Soft, modifier = Modifier.padding(22.dp, 0.dp, 22.dp, 3.dp))
    Column(Modifier.fillMaxWidth().padding(12.dp, 8.dp, 12.dp, 16.dp), Arrangement.spacedBy(13.dp)) { when {
        a.bool("closed") -> card("Доступ закрыт", "", SHUT) { Why(a.text("reason")) }
        a.str("review") == "rejected" -> { card("Анкету нужно исправить", "", FIX) { Why(a.text("note")) }; Block { SetRow(R.drawable.ic_edit, tr("Исправить анкету"), last = true) { Nav.go(Route.DoctorForm) } } }
        a.str("review") != null -> { card("Проверяем анкету", "", CHECK) { StepRow(R.drawable.ic_check1, Green, "Анкета отправлена", end = "Готово", dim = true); Line(5.dp); StepRow(R.drawable.ic_shield, Blue, "Проверка HealKap", end = "Идёт", endColor = Color(0xFF4DA9FA)) }
            Block { SetRow(R.drawable.ic_idcard, tr("Посмотреть анкету"), last = true) { Nav.go(Route.DoctorForm) } }; note("О решении сообщим в уведомлениях. Если нужны исправления, напишем здесь же, какие.") }
        Access.steps != null -> { val all = Access.order().size; val n = all - Access.left().size
            card("Что осталось", tr("Готово {1} из {2}", n, all), NOW) { Box(Modifier.padding(5.dp, 0.dp, 5.dp, 7.dp).fillMaxWidth().height(4.5.dp).clip(Pill).background(Color(0x24FFFFFF))) { Box(Modifier.fillMaxWidth(n / all.toFloat()).fillMaxHeight().clip(Pill).background(Blue)) }; StepRows(run) }
            if (Access.free()) note("Ключ можно создать позже на другом телефоне: «Настройки», «Пароль и безопасность».") }
    } }
}

/** Сами шаги. Ключ создают только на сайте: сервер засчитывает шаг без него. */
@Composable private fun steps(): (String) -> Unit {
    val photo = avatarPicker()
    return { k -> when (k) {
        "email" -> { Access.sheet = false; Confirm.mailStep = true; Confirm.next = suspend { Hk.refresh(); Hk.say(tr("Почта подтверждена")) } to {} }
        "photo" -> { Access.sheet = false; photo() }
        else -> { Access.sheet = false; Nav.go(Route.Edit) }
    } }
}

@Composable private fun Big(text: String, onClick: () -> Unit) { Gap(14.dp); Btn(tr(text), Modifier.fillMaxWidth(), onClick = onClick) }

/** Шторка по нажатию на закрытую кнопку и «Аккаунт открыт». */
@Composable fun AccessLayer() {
    val a = Access.why; val run = steps()
    if (Access.sheet && a != null) Sheet({ Access.later() }) {
        val need = if (a.at("steps") != null) Access.left() else emptyList(); val fix = a.str("review") == "rejected" && !a.bool("closed")
        val (title, text) = if (a.bool("closed")) "Доступ закрыт" to SHUT else if (fix) "Анкету нужно исправить" to FIX else if (a.str("review") != null) "Проверяем анкету" to CHECK else (if (need.size == 1) "Остался один шаг" else "Что осталось") to "После последнего шага это действие сразу откроется. Начинать заново не придётся."
        Txt(tr(title), 19.sp, weight = FontWeight.Bold, align = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp))
        Column(Modifier.weight(1f, false).scroll()) { Txt(tr(text), 15.5.sp, Color(0xB3FFFFFF), modifier = Modifier.padding(5.dp, 7.dp, 5.dp, 13.dp))
            Why(if (a.bool("closed")) a.text("reason") else a.text("note")); if (a.at("steps") != null) StepRows(run) }
        if (need.isNotEmpty()) { Big(STEPS.getValue(need[0]).go) { run(need[0]) }; Link(tr("Позже"), Modifier.fillMaxWidth(), Color(0xBFFFFFFF)) { Access.later() } }
        else if (fix) Big("Исправить анкету") { Access.later(); Nav.go(Route.DoctorForm) } else Big("Понятно") { Access.later() }
    }
    Access.opened?.let { patient -> val go = Access.next(); Sheet({ Access.later() }) { Column(Modifier.fillMaxWidth().padding(9.dp, 16.dp, 9.dp, 0.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.size(94.dp).border(2.dp, Green, CircleShape), Alignment.Center) { Ic(R.drawable.ic_check1, 45.dp, Green) }; Gap(18.dp)
        Txt(tr("Аккаунт открыт"), 24.5.sp, weight = FontWeight.Bold, align = TextAlign.Center)
        Txt(tr(if (patient) "Теперь можно записываться на приём, писать врачам и звонить им, заказывать товары и оставлять отзывы." else "Теперь доступны все функции."), 17.sp, Color(0xBFFFFFFF), align = TextAlign.Center, modifier = Modifier.padding(7.dp, 9.dp))
    }; if (go != null) { Big(go) { Access.resume() }; Link(tr("Закрыть"), Modifier.fillMaxWidth(), Color(0xBFFFFFFF)) { Access.later() } } else Big("Понятно") { Access.later() } } }
}

/** Анкета врача: пока её проверяют, посмотреть, после отказа исправить и отправить снова. */
@Composable fun DoctorFormScreen() {
    val box = load("registration") { Hk.api.get("/app/me/registration") }; val cat = load("catalog") { Hk.api.get("/public/catalog") }
    Page(tr("Анкета врача")) { box.Show { g -> key(g) {
        val f = g.at("form"); val w = f.text("name").trim().split(Regex("\\s+")); val edit = g.str("status") == "rejected"
        var last by remember { mutableStateOf(w.getOrElse(0) { "" }) }; var first by remember { mutableStateOf(w.getOrElse(1) { "" }) }; var mid by remember { mutableStateOf(w.drop(2).joinToString(" ")) }
        var birth by remember { mutableStateOf(f.text("birth").split('-').reversed().joinToString("")) }; var city by remember { mutableStateOf(f.text("city")) }; var spec by remember { mutableStateOf(f.text("specialty")) }
        var years by remember { mutableStateOf(f.text("experience")) }; var license by remember { mutableStateOf(f.text("license")) }; var about by remember { mutableStateOf(f.text("about")) }
        var error by remember { mutableStateOf<String?>(null) }; var busy by remember { mutableStateOf(false) }
        fun latin(s: String) = s.filter { it in 'A'..'Z' || it in 'a'..'z' || it in " '’-" }.take(40)
        fun send() {
            val b = birthOf(birth); val l = cleanName(last); val n = cleanName(first)
            error = when { l.length < 2 -> tr("Укажите фамилию"); n.length < 2 -> tr("Укажите имя"); b == null -> tr("Укажите дату рождения"); b.plusYears(18) > LocalDate.now() -> tr("Врач может зарегистрироваться только с 18 лет"); city.isEmpty() -> tr("Выберите город"); spec.isBlank() -> tr("Укажите специальность"); else -> null }
            if (error != null || busy) return
            busy = true; Hk.scope.launch0({ busy = false }) {
                try { Hk.api.post("/app/me/registration", obj("last" to l, "first" to n, "mid" to cleanName(mid), "birth" to b.toString(), "city" to city, "specialty" to spec.trim(), "experience" to years.toIntOrNull(), "license" to license.trim(), "about" to about.trim())); Hk.say(tr("Анкета отправлена")) }
                catch (e: HkError) { if (e.code != "not_rejected") { error = if (e.net) errText(e) else tr(if (e.code == "bad_birth_doctor") "Врач может зарегистрироваться только с 18 лет" else if (e.status == 429) "Слишком часто. Попробуйте позже" else "Проверьте данные анкеты"); return@launch0 } }
                Hk.refresh(); Cache.drop("registration"); Nav.back()
            }
        }
        Column {
            Txt(tr(if (edit) FIX else "Анкета на проверке. Изменить её можно, если HealKap попросит исправления."), 15.sp, Muted, modifier = Modifier.padding(6.dp, 8.dp, 6.dp, 16.dp))
            if (edit) Why(g.text("note"))
            if (edit) Block {
                Field(tr("Фамилия"), last, { last = latin(it) }, tr("Только латинские буквы"), type = KeyboardType.Ascii); Line(); Field(tr("Имя"), first, { first = latin(it) }, tr("Только латинские буквы"), type = KeyboardType.Ascii); Line()
                Field(tr("Отчество"), mid, { mid = latin(it) }, tr("Если есть, латиницей"), type = KeyboardType.Ascii); Line(); DateField(tr("Дата рождения"), birth) { birth = it }; Line()
                PickField(tr("Город"), city, (CITIES + city).filter { it.isNotEmpty() }.distinct().map { it to it }, tr("Выберите город")) { city = it }; Line()
                val specs = cat.value.list("specialties").map { it.at("names").text("ru") }.filter { it.isNotEmpty() }
                if (specs.isEmpty()) Field(tr("Специальность"), spec, { spec = it.take(80) }) else PickField(tr("Специальность"), spec, (specs + spec).filter { it.isNotEmpty() }.distinct().map { it to tr(it) }, tr("Выберите специальность")) { spec = it }
                Line(); Field(tr("Стаж, лет"), years, { years = it.filter(Char::isDigit).take(2) }, tr("Необязательно"), type = KeyboardType.Number); Line(); Field(tr("Номер лицензии"), license, { license = it.take(60) }, tr("Если есть")); Line()
                Field(tr("О себе"), about, { about = it.take(1000) }, tr("Образование, опыт, услуги"), single = false, minLines = 3)
            } else { val day = f.text("birth").split('-').reversed().joinToString(".")
                val rows = listOf("Фамилия" to last, "Имя" to first, "Отчество" to mid, "Дата рождения" to day, "Город" to city, "Специальность" to tr(spec), "Стаж, лет" to years, "Номер лицензии" to license, "О себе" to about).filter { it.second.isNotEmpty() }
                Block { rows.forEachIndexed { i, (t, v) -> ReadField(tr(t), v); if (i < rows.lastIndex) Line() } } }
            if (edit) { error?.let { Fault(it) } ?: Gap(16.dp); Btn(tr("Отправить снова"), Modifier.fillMaxWidth(), busy = busy, onClick = { send() }) }
        }
    } } }
}
