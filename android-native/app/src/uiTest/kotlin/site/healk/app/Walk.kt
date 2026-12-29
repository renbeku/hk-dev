package site.healk.app

import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.click
import androidx.compose.ui.test.doubleClick
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.test.swipeDown
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.isFocused
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import kotlinx.serialization.json.JsonElement
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import site.healk.core.J
import site.healk.core.list
import site.healk.core.obj
import site.healk.core.items
import site.healk.core.at
import site.healk.core.str
import site.healk.core.text

/** Путь пациента и врача по приложению против настоящего сервера (test-server). Один и тот же на компьютере и на эмуляторе. */
class Walk(private val ui: ComposeTestRule, private val base: String, private val limit: Long = 25_000, private val shot: (String) -> Unit) {
    fun tool(name: String, vararg a: Pair<String, Any?>): JsonElement = okhttp3.OkHttpClient.Builder().readTimeout(java.time.Duration.ofSeconds(60)).build()
        .newCall(Request.Builder().url("$base/test/$name").post(obj(*a).toString().toRequestBody("application/json".toMediaType())).build()).execute().use { check(it.isSuccessful) { "$name ${it.code}" }; J.parseToJsonElement(it.body.string()) }

    private fun find(m: SemanticsMatcher) = ui.onAllNodes(m).fetchSemanticsNodes(false).isNotEmpty()
    fun wait(what: String, ok: () -> Boolean) = try { ui.waitUntil(limit) { ui.waitForIdle(); ok() } } catch (e: Throwable) { shot("fail"); throw AssertionError("не дождались: $what", e) }
    fun see(t: String) = wait(t) { find(hasText(t, substring = true, ignoreCase = true)) }
    fun gone(t: String) = wait("исчезло: $t") { !find(hasText(t, substring = true)) }
    /** Нажать на надпись: сначала ищется точная, потом часть. */
    fun tap(t: String) {
        see(t); val n = listOf(hasText(t) and hasClickAction(), hasText(t, substring = true) and hasClickAction(), hasText(t, substring = true)).first { find(it) }
        ui.onAllNodes(n).onLast().let { x -> runCatching { x.performScrollTo() }; still(x); lift(x); x.performClick() }; ui.waitForIdle()
    }
    /** Клавиатура выезжает дольше, чем прокручивается список, и возвращает его к полю ввода: ждём, пока кнопка остановится на виду, как ждёт человек. */
    private fun still(x: SemanticsNodeInteraction) {
        if (!find(isFocused() and hasSetTextAction())) return
        fun place() = x.fetchSemanticsNode().boundsInRoot
        repeat(20) { val was = place(); Thread.sleep(150); ui.waitForIdle(); if (place() == was && runCatching { x.assertIsDisplayed() }.isSuccess) return; runCatching { x.performScrollTo() }; ui.waitForIdle() }
    }
    private fun lift(x: SemanticsNodeInteraction) { if (under(x)) { ui.onAllNodes(hasScrollAction()).onLast().performTouchInput { swipeUp(centerY, centerY - 240 * density) }; ui.waitForIdle() } }
    /** Надпись под нижней панелью вкладок: человек сначала подвинул бы список. */
    private fun under(x: SemanticsNodeInteraction): Boolean {
        val bar = ui.onAllNodes(hasContentDescription("HealMarket") and hasClickAction()).fetchSemanticsNodes(false).firstOrNull() ?: return false
        return x.fetchSemanticsNode().boundsInRoot.let { it.bottom > bar.boundsInRoot.top && it.height > 0 && it.top < bar.boundsInRoot.bottom }
    }
    fun press(d: String) { wait(d) { find(hasContentDescription(d)) }; ui.onAllNodes(hasContentDescription(d)).onLast().let { n -> runCatching { n.performScrollTo() }; still(n); if (d == "Комментарии") lift(n); n.performClick() }; ui.waitForIdle() }
    fun type(field: String, t: String) { val m = hasSetTextAction() and hasContentDescription(field); wait(field) { find(m) }; ui.onAllNodes(m).onFirst().performTextInput(t); ui.waitForIdle() }
    private fun clear(field: String) { ui.onNode(hasSetTextAction() and hasContentDescription(field)).performTextClearance(); ui.waitForIdle() }
    private fun code(c: String) = c.forEach { tap("$it") }
    private fun back() = press("Назад")
    /** Вернуться к вкладкам, как бы глубоко ни ушли. */
    private fun home() { while (find(hasContentDescription("Назад"))) back() }
    /** Вход по паролю и первый код пароль, до ленты. */
    private fun enter(role: String, login: String) {
        see("Добро пожаловать"); tap(role); see(if (role == "Врач") "Вход для врачей" else "Вход для пациентов"); tap("Войти по паролю"); type("Логин", login); type("Пароль", "Secret12"); tap("Войти")
        see("Создайте код пароль"); code("258025"); see("Повторите код пароль"); code("258025")
        wait("лента") { find(hasText("Измеряйте давление", substring = true)) || find(hasText("Не сейчас")) }; if (find(hasText("Не сейчас"))) tap("Не сейчас")
    }

