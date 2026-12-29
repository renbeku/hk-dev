package site.healk.app

import android.graphics.BitmapFactory
import android.util.Base64
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.time.LocalDate
import kotlinx.coroutines.delay
import kotlinx.serialization.json.JsonElement
import site.healk.core.HkError
import site.healk.core.at
import site.healk.core.bool
import site.healk.core.int
import site.healk.core.list
import site.healk.core.obj
import site.healk.core.str
import site.healk.core.text

private enum class Step { WELCOME, MAIL, CODE, PASSWORD, TWOFA, SIGNUP, FORGOT, SENT }

/** Вход пациента и врача, как на сайте: выбор роли, код из письма, пароль, код из приложения аутентификатора и анкета для новых людей. */
@Composable fun AuthScreen() {
    var step by rememberSaveable { mutableStateOf(Step.WELCOME) }; var role by rememberSaveable { mutableStateOf("patient") }; val doctor = role == "doctor"
    var id by rememberSaveable { mutableStateOf("") }; var pass by remember { mutableStateOf("") }; var code by remember { mutableStateOf("") }
    var ticket by rememberSaveable { mutableStateOf("") }; var signup by rememberSaveable { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }; var busy by remember { mutableStateOf(false) }; var wait by rememberSaveable { mutableIntStateOf(0) }
    var captcha by remember { mutableStateOf<JsonElement?>(null) }; var answer by remember { mutableStateOf("") }
    var langs by remember { mutableStateOf(false) }; var doc by remember { mutableStateOf<String?>(null) }

    val keep = rememberSaveableStateHolder()   // анкета цела, пока человек читает документы или заново подтверждает почту
    LaunchedEffect(wait > 0) { while (wait > 0) { delay(1000); wait-- } }
    fun to(s: Step) { step = s; error = null; code = "" }
    fun back() = to(if (step == Step.MAIL) Step.WELCOME else Step.MAIL)
    BackHandler(step != Step.WELCOME) { back() }

    suspend fun picture() { captcha = Hk.api.get("/app/auth/captcha"); answer = "" }
    fun run(f: suspend () -> Unit) {
        if (busy) return
        busy = true; error = null
        Hk.scope.launch0({ busy = false }) {
            try { f() } catch (e: HkError) {
                val need = e.code.startsWith("captcha") || e.data.bool("captcha")
                if (need) { val again = captcha == null; runCatching { picture() }; error = if (again) tr("Введите символы с картинки") else errText(e) } else { error = errText(e); if (captcha != null) runCatching { picture() } }
                if (e.code == "ticket_expired" && step == Step.TWOFA) to(Step.PASSWORD)
            }
        }
    }
    fun human() = captcha?.let { arrayOf("captchaId" to it.text("id"), "captchaAnswer" to answer.trim()) } ?: emptyArray()
    fun next(r: JsonElement) = when {
        r.bool("twofa") -> { ticket = r.text("ticket"); to(Step.TWOFA) }
        r.str("signup") != null -> { signup = r.text("signup"); to(Step.SIGNUP) }
        else -> { captcha = null; Hk.enter(r.at("me") ?: r) }
    }
    fun ask() = run {
        val r = Hk.api.post("/app/auth/code/request", obj("id" to id.trim(), "role" to role, "lang" to I18n.lang, *human()))
        ticket = r.text("ticket"); wait = r.int("wait") ?: 60; captcha = null
        if (step == Step.CODE) Hk.say(tr("Новый код отправлен")) else to(Step.CODE)
    }

    if (doc != null) { BackHandler { doc = null }; LegalView(doc!!) { doc = null }; return }
    if (step == Step.SIGNUP) { keep.SaveableStateProvider("signup") { SignupScreen(doctor, signup, id, { doc = it }, { to(Step.MAIL) }, { to(Step.SENT) }) { Hk.enter(it) } }; return }
    if (step == Step.WELCOME) { Welcome({ langs = true }, { doc = it }) { role = it; to(Step.MAIL) }; if (langs) LangSheet { langs = false }; return }
    if (step == Step.SENT) { Column(Modifier.fillMaxSize().background(Color.Black).statusBarsPadding().navigationBarsPadding().padding(20.dp), Arrangement.Center, Alignment.CenterHorizontally) {
        Box(Modifier.size(84.dp).clip(Pill).background(Color(0x290D8AF7)), Alignment.Center) { Ic(R.drawable.ic_check1, 40.dp, Blue) }; Gap(22.dp)
        Txt(tr("Заявка отправлена"), 30.sp, weight = FontWeight.Bold, align = TextAlign.Center); Txt(tr("Заявка врача передана в HealKap. После проверки вы сможете войти по коду из письма."), 16.sp, Muted, align = TextAlign.Center, modifier = Modifier.padding(top = 8.dp, bottom = 26.dp))
        Btn(tr("Понятно"), Modifier.fillMaxWidth()) { id = ""; to(Step.WELCOME) } }; return }

    Column(Modifier.fillMaxSize().background(Color.Black).statusBarsPadding().navigationBarsPadding().imePadding()) {
        Row(Modifier.fillMaxWidth().padding(20.dp, 14.dp, 20.dp, 0.dp).height(44.dp), Arrangement.SpaceBetween, Alignment.CenterVertically) {
            IconBtn(R.drawable.ic_back, tr("Назад")) { back() }
            if (step == Step.MAIL || step == Step.PASSWORD) LangPill { langs = true }
        }
        val at = rememberScrollState()
        Column(Modifier.weight(1f).underTop { at.value }.verticalScroll(at).padding(horizontal = 20.dp)) {
            if (step == Step.MAIL || step == Step.PASSWORD) Ic(R.drawable.logo, 0.dp, desc = "HealKap", modifier = Modifier.padding(top = 22.dp).size(191.dp, 46.dp))
            Gap(if (step == Step.MAIL || step == Step.PASSWORD) 32.dp else 24.dp)
            Txt(tr(when (step) { Step.CODE -> "Введите код из письма"; Step.TWOFA -> "Подтвердите вход"; Step.FORGOT -> "Восстановление пароля"; else -> if (doctor) "Вход для врачей" else "Вход для пациентов" }), 30.sp, weight = FontWeight.Bold)
            Txt(when (step) {
                Step.MAIL -> tr("Пришлём код на почту. Если аккаунта ещё нет, поможем его создать."); Step.PASSWORD -> tr("Введите логин и пароль.")
                Step.CODE -> tr("Мы отправили 6 цифр на") + " " + (if ('@' in id) id.trim() else tr("почту аккаунта")) + ". " + tr("Код действует 10 минут.")
                Step.TWOFA -> tr("Введите шестизначный код из приложения аутентификатора"); else -> tr("Отправим ссылку на почту аккаунта. Новый пароль вы зададите на странице по ссылке.")
            }, 15.sp, Muted, modifier = Modifier.padding(top = 7.dp, bottom = 22.dp))

            when (step) {
                Step.MAIL -> {
                    Block { Field(tr("Почта или логин"), id, { id = it }, "name@example.com", type = KeyboardType.Email, action = ImeAction.Go, onDone = { if (id.isNotBlank()) ask() }) }
                    Human(captcha, answer, { answer = it }) { run { picture() } }; Fault(error)
                    Btn(tr("Получить код"), Modifier.fillMaxWidth(), busy = busy, enabled = id.isNotBlank()) { ask() }
                    Link(tr("Войти по паролю"), Modifier.align(Alignment.CenterHorizontally).padding(top = 6.dp)) { to(Step.PASSWORD) }
                }
                Step.CODE, Step.TWOFA -> {
                    fun check() = run { next(if (step == Step.CODE) Hk.api.post("/app/auth/code/verify", obj("ticket" to ticket, "code" to code)) else Hk.api.post("/app/auth/login/2fa", obj("ticket" to ticket, "code" to code.trim()))) }
                    if (step == Step.CODE) Digits(code, tr("Код из письма")) { v -> code = v; if (v.length == 6) check() }
                    else Block { Field(tr("Код из приложения"), code, { code = it.take(12) }, "000000", action = ImeAction.Go, onDone = { check() }) }
                    Fault(error); if (step == Step.TWOFA) Btn(tr("Войти"), Modifier.fillMaxWidth(), busy = busy, enabled = code.length >= 6, onClick = { check() }) else Box(Modifier.fillMaxWidth().height(30.dp), Alignment.Center) { if (busy) Spin(22.dp) }
                    if (step == Step.CODE) {
                        Link(if (wait > 0) tr("Отправить снова через") + " " + mmss(wait) else tr("Отправить снова"), Modifier.align(Alignment.CenterHorizontally).padding(top = 6.dp), enabled = wait == 0) { ask() }
                        Link(tr("Другая почта"), Modifier.align(Alignment.CenterHorizontally)) { to(Step.MAIL) }
                        Txt(tr("Письма нет? Проверьте папку «Спам» и нет ли опечатки в почте или логине."), 13.sp, Muted, align = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(top = 8.dp))
                    } else Txt(tr("Подойдёт и запасной код для входа"), 13.sp, Muted, align = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(top = 14.dp))
                }
                Step.PASSWORD -> {
                    fun login() = run { next(Hk.api.post("/app/auth/login", obj("login" to id.trim(), "password" to pass, *human()))) }
                    Block {
                        Field(tr("Логин"), id, { id = it }, tr("Ваш логин"), type = KeyboardType.Email); Line()
                        Field(tr("Пароль"), pass, { pass = it }, tr("Пароль от аккаунта"), type = KeyboardType.Password, secret = true, action = ImeAction.Go, onDone = { login() })
                    }
                    Human(captcha, answer, { answer = it }) { run { picture() } }; Fault(error)
                    Btn(tr("Войти"), Modifier.fillMaxWidth(), busy = busy, enabled = id.isNotBlank() && pass.isNotEmpty(), onClick = { login() })
                    Link(tr("Нет аккаунта? Зарегистрироваться"), Modifier.align(Alignment.CenterHorizontally).padding(top = 6.dp)) { to(Step.MAIL) }
                    Link(tr("Войти по коду из письма"), Modifier.align(Alignment.CenterHorizontally)) { to(Step.MAIL) }
                    Link(tr("Забыли пароль?"), Modifier.align(Alignment.CenterHorizontally)) { to(Step.FORGOT) }
                }
                else -> {
                    fun send() = run { Hk.api.post("/app/auth/reset/request", obj("email" to id.trim())); Hk.say(tr("Если такая почта есть у нас, письмо со ссылкой уже отправлено")); to(Step.PASSWORD) }
                    Block { Field(tr("Почта"), id, { id = it }, "name@example.com", type = KeyboardType.Email, action = ImeAction.Go, onDone = { send() }) }
                    Fault(error); Btn(tr("Отправить ссылку"), Modifier.fillMaxWidth(), busy = busy, enabled = '@' in id, onClick = { send() })
                }
            }
            Spacer(Modifier.weight(1f)); Gap(28.dp)
            Txt(tr("Продолжая, вы соглашаетесь с условиями использования и политикой конфиденциальности."), 12.sp, Muted, align = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp))
            Papers { doc = it }
        }
    }
    if (langs) LangSheet { langs = false }
}