    fun all() {
        mode(false); tool("demo", "on" to false)   // прошлую попытку мог оборвать сам эмулятор
        val me = tool("person", "role" to "patient"); val login = me.text("login"); val ids = tool("ids")
        // Вход
        see("Добро пожаловать"); shot("01-вход"); press("Меню"); see("Вход для медцентров"); shot("02-меню"); press("Закрыть"); enter("Пациент", login)
        // Лента
        see("Измеряйте давление"); shot("04-лента"); press("Комментарии"); see("Комментарии"); val word = "Спасибо, " + login; type("Добавить комментарий…", word); press("Отправить"); wait("комментарий") { find(hasText(word) and !hasSetTextAction()) }; shot("05-пост"); back()
        // Фото в посте: двойное касание ставит отметку и второй раз её не снимает, удержание увеличивает, касание открывает
        see("Измеряйте давление"); val likes = { tool("sql", "q" to "SELECT l.post_id FROM hk_post_likes l JOIN users u ON u.id = l.user_id WHERE u.login = '$login'").toString().contains("post_id") }
        photo { doubleClick() }; wait("отметка") { likes() }; photo { doubleClick() }; Thread.sleep(700); check(likes()) { "двойное касание сняло отметку" }
        photo { down(center); advanceEventTime(900); moveBy(androidx.compose.ui.geometry.Offset(60f, 60f)) }; shot("05-фото-увеличено"); photo { up() }; check(!find(hasContentDescription("Назад"))) { "удержание открыло фото" }
        photo { click() }; wait("фото на весь экран") { find(hasContentDescription("Назад")) }; shot("05-фото"); back()
        // Поиск, страница врача и запись
        press("Поиск"); see("Найдено:"); shot("06-поиск"); type("Врач, клиника, город или @ник", "Aram"); see("Найдено: 1"); tap("Dr Aram"); see("Документы проверены!"); press("В избранное"); shot("07-врач")
        tap("Отзывы"); see("Внимательный врач"); shot("08-отзывы"); tap("Услуги"); see("ЭКГ с расшифровкой"); tap("Запись на приём"); see("День"); shot("09-запись"); val free = wait { times() }; tap(free); shot("10-запись-время"); tap("Записаться на")
        see("Мои записи"); see("Подтверждена"); shot("11-мои-записи"); tap("Отменить"); see("Отменить запись?"); shot("12-отмена"); ui.onAllNodes(hasText("Отменить запись") and hasClickAction()).onLast().performClick(); see("Предстоящих записей нет"); home()
        // Врач медцентра с кабинетом: запись ждёт подтверждения
        clear("Врач, клиника, город или @ник"); type("Врач, клиника, город или @ник", "David"); see("Найдено: 1"); tap("Dr David"); tap("Запись на приём"); see("День"); tap(wait { times() }); tap("Записаться на"); see("Мои записи"); see("Ожидает подтверждения"); shot("12-ожидает"); home()
        // Маркет
        press("HealMarket"); see("Тонометр автоматический"); shot("13-маркет"); type("Товар, категория или продавец", "zzz"); see("Ничего не нашли"); shot("13-поиск-пусто"); tap("Сбросить фильтры"); see("Тонометр автоматический"); tap("Тонометр автоматический"); see("Продавец"); shot("14-товар"); tap("В корзину ·"); tap("Перейти в корзину"); see("Оформить заказ"); shot("15-корзина"); tap("Оформить заказ"); see("Получение"); type("Адрес", "Ереван, улица Абовяна, 1"); shot("16-оформление"); tap("Подтвердить заказ"); see("Заказ оформлен"); tap("Мои заказы"); see("Ждёт продавца"); tap("Подробнее"); shot("17-заказы"); home()
        // Переписка с врачом, у которого открыто веб приложение
        tool("state", "login" to "aram")
        press("Поиск"); clear("Врач, клиника, город или @ник"); type("Врач, клиника, город или @ник", "Aram"); see("Найдено: 1"); tap("Dr Aram"); press("Написать"); see("сквозным шифрованием"); type("Сообщение", "Здравствуйте! Давление 135 на 85."); press("Отправить"); shot("18-отправлено"); wait("доставка") { Thread.sleep(700); runCatching { tool("read", "login" to "aram", "peer" to login).items().any { it.at("p").text("body").startsWith("Здравствуйте") } }.getOrDefault(false) }
        tool("send", "from" to "aram", "to" to login, "body" to "Добрый день. Измеряйте утром и вечером, запишите значения."); see("Добрый день"); shot("18-чат"); press("Открыть собеседника"); see("Код безопасности"); shot("19-собеседник"); home()
        press("Сообщения"); see("Добрый день"); shot("20-чаты"); press("Звонки"); see("Звонков пока нет")
        // Уведомления и настройки
        press("Уведомления"); see("Уведомления"); shot("21-уведомления"); back()
        press("Профиль и настройки"); see("Моё"); shot("22-настройки")
        for ((row, seen, name) in listOf(Triple("Мои документы", "Документов пока нет", "23-документы"), Triple("Избранные врачи", "Dr Aram", "24-избранные"), Triple("HealPay", "Что такое HealKoin", "24-healpay"), Triple("Изменить данные", "Отправить на проверку", "25-данные"), Triple("Пароль и безопасность", "Сохранить пароль", "26-безопасность"), Triple("Шифрование переписки", "Создать код восстановления", "27-шифрование"), Triple("Конфиденциальность", "Писать мне по нику", "28-конфиденциальность"), Triple("Связанные устройства", "Это устройство", "29-устройства"), Triple("Язык", "English", "30-язык"))) { tap(row); see(seen); shot(name); back() }
        tap("Язык"); tap("Հայերեն"); wait("армянский") { find(hasText("Լեզու")) }; press("Հետ"); shot("32-настройки-hy"); tap("Լեզու"); tap("Русский"); back()
        // Блокировка экрана и выход
        ui.runOnUiThread { Hk.stage = Hk.Stage.LOCKED }; see("Введите код пароль"); shot("33-блокировка"); code("111222"); see("Неверный код пароль"); code("258025"); leave()
    }
    fun leave() { press("Профиль и настройки"); tap("Выйти из аккаунта"); see("Вы сможете войти снова"); ui.onAllNodes(hasText("Выйти") and hasClickAction()).onLast().performClick(); see("Добро пожаловать") }

    /** Новый человек: почта, код из письма, анкета. Кнопка внизу видна без прокрутки, причина отказа рядом с ней, анкета не теряется. */
    fun signup() {
        val n = System.nanoTime() % 100_000_000; val mail = "new$n@example.com"
        see("Добро пожаловать"); tap("Пациент"); see("Вход для пациентов"); shot("49-почта"); type("Почта или логин", mail); tap("Получить код"); see("Введите код из письма"); type("Код из письма", tool("mail", "to" to mail).text("code"))
        see("Регистрация пациента"); shot("50-анкета"); shown("Зарегистрироваться"); press2("Зарегистрироваться"); see("Логин: от 3 до 16"); shown("Логин: от 3 до 16")
        type("Логин", "new$n"); see("Логин свободен"); type("Фамилия", "Asatryan "); type("Имя", "Анна"); see("Имя: только латинские буквы"); clear("Имя"); check(!find(hasText("Анна"))); shot("53-не-латиница"); type("Имя", "Anna’"); type("Дата рождения", "03031991"); tap("Пол"); tap("Мужской"); tap("Город"); tap("Gyumri")
        press2("Зарегистрироваться"); see("Нужно согласие с документами"); shown("Нужно согласие с документами"); shot("51-анкета-ошибка")
        tap("Политика конфиденциальности"); see("Редакция"); back(); see("Логин свободен"); see("Asatryan"); see("03.03.1991"); see("Gyumri")
        ui.onAllNodes(hasText("Я принимаю документы HealKap", substring = true)).onLast().let { runCatching { it.performScrollTo() }; it.performClick() }; gone("Нужно согласие с документами"); shot("52-анкета-готова")
        press2("Зарегистрироваться"); see("Создайте код пароль"); code("258025"); see("Повторите код пароль"); code("258025")
        wait("лента") { find(hasText("Измеряйте давление", substring = true)) || find(hasText("Не сейчас")) }
        check(tool("sql", "q" to "SELECT display_name FROM users WHERE login = 'new$n'").toString().contains("Asatryan Anna"))
    }