@Composable fun Fault(error: String?) = if (error != null) Txt(error, 13.5.sp, Red, modifier = Modifier.padding(horizontal = 6.dp, vertical = 14.dp)) else Gap(44.dp)

@Composable fun LangSheet(onClose: () -> Unit) = Sheet(onClose) {
    Txt(tr("Язык"), 19.sp, weight = FontWeight.Bold, modifier = Modifier.padding(6.dp, 4.dp, 6.dp, 12.dp)); LangList(onClose)
}

@Composable fun LangList(onPick: () -> Unit = {}) = Block {
    I18n.LANGS.forEachIndexed { i, (k, t) -> SetRow(null, t, last = i == I18n.LANGS.lastIndex, right = { if (k == I18n.lang) Ic(R.drawable.ic_check1, 20.dp, Blue) }) {
        I18n.set(k); Hk.pref("lang", k); Cache.clear(); if (Hk.me.str("id") != null) Hk.go { Hk.api.post("/app/me/lang", obj("lang" to k)) }; onPick()
    } }
}

/** Картинка с символами: сервер просит её после неудачных попыток. */
@Composable private fun Human(c: JsonElement?, answer: String, onChange: (String) -> Unit, again: () -> Unit) {
    if (c == null) return
    Gap(12.dp)
    Block {
        val bmp = remember(c) { runCatching { Base64.decode(c.text("image").substringAfter("base64,"), Base64.DEFAULT).let { BitmapFactory.decodeByteArray(it, 0, it.size) } }.getOrNull() }
        Row(Modifier.padding(14.dp, 14.dp, 14.dp, 2.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            Box(Modifier.weight(1f, false).widthIn(max = 220.dp).fillMaxWidth().aspectRatio(220f / 76f).clip(RoundedCornerShape(14.dp)).background(Color(0xFFF4F1EA)), Alignment.Center) { if (bmp != null) Image(bmp.asImageBitmap(), tr("Символы для проверки"), Modifier.fillMaxSize(), contentScale = ContentScale.Fit) }
            IconBtn(R.drawable.ic_flip, tr("Другая картинка"), onClick = again)
        }
        Field(tr("Символы с картинки"), answer, onChange, type = KeyboardType.Password)
    }
}

/** Анкета нового пациента или врача. Почта к этому моменту уже подтверждена кодом. */
// Не писать onClick = ::send: такая ссылка равна прежней, Compose оставляет старую с пустыми значениями, и кнопка всегда отвечает ошибкой.
@Composable private fun SignupScreen(doctor: Boolean, ticket: String, mail: String, onDoc: (String) -> Unit, onBack: () -> Unit, onSent: () -> Unit, onDone: (JsonElement) -> Unit) {
    var login by rememberSaveable { mutableStateOf("") }; var free by remember { mutableStateOf<Boolean?>(null) }
    var last by rememberSaveable { mutableStateOf("") }; var first by rememberSaveable { mutableStateOf("") }; var mid by rememberSaveable { mutableStateOf("") }
    var birth by rememberSaveable { mutableStateOf("") }; var sex by rememberSaveable { mutableStateOf("") }; var city by rememberSaveable { mutableStateOf("") }
    var spec by rememberSaveable { mutableStateOf("") }; var years by rememberSaveable { mutableStateOf("") }; var license by rememberSaveable { mutableStateOf("") }; var about by rememberSaveable { mutableStateOf("") }
    val specs = if (doctor) load("catalog") { Hk.api.get("/public/catalog") }.value.list("specialties").map { it.at("names").text("ru") }.filter { it.isNotEmpty() } else emptyList()
    var agree by rememberSaveable { mutableStateOf(false) }; var error by remember { mutableStateOf<String?>(null) }; var busy by remember { mutableStateOf(false) }
    val good = Regex("^[A-Za-z0-9][A-Za-z0-9_]{2,15}$").matches(login)
    LaunchedEffect(login) { free = null; if (good) { delay(450); free = runCatching { Hk.api.get("/app/auth/login-available?login=$login").bool("available") }.getOrNull() } }
    var odd by remember { mutableStateOf("") }   // поле, куда ввели не латиницу: сами буквы не появляются, поэтому внизу пишем почему
    /** Оставить только латиницу, у логина ещё цифры и _. */
    fun latin(field: String, s: String, now: String, max: Int = 40): String {
        val ok = s.filter { it in 'A'..'Z' || it in 'a'..'z' || if (field == "Логин") it in '0'..'9' || it == '_' else it in " '’-" }
        if (ok != s) odd = field else if (s != now) odd = ""   // клавиатура может прислать прежний текст ещё раз: подсказка остаётся
        return ok.take(max)
    }
    LaunchedEffect(login, last, first, birth, sex, city, spec, agree) { error = null }
    fun send() {
        val b = birthOf(birth); val l = cleanName(last); val f = cleanName(first)
        error = when {
            !good -> tr("Логин: от 3 до 16 символов, латиница, цифры и _, начинается с буквы или цифры"); free == false -> tr("Этот логин уже занят")
            l.isEmpty() || f.isEmpty() -> tr("Укажите фамилию и имя"); b == null -> tr("Проверьте дату рождения"); b.plusYears(if (doctor) 18 else 16) > LocalDate.now() -> tr(if (doctor) "Врач может зарегистрироваться только с 18 лет" else "Регистрация доступна с 16 лет")
            !doctor && sex.isEmpty() -> tr("Выберите пол"); cleanName(city).isEmpty() -> tr("Выберите город"); doctor && spec.isBlank() -> tr("Укажите специальность"); !agree -> tr("Нужно согласие с документами HealKap"); else -> null
        }
        if (error != null || busy) return
        busy = true
        Hk.scope.launch0({ busy = false }) {
            try {
                val r = Hk.api.post("/app/auth/register", obj("role" to if (doctor) "doctor" else "patient", "login" to login, "last" to l, "first" to f, "mid" to cleanName(mid).ifEmpty { null }, "birth" to b.toString(), "sex" to sex.ifEmpty { null }, "city" to cleanName(city),
                    "specialty" to spec.trim().ifEmpty { null }, "experience" to years.toIntOrNull(), "license" to license.trim().takeIf { doctor }, "about" to about.trim().takeIf { doctor },
                    "email" to mail.trim(), "signup" to ticket, "consent" to obj("version" to Legal.version, "lang" to I18n.lang)))
                if (r.bool("pending") && r.at("me") == null) onSent() else onDone(r.at("me") ?: r)
            } catch (e: HkError) { error = errText(e) }
        }
    }
    // Кнопка стоит внизу всегда: на невысоком экране анкета длиннее его, и под краем кнопку не искали бы.
    Column(Modifier.fillMaxSize().background(Color.Black).statusBarsPadding().navigationBarsPadding().imePadding()) {
      Box(Modifier.padding(20.dp, 14.dp, 20.dp, 6.dp)) { IconBtn(R.drawable.ic_back, tr("Назад"), onClick = onBack) }
      val at = rememberScrollState()
      Column(Modifier.weight(1f).underTop { at.value }.verticalScroll(at).padding(horizontal = 20.dp)) {
        Gap(10.dp)
        Txt(tr(if (doctor) "Регистрация врача" else "Регистрация пациента"), 30.sp, weight = FontWeight.Bold)
        Txt(tr("Почта подтверждена. Придумайте логин и расскажите немного о себе."), 15.sp, Muted, modifier = Modifier.padding(top = 7.dp, bottom = 22.dp))
        Block {
            Field(tr("Логин"), login, { login = latin("Логин", it, login, 16) }, tr("Латиница, цифры и _, от 3 до 16 символов"), type = KeyboardType.Ascii,
                trailing = { if (free != null) Txt(tr(if (free == true) "Логин свободен" else "Логин занят"), 12.5.sp, if (free == true) Green else Red) })
            Line(); Field(tr("Фамилия"), last, { last = latin("Фамилия", it, last) }, tr("Только латинские буквы"), type = KeyboardType.Ascii); Line(); Field(tr("Имя"), first, { first = latin("Имя", it, first) }, tr("Только латинские буквы"), type = KeyboardType.Ascii)
            Line(); Field(tr("Отчество"), mid, { mid = latin("Отчество", it, mid) }, tr("Если есть, латиницей"), type = KeyboardType.Ascii)
            Line(); DateField(tr("Дата рождения"), birth) { birth = it }; Line()
            if (!doctor) { PickField(tr("Пол"), sex, listOf("Женский", "Мужской").map { it to tr(it) }, tr("Выберите пол")) { sex = it }; Line() }
            ReadField(tr("Страна"), tr("Армения")); Line()
            PickField(tr("Город"), city, CITIES.map { it to it }, tr("Выберите город")) { city = it }
            if (doctor) {
                Line(); if (specs.isEmpty()) Field(tr("Специальность"), spec, { spec = it.take(80) }, tr("Например, терапевт")) else PickField(tr("Специальность"), spec, specs.map { it to tr(it) }, tr("Выберите специальность")) { spec = it }
                Line(); Field(tr("Стаж, лет"), years, { years = it.filter(Char::isDigit).take(2) }, tr("Необязательно"), type = KeyboardType.Number)
                Line(); Field(tr("Номер лицензии"), license, { license = it.take(60) }, tr("Если есть")); Line(); Field(tr("О себе"), about, { about = it.take(1000) }, tr("Образование, опыт, услуги"), single = false, minLines = 3)
            }
        }
        if (doctor) Txt(tr("Аккаунты врачей проверяет HealKap. Полный доступ откроется после одобрения заявки."), 13.sp, Muted, modifier = Modifier.padding(6.dp, 12.dp, 6.dp, 0.dp))
        Gap(12.dp)
        Block { SwitchRow(null, tr("Я принимаю документы HealKap"), tr("Условия использования и Политику конфиденциальности"), agree, last = true) { agree = it } }
        Papers(onDoc)
        Gap(8.dp)
      }
      Line()
      Column(Modifier.fillMaxWidth().padding(20.dp, 0.dp, 20.dp, 12.dp)) {
        val note = error ?: if (odd.isEmpty()) null else tr(odd) + ": " + tr(if (odd == "Логин") "Латиница, цифры и _, от 3 до 16 символов" else "Только латинские буквы").replaceFirstChar { it.lowercase() }
        if (note == null) Gap(12.dp) else Fault(note)
        Btn(tr("Зарегистрироваться"), Modifier.fillMaxWidth(), busy = busy, onClick = { send() })
      }
    }
}

/** Имя так, как его принимает сервер: между словами один пробел, дефис или апостроф, по краям только буквы. */
fun cleanName(s: String) = s.replace('’', '\'').replace(Regex("([ '-])[ '-]+"), "$1").trim(' ', '\'', '-')

fun birthOf(digits: String): LocalDate? = if (digits.length != 8) null else runCatching { LocalDate.of(digits.substring(4).toInt(), digits.substring(2, 4).toInt(), digits.take(2).toInt()) }.getOrNull()?.takeIf { it.year > 1900 && it < LocalDate.now() }

/** Дата цифрами: точки ставятся сами. */
@Composable fun DateField(label: String, digits: String, onChange: (String) -> Unit) = Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 11.dp)) {
    Column {
        Txt(label, 13.sp, Muted, FontWeight.Medium, modifier = Modifier.padding(bottom = 3.dp))
        androidx.compose.foundation.text.BasicTextField(digits, { v -> onChange(v.filter(Char::isDigit).take(8)) }, Modifier.fillMaxWidth().semantics { contentDescription = label }, textStyle = androidx.compose.ui.text.TextStyle(White, 15.sp, fontWeight = FontWeight.Medium), singleLine = true,
            cursorBrush = androidx.compose.ui.graphics.SolidColor(Blue), keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Next),
            visualTransformation = Dots, decorationBox = { inner -> Box { if (digits.isEmpty()) Txt(tr("ДД.ММ.ГГГГ"), 15.sp, Dim); inner() } })
    }
}

private object Dots : androidx.compose.ui.text.input.VisualTransformation {
    override fun filter(text: androidx.compose.ui.text.AnnotatedString): androidx.compose.ui.text.input.TransformedText {
        val s = buildString { text.text.forEachIndexed { i, c -> if (i == 2 || i == 4) append('.'); append(c) } }
        return androidx.compose.ui.text.input.TransformedText(androidx.compose.ui.text.AnnotatedString(s), object : androidx.compose.ui.text.input.OffsetMapping {
            override fun originalToTransformed(offset: Int) = (offset + (if (offset > 2) 1 else 0) + (if (offset > 4) 1 else 0)).coerceAtMost(s.length)
            override fun transformedToOriginal(offset: Int) = (offset - (if (offset > 2) 1 else 0) - (if (offset > 5) 1 else 0)).coerceIn(0, text.length)
        })
    }
}