    /** Врач: заявка нового врача, затем кабинет готового. */
    fun doctor() {
        val n = System.nanoTime() % 100_000_000; val mail = "dr$n@example.com"
        see("Добро пожаловать"); tap("Врач"); see("Вход для врачей"); type("Почта или логин", mail); tap("Получить код"); see("Введите код из письма"); type("Код из письма", tool("mail", "to" to mail).text("code"))
        see("Регистрация врача"); type("Логин", "dr$n"); see("Логин свободен"); type("Фамилия", "Asatryan"); type("Имя", "Anna"); type("Дата рождения", "03031981"); tap("Город"); tap("Gyumri"); tap("Специальность"); tap("Терапевт"); type("Стаж, лет", "12"); shot("60-анкета-врача")
        ui.onAllNodes(hasText("Я принимаю документы HealKap", substring = true)).onLast().let { runCatching { it.performScrollTo() }; it.performClick() }; press2("Зарегистрироваться"); see("Заявка отправлена"); shot("61-заявка"); tap("Понятно")
        enter("Врач", tool("person", "role" to "doctor", "pro" to true).text("login")); shot("62-лента")
        press("Профиль и настройки"); see("Работа"); see("Терапевт, стаж 8 лет"); check(!find(hasText("Мои товары")) && !find(hasText("Заказы покупателей"))) { "врач видит продажи" }; shot("64-настройки")
        for ((row, seen, name) in listOf(Triple("Моя страница", "Услуги", "65-страница"), Triple("Мой график", "Календарь", "66-график"), Triple("Дипломы и сертификаты", "Пока ничего нет", "67-дипломы"), Triple("HealPay", "Что такое HealKoin", "67-healpay"), Triple("Мои посты", "Постов пока нет", "68-посты"), Triple("Изменить данные", "Дополнительные специальности", "71-данные"), Triple("Подписка", "Pro", "72-подписка"))) { tap(row); see(seen); shot(name); back() }
        // Врач отправляет пост, меняет описание и добавляет специальность, закрывает день для записи
        tap("Мои посты"); press("Новый пост"); see("Отправить на проверку"); shot("63-новый-пост"); type("О чём хотите рассказать?", "Приём по субботам с девяти утра"); tap("Отправить на проверку"); see("Приём по субботам"); see("На проверке"); shot("75-пост-на-проверке"); home()
        tap("Моя страница"); type("О себе", "Принимаю взрослых."); tap("Отправить на проверку"); see("Изменения на проверке"); shot("76-страница-на-проверке"); back()
        tap("Изменить данные"); tap("Отозвать заявку"); see("Заявка отозвана"); gone("Отозвать заявку"); tap("Добавить специальность"); tap("Кардиолог"); shot("77-специальность"); tap("Отправить на проверку"); see("Специальности: Терапевт, Кардиолог"); back()
        // Форма открывается со значениями из заявки; вернул прежнее: заявка снята
        tap("Изменить данные"); press("Убрать: Кардиолог"); tap("Отправить на проверку"); see("Изменения отменены"); gone("Изменения на проверке"); back()
        tap("Мой график"); tap("Выходной"); see("День отмечен выходным"); shot("78-выходной"); back()
        press("Поиск"); see("Это вы"); shot("73-поиск"); type("Врач, клиника, город или @ник", "Aram"); see("Найдено: 1"); tap("Dr Aram"); see("Документы проверены!"); check(!find(hasText("Запись на приём"))) { "врач видит запись" }; shot("74-чужая-страница"); home(); leave()
    }
    private fun mode(on: Boolean) { tool("sql", "q" to "INSERT INTO platform_settings(key, value) VALUES('read_only', '{\"enabled\":$on}') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value") }
    /** К началу списка: перед нажатием сценарий мог его подвинуть. */
    private fun top() { ui.onAllNodes(hasScrollAction()).onLast().performTouchInput { swipeDown() }; ui.waitForIdle() }
    private fun again() { ui.runOnUiThread { Hk.go { Hk.refresh() } }; ui.waitForIdle() }

    /** Режим чтения: пациент видит, что осталось, закрытая кнопка открывает список шагов, после последнего шага запись продолжается; врач ждёт проверки и исправляет анкету. */
    fun closed() = try {
        mode(true); val n = System.nanoTime() % 100_000_000; val mail = "ro$n@example.com"
        see("Добро пожаловать"); tap("Пациент"); type("Почта или логин", mail); tap("Получить код"); type("Код из письма", tool("mail", "to" to mail).text("code"))
        see("Регистрация пациента"); type("Логин", "ro$n"); see("Логин свободен"); type("Фамилия", "Asatryan"); type("Имя", "Anna"); type("Дата рождения", "03031991"); tap("Пол"); tap("Женский"); tap("Город"); tap("Gyumri")
        ui.onAllNodes(hasText("Я принимаю документы HealKap", substring = true)).onLast().let { runCatching { it.performScrollTo() }; it.performClick() }; press2("Зарегистрироваться"); see("Создайте код пароль"); code("258025"); see("Повторите код пароль"); code("258025")
        wait("Что осталось") { find(hasText("Что осталось")) || find(hasText("Не сейчас")) }; if (find(hasText("Не сейчас"))) tap("Не сейчас"); see("Что осталось"); see("Готово 2 из 3"); see("Ключ не нужен"); shot("80-что-осталось")
        // Почту нужно подтвердить заново: код приходит на неё же
        tool("sql", "q" to "UPDATE users SET email_verified_at = NULL WHERE login = 'ro$n'"); again(); see("Готово 1 из 3"); tap("Подтвердите почту"); see("Пришлём 6 цифр"); shot("81-почта"); tap("Получить код на почту"); type("Код из письма", tool("mail", "to" to mail).text("code")); tap("Подтвердить"); gone("Код из письма"); top(); see("Готово 2 из 3")
        press("Поиск"); type("Врач, клиника, город или @ник", "Aram"); see("Найдено: 1"); tap("Dr Aram"); press("Написать"); see("Остался один шаг"); shot("82-один-шаг"); tap("Позже"); tap("Запись на приём"); see("Остался один шаг")
        tool("sql", "q" to "INSERT INTO user_avatars(user_id, mime, data) SELECT id, 'image/png', '\\x00' FROM users WHERE login = 'ro$n'"); tool("sql", "q" to "UPDATE users SET opened_at = now() WHERE login = 'ro$n'"); again()
        see("Аккаунт открыт"); shot("83-открыт"); tap("Продолжить запись"); see("День"); press("Закрыть"); home(); press("Лента"); gone("Что осталось")
        tool("sql", "q" to "UPDATE users SET closed_at = now(), closed_reason = 'Чужое фото' WHERE login = 'ro$n'"); again(); see("Доступ закрыт"); see("Чужое фото"); shot("84-закрыт"); leave()
        // Врач: входит сразу после анкеты
        val dm = "rd$n@example.com"; tap("Врач"); type("Почта или логин", dm); tap("Получить код"); type("Код из письма", tool("mail", "to" to dm).text("code"))
        see("Регистрация врача"); type("Логин", "rd$n"); see("Логин свободен"); type("Фамилия", "Asatryan"); type("Имя", "Anna"); type("Дата рождения", "03031981"); tap("Город"); tap("Gyumri"); tap("Специальность"); tap("Терапевт"); type("Стаж, лет", "12")
        ui.onAllNodes(hasText("Я принимаю документы HealKap", substring = true)).onLast().let { runCatching { it.performScrollTo() }; it.performClick() }; press2("Зарегистрироваться"); see("Создайте код пароль"); code("258025"); see("Повторите код пароль"); code("258025")
        wait("Проверяем анкету") { find(hasText("Проверяем анкету")) || find(hasText("Не сейчас")) }; if (find(hasText("Не сейчас"))) tap("Не сейчас"); see("Проверяем анкету"); shot("85-врач-ждёт"); tap("Посмотреть анкету"); see("Анкета на проверке"); see("Терапевт"); shot("86-анкета"); back()
        tool("sql", "q" to "UPDATE registration_requests SET status = 'rejected', note = 'Нужен номер лицензии' WHERE user_id = (SELECT id FROM users WHERE login = 'rd$n')"); tool("sql", "q" to "UPDATE users SET status = 'rejected' WHERE login = 'rd$n'"); again()
        see("Анкету нужно исправить"); see("Нужен номер лицензии"); shot("87-исправить"); tap("Исправить анкету"); type("Номер лицензии", "AM 77"); shot("88-форма"); tap("Отправить снова"); see("Проверяем анкету")
        tool("sql", "q" to "UPDATE users SET status = 'active', opened_at = now() WHERE login = 'rd$n'"); again(); see("Теперь доступны все функции"); tap("Понятно"); leave()
    } finally { mode(false) }

    /** Меню именно этого поста: кнопка ближайшая сверху к его тексту. Последней в дереве бывает кнопка поста, который список приготовил заранее и ещё не показал. */
    private fun menuOf(text: String) {
        val top = ui.onAllNodes(hasText(text, substring = true)).onFirst().fetchSemanticsNode().boundsInRoot.top; val all = ui.onAllNodes(hasContentDescription("Действия"))
        val at = all.fetchSemanticsNodes().withIndex().filter { it.value.boundsInRoot.let { b -> b.height > 0 && b.top < top } }.maxBy { it.value.boundsInRoot.top }.index
        all[at].performClick(); ui.waitForIdle()
    }
    /** Демо посты и товары: метка, без комментариев, покупки и жалобы, тексты на языке приложения. */
    fun demo() = try {
        tool("demo", "on" to true); val me = tool("person", "role" to "patient"); enter("Пациент", me.text("login"))
        fun saved(kind: String) = tool("sql", "q" to "SELECT m.item_id FROM hk_demo_marks m JOIN users u ON u.id = m.user_id WHERE u.login = '${me.text("login")}' AND m.mark = '$kind'").items().size
        see("Измеряйте давление"); ui.onAllNodes(SemanticsMatcher.keyIsDefined(androidx.compose.ui.semantics.SemanticsProperties.VerticalScrollAxisRange)).onLast().performScrollToNode(hasText("Во дворе у нас", substring = true)); see("· Демо"); shot("90-демо-пост"); wait("просмотр поста") { saved("view") > 0 }
        menuOf("Во дворе у нас"); see("Скопировать текст"); check(!find(hasText("Пожаловаться"))) { "жалоба на демо пост" }; tap("Скопировать текст")
        press("HealMarket"); see("· Демо")
        // Настоящие товары в строке первыми, поэтому до демо капсулы ряд листаем. Метку ищем внутри ряда: такая же есть на карточках ниже.
        val row = SemanticsMatcher("ряд капсул") { it.config.getOrNull(androidx.compose.ui.semantics.SemanticsProperties.CollectionInfo)?.rowCount == 1 }; val capsule = hasText("· Демо", substring = true) and hasAnyAncestor(row)
        for (i in 1..6) { if (find(capsule)) break; ui.onAllNodes(row).onFirst().performTouchInput { swipeLeft() }; ui.waitForIdle() }; wait("демо капсула") { find(capsule) }; shot("91-маркет-капсулы")
        type("Товар, категория или продавец", "лавандой"); see("Найдено: 1"); shot("91-демо-товар"); tap("Мыло ручной работы"); see("Демо товар, купить нельзя"); see("Не продаётся"); check(!find(hasText("Пожаловаться на товар"))) { "жалоба на демо товар" }
        val likes = 34 + tool("sql", "q" to "SELECT 1 FROM hk_demo_marks WHERE mark = 'like' AND item_id = '4b508eb2-8c5e-5ee5-8b31-b3dc1a39e627'").items().size
        wait("просмотр товара") { saved("view") > 1 }; see("$likes"); press("В избранное"); see("${likes + 1}"); shot("92-демо-страница"); wait("лайк товара") { saved("like") == 1 }; ui.runOnUiThread { I18n.set("en") }; see("Handmade soap with lavender"); see("Demo product"); shot("93-демо-en"); ui.runOnUiThread { I18n.set("ru") }; home(); leave()
    } finally { tool("demo", "on" to false); ui.runOnUiThread { I18n.set("ru") } }

    /** Результаты анализов: кнопка в записи, страница, фото, отправка врачу, документы, отзыв. */
    fun results() {
        val me = tool("person", "role" to "patient").text("login"); val lab = tool("person", "role" to "clinic").text("login"); enter("Пациент", me)
        val png = java.util.Base64.getEncoder().encodeToString(java.io.ByteArrayOutputStream().also { android.graphics.Bitmap.createBitmap(300, 400, android.graphics.Bitmap.Config.ARGB_8888).apply { eraseColor(android.graphics.Color.WHITE) }.compress(android.graphics.Bitmap.CompressFormat.PNG, 90, it) }.toByteArray())
        wait("ключ человека") { tool("sql", "q" to "SELECT 1 FROM e2ee_keys k JOIN users u ON u.id = k.user_id WHERE u.login = '$me'").items().isNotEmpty() }
        val one = tool("result", "to" to me, "lab" to lab, "mime" to "image/png", "name" to "Анализ крови", "base64" to png, "tests" to listOf(listOf("1", "Общий анализ крови"), listOf("2", "Глюкоза")))
        press("Профиль и настройки"); tap("Мои записи"); tap("Прошедшие"); see("Результат готов"); shot("95-запись-с-результатом"); tap("Результаты: 1")
        see("Анализ крови"); see("Общий анализ крови, Глюкоза"); see("Отправить врачу"); see("Результат не диагноз"); shot("96-результаты")
        tap("Открыть"); wait("фото") { find(hasContentDescription("Фото")) }; back(); tap("Отправить врачу"); see("Сначала начните переписку"); shot("97-кому-отправить"); back()   // закрывает окно вместе со страницей
        tool("stopResult", "lab" to lab, "id" to one.text("id")); back(); tap("Мои документы"); see("Анализы"); see("Общий анализ крови, Глюкоза"); shot("98-документы-анализы"); tap("Общий анализ крови, Глюкоза"); see("Лаборатория отозвала файл: в результате была ошибка"); shot("99-отозван")
        tap("Удалить"); see("Удалить файл?"); tap("Удалить"); see("Результатов пока нет")
    }

    private fun shown(t: String) { val r = ui.onAllNodes(hasText(t, substring = true)).onLast().fetchSemanticsNode(); val h = ui.onAllNodes(androidx.compose.ui.test.isRoot()).onFirst().fetchSemanticsNode().size.height; check(r.boundsInRoot.height >= r.size.height - 1 && r.positionInRoot.y + r.size.height <= h) { "не видно без прокрутки: $t" } }
    private fun photo(f: androidx.compose.ui.test.TouchInjectionScope.() -> Unit) { wait("фото") { find(hasContentDescription("Фото")) }; ui.onAllNodes(hasContentDescription("Фото")).onFirst().performTouchInput(f); ui.waitForIdle() }
    /** Нажать без прокрутки, как человек. */
    private fun press2(t: String) { ui.onAllNodes(hasText(t) and hasClickAction()).onLast().performClick(); ui.waitForIdle() }

    private fun wait(f: () -> List<String>): String { var l = emptyList<String>(); wait("свободное время") { l = f(); l.isNotEmpty() }; return l.first() }
    /** Свободное время в окне записи. */
    private fun times() = ui.onAllNodes(SemanticsMatcher("время") { n -> n.config.getOrElse(androidx.compose.ui.semantics.SemanticsProperties.Text) { emptyList() }.any { Regex("\\d\\d:\\d\\d").matches(it.text) } && !n.config.contains(androidx.compose.ui.semantics.SemanticsProperties.Disabled) && n.config.contains(androidx.compose.ui.semantics.SemanticsActions.OnClick) }).fetchSemanticsNodes(false).map { it.config[androidx.compose.ui.semantics.SemanticsProperties.Text].first().text }
}
