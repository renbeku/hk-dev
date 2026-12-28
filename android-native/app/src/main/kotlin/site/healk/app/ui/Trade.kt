package site.healk.app

import androidx.activity.compose.BackHandler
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
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import site.healk.core.*

/* Посты, товары и заказы покупателей врача: posts.js и seller.js сайта. Каждый пост и товар сначала проверяет HealKap. */

/** Карточка сверху экрана: сколько занято или почему нельзя. */
@Composable private fun TopCard(title: String, note: String, action: (@Composable () -> Unit)? = null) = Block { Row(Modifier.padding(18.dp, 15.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) { Column(Modifier.weight(1f)) { Txt(title, 19.sp, weight = FontWeight.Bold); if (note.isNotEmpty()) Txt(note, 14.sp, Muted, modifier = Modifier.padding(top = 2.dp)) }; action?.invoke() } }
private fun JsonElement.ids(k: String) = list(k).map { (it as JsonPrimitive).content }

/** Фото в форме: добавить (с кадрированием), убрать, нажатием сделать обложкой. */
@Composable private fun Photos(ids: MutableList<String>, max: Int, url: (String) -> String, to: String, ratios: List<Float>, side: Int, cover: Boolean, words: Map<String, String>) {
    var busy by remember { mutableStateOf(false) }
    val add = photoPicker { p -> val b = Crop.ask(p.bytes, side = side, ratios = ratios) ?: return@photoPicker; busy = true; Hk.act({ busy = false }, words) { ids.add(Hk.api.upload(to, b).text("id")) }.join() }
    Flow { ids.toList().forEachIndexed { i, id -> Box(Modifier.size(94.dp).tap(cover && i > 0, tr("Сделать обложкой")) { ids.remove(id); ids.add(0, id) }.clip(RoundedCornerShape(20.dp)).background(Color(0xFF161618)).then(if (cover && i == 0) Modifier.border(2.dp, Blue, RoundedCornerShape(20.dp)) else Modifier)) {
            AsyncImage(Hk.url(url(id)), tr("Фото"), Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            if (cover && i == 0) Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth().background(Color(0xD90D8AF7)), Alignment.Center) { Txt(tr("обложка"), 11.sp) }
            Box(Modifier.align(Alignment.TopEnd).size(34.dp).tap(label = tr("Убрать фото")) { ids.remove(id) }, Alignment.Center) { Box(Modifier.size(25.dp).clip(CircleShape).background(Color(0x99000000)), Alignment.Center) { Ic(R.drawable.ic_close, 13.dp) } } } }
        if (ids.size < max) Box(Modifier.size(94.dp).tap(!busy, tr("Добавить фото")) { add() }.glass(RoundedCornerShape(20.dp)), Alignment.Center) { if (busy) Spin(24.dp) else Ic(R.drawable.ic_camera, 28.dp, Muted) } }
}
@Composable private fun Label(s: String, note: String = "") = Row(Modifier.padding(2.dp, 20.dp, 2.dp, 9.dp), Arrangement.spacedBy(8.dp), Alignment.Bottom) { Txt(s, 15.sp, weight = FontWeight.SemiBold); if (note.isNotEmpty()) Txt(note, 13.sp, Muted) }

/* ---------- мои посты ---------- */

private val POST_ERR = mapOf("not_in_plan" to "Посты в ленте не входят в вашу подписку", "account_inactive" to "Аккаунт не активен, публикация недоступна", "empty_post" to "Напишите текст или добавьте фото", "bad_media" to "Это не фото (подойдут JPG, PNG, WebP до 2 МБ)", "too_many_waiting" to "На проверке уже 5 постов. Дождитесь решения HealKap", "already_published" to "Пост уже опубликован, изменить его нельзя")
private val POST = mapOf("pending" to Triple("На проверке", Blue, "HealKap проверит пост. О решении придёт уведомление."), "published" to Triple("В ленте", Green, ""), "rejected" to Triple("Не прошёл проверку", Red, "Исправьте пост, и он снова уйдёт на проверку."), "blocked" to Triple("Снят HealKap", Red, ""))
suspend fun myPosts(): JsonElement = Hk.api.get("/app/posts/my")

@Composable fun MyPostsScreen() {
    val box = load("myposts") { myPosts() }; var arm by remember { mutableStateOf("") }; val can = box.value.bool("can")
    Page(tr("Мои посты"), actions = { if (can) IconBtn(R.drawable.ic_plus, tr("Новый пост")) { Nav.go(Route.PostForm()) } }) { box.Show { m -> Column(verticalArrangement = Arrangement.spacedBy(12.dp)) { val l = m.list("items")
        if (!can) TopCard(tr("Публикация недоступна"), POST_ERR[m.text("reason")]?.let { tr(it) }.orEmpty())
        else if (l.isEmpty()) Column(Modifier.fillMaxWidth().padding(24.dp, 45.dp), horizontalAlignment = Alignment.CenterHorizontally) { Txt(tr("Постов пока нет"), 19.sp, weight = FontWeight.Bold); Txt(tr("Расскажите пациентам о себе, акции или новости"), 15.5.sp, Color(0xCCFFFFFF), align = TextAlign.Center, modifier = Modifier.padding(top = 6.dp)) }
        l.forEach { p -> val id = p.text("id"); val (st, c, sub) = POST[p.text("status")] ?: Triple("", Muted, ""); val ph = p.ids("media").firstOrNull()?.let { "/api/app/hk/media/$it" } ?: p.ids("photos").firstOrNull()?.let { "/api/app/posts/photo/$it" }
            Block { Column(Modifier.padding(18.dp)) {
                Row(Modifier.tap(p.str("postId") != null) { Nav.go(Route.Post(p.text("postId"))) }, Arrangement.spacedBy(13.dp)) { Thumb(ph, R.drawable.ic_docs); Column(Modifier.weight(1f)) { Txt(p.text("body").take(160), 15.sp, weight = FontWeight.SemiBold, lines = 3); Txt(instant(p.str("publishedAt") ?: p.str("submittedAt"))?.let { dayName(it.day()) }.orEmpty(), 13.sp, Muted, modifier = Modifier.padding(vertical = 3.dp)); Mark(tr(st), c) } }
                if (p.text("note").isNotEmpty()) Txt(tr("Причина:") + " " + p.text("note"), 14.sp, Muted, modifier = Modifier.padding(top = 10.dp)); if (sub.isNotEmpty()) Txt(tr(sub), 14.sp, Muted, modifier = Modifier.padding(top = 10.dp))
                if (p.str("status") == "published") Row(Modifier.padding(top = 12.dp), Arrangement.spacedBy(20.dp)) { listOf(R.drawable.ic_heart to "likes", R.drawable.ic_comment to "comments", R.drawable.ic_eye to "views").forEach { (ic, k) -> Row(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically) { Ic(ic, 18.dp, Muted); Txt(p.text(k), 13.sp, Muted) } } }
                Row(Modifier.padding(top = 15.dp), Arrangement.spacedBy(8.dp)) { if (can && p.str("status") in listOf("pending", "rejected")) Small(tr("Изменить"), Modifier.weight(1f), White) { Nav.go(Route.PostForm(p)) }
                    Small(tr(if (arm == id) "Точно удалить?" else "Удалить"), Modifier.weight(1f), Red) { if (arm != id) arm = id else { arm = ""; Hk.act({ box.reload() }, POST_ERR) { Hk.api.post("/app/posts/$id/delete"); Hk.say(tr("Пост удалён")) } } } }
            } } }
    } } }
}
@Composable private fun Thumb(url: String?, icon: Int) = Box(Modifier.size(72.dp).clip(RoundedCornerShape(18.dp)).background(Color(0xFF161618)), Alignment.Center) { if (url == null) Ic(icon, 25.dp, Muted) else AsyncImage(Hk.url(url), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }

@Composable fun PostFormScreen(p: JsonElement?) {
    var text by remember { mutableStateOf(p.text("body")) }; val photos = remember { mutableStateListOf<String>().apply { p?.ids("photos")?.let { addAll(it) } } }; var error by remember { mutableStateOf<String?>(null) }; var busy by remember { mutableStateOf(false) }; val max = load("myposts") { myPosts() }.value.int("maxPhotos") ?: 4
    LaunchedEffect(text, photos.size) { error = null }
    Page(tr(if (p == null) "Новый пост" else "Изменить")) {
        Txt(tr("Пост появится в ленте после проверки HealKap. Не публикуйте данные пациентов без их согласия."), 14.sp, Muted, modifier = Modifier.padding(2.dp, 4.dp, 2.dp, 14.dp))
        Block { Field("", text, { text = it.take(2000) }, tr("О чём хотите рассказать?"), single = false, minLines = 8) }
        Label(tr("Фото")); Photos(photos, max, { "/api/app/posts/photo/$it" }, "/app/posts/photos", listOf(.8f, 1f, 0f), 1600, false, POST_ERR)
        Fault(error); Btn(tr("Отправить на проверку"), Modifier.fillMaxWidth(), busy = busy) { if (text.isBlank() && photos.isEmpty()) error = tr("Напишите текст или добавьте фото") else { busy = true
            Hk.act({ busy = false }, POST_ERR) { val b = obj("body" to text.trim(), "photos" to photos.toList()); if (p == null) Hk.api.post("/app/posts", b) else Hk.api.put("/app/posts/" + p.text("id"), b); Cache.drop("myposts"); Nav.back(); if (p == null && Nav.stack.isEmpty()) Nav.go(Route.MyPosts); Hk.say(tr("Пост отправлен на проверку")) } } }
    }
}

/* ---------- мои товары ---------- */

private val GOODS_ERR = mapOf("not_pro" to "Публиковать товары могут только врачи и медцентры", "account_inactive" to "Аккаунт заблокирован, публикация недоступна", "not_in_plan" to "Публикация товаров не входит в ваш тариф", "items_limit" to "Достигнут лимит товаров вашего тарифа",
    "contacts_not_allowed" to "Уберите телефоны, ссылки и мессенджеры: покупатели пишут вам в чат HealKap", "bad_old_price" to "«Старая цена» должна быть больше цены", "bad_photos" to "Фото не загрузились, добавьте их заново", "bad_media" to "Это не фото (подойдут JPG, PNG, WebP до 2 МБ)", "no_ship_option" to "Выберите доставку или самовывоз",
    "too_many_photos" to "Слишком много фото без товара, попробуйте позже", "bad_transition" to "Статус заказа уже изменился", "reason_required" to "Укажите причину", "bad_price" to "Укажите цену числом", "currency_changed" to "Валюта изменилась. Откройте форму ещё раз", "bad_request" to "Проверьте поля формы")
suspend fun myGoods(): JsonElement = Hk.api.get("/app/market/my")

@Composable private fun Rules(m: JsonElement) { var open by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().tap { open = !open }.glass().padding(19.dp, 13.dp)) { Row(horizontalArrangement = Arrangement.spacedBy(9.dp), verticalAlignment = Alignment.CenterVertically) { Ic(R.drawable.ic_shield, 20.dp, Green); Txt(tr("Правила публикации"), 16.sp, weight = FontWeight.SemiBold) }; if (open) m.ids("rules").forEachIndexed { i, r -> Txt("${i + 1}. " + tr(r), 14.sp, Muted, modifier = Modifier.padding(top = 8.dp)) } } }

@Composable fun MyGoodsScreen() {
    val box = load("mygoods") { myGoods() }; var form by remember { mutableStateOf<JsonElement?>(null) }; var arm by remember { mutableStateOf("") }; val m0 = box.value
    if (form != null && m0 != null) { BackHandler { form = null }; GoodsForm(m0, form!!.takeIf { it.str("id") != null }, { form = null }) { form = null; box.reload() }; return }
    val left = (m0.int("limit") ?: 0) - (m0.int("used") ?: 0); val can = m0.bool("can")
    fun run(ok: String, f: suspend () -> Unit) { arm = ""; Hk.act({ box.reload(); Cache.drop("market") }, GOODS_ERR) { f(); Hk.say(tr(ok)) } }
    Page(tr("Мои товары"), actions = { if (can && left > 0) IconBtn(R.drawable.ic_plus, tr("Добавить товар")) { form = EMPTY } }) { box.Show { m -> Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (can) TopCard(tr("{1} из {2}", m.text("used"), m.text("limit")), tr("товаров по вашему тарифу")) { Small(tr(if (left > 0) "Добавить товар" else "Лимит исчерпан"), enabled = left > 0) { form = EMPTY } }
        else TopCard(tr("Публикация недоступна"), tr(if (m.str("reason") == "account_inactive") "Аккаунт заблокирован." else "Товары и чекапы публикуют врачи и медцентры, если это входит в их тариф. Тариф подключает HealKap."))
        Rules(m); val l = m.list("products")
        if (l.isEmpty()) Nothing(tr("Товаров пока нет"), tr(if (can) "Добавьте первый товар или чекап. После проверки он появится в маркетплейсе" else "Здесь будут ваши товары"))
        l.forEach { p -> val id = p.text("id"); val d = p.at("draft"); val s = d ?: p; val cur = s.str("currency") ?: p.text("currency"); val hidden = p.bool("hidden"); val note = p.text("note"); val fix = if (note.isEmpty()) "" else tr("Причина:") + " " + note + ". " + tr("Исправьте товар, и он снова уйдёт на проверку.")
            val (st, c, sub) = when { !can -> Triple("Не виден покупателям", Red, tr("Публикация недоступна на вашем тарифе. Товар сохранён и вернётся в витрину, когда она снова станет доступна.")); p.str("status") == "pending" -> Triple("На проверке", Blue, tr("HealKap проверит товар. О решении придёт уведомление.")); p.str("status") == "rejected" -> Triple("Не прошёл проверку", Red, fix); p.str("status") == "blocked" -> Triple("Снят HealKap", Red, fix)
                hidden -> Triple("Снят с продажи", Red, tr("Покупатели его не видят. Верните в продажу, когда будете готовы.")); p.bool("overLimit") -> Triple("Сверх лимита тарифа", Red, tr("Лимит витрины на вашем тарифе: {1}. Этот товар не виден.", m.text("limit"))); d != null -> Triple("В продаже · изменения на проверке", Blue, tr("Покупатели видят прежнюю версию, пока HealKap не одобрит изменения.")); note.isNotEmpty() -> Triple("В продаже", Green, tr("Изменения отклонены:") + " " + note); else -> Triple("В продаже", Green, "") }
            Block { Column(Modifier.padding(18.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(13.dp)) { Thumb((d?.ids("photos").orEmpty().ifEmpty { p.ids("photos") }).firstOrNull()?.let { "/api/app/market/photo/$it" }, R.drawable.ic_bag); Column(Modifier.weight(1f)) { Txt(s.text("title"), 16.sp, weight = FontWeight.SemiBold); Txt(tr(if (p.str("kind") == "checkup") "Чекап" else p.text("category")) + " · " + money(s.num("price") ?: 0.0, cur), 14.sp, Muted, modifier = Modifier.padding(vertical = 3.dp)); Mark(tr(st), c) } }
                if (sub.isNotEmpty()) Txt(sub, 14.sp, Muted, modifier = Modifier.padding(top = 10.dp)); if (can && cur != m.text("currency")) Txt(tr("Укажите цену в новой валюте"), 14.sp, Muted, modifier = Modifier.padding(top = 10.dp))
                Flow(Modifier.padding(top = 15.dp)) { val w = Modifier.weight(1f)
                    if (can) Small(tr("Изменить"), w, White) { form = p }; if (d != null) Small(tr("Отменить изменения"), w, White) { run("Изменения отменены") { Hk.api.post("/app/market/products/$id/draft/cancel") } }
                    if (can && p.str("status") == "published") Small(tr(if (hidden) "Вернуть в продажу" else "Снять с продажи"), w, White) { run(if (hidden) "Товар снова в продаже" else "Товар снят с продажи") { Hk.api.post("/app/market/products/$id/hide", obj("hidden" to !hidden)) } }
                    Small(tr(if (arm != id) "Удалить" else if ((p.int("openOrders") ?: 0) > 0) "Удалить? Заказы сохранятся" else "Точно удалить?"), w, Red) { if (arm != id) arm = id else run("Товар удалён") { Hk.api.post("/app/market/products/$id/delete") } } }
            } } }
    } } }
}

private class Spec(k: String = "", v: String = "") { var k by mutableStateOf(k); var v by mutableStateOf(v) }

@Composable private fun GoodsForm(m: JsonElement, p: JsonElement?, onBack: () -> Unit, onDone: () -> Unit) {
    val d = p.at("draft") ?: p; val cur = m.text("currency"); val was = d.str("currency") ?: p.str("currency"); val same = p == null || was == cur; val live = p.str("status") == "published"
    fun price(vararg k: String) = if (!same) "" else k.firstNotNullOfOrNull { d.num(it) }?.let { if (it % 1.0 == 0.0) "%.0f".format(it) else it.toString().replace('.', ',') }.orEmpty()
    fun flag(vararg k: String) = p == null || k.any { d.bool(it) }
    var check by remember { mutableStateOf(d.str("kind") == "checkup") }; var title by remember { mutableStateOf(d.text("title")) }; var cat by remember { mutableStateOf(if (d.str("kind") == "checkup") "" else d.text("category")) }; var cost by remember { mutableStateOf(price("price")) }; var old by remember { mutableStateOf(price("old_price", "oldPrice")) }; var descr by remember { mutableStateOf(d.text("descr")) }
    var stock by remember { mutableStateOf(flag("in_stock", "inStock")) }; var ship by remember { mutableStateOf(flag("delivery")) }; var pickup by remember { mutableStateOf(flag("pickup")) }; val photos = remember { mutableStateListOf<String>().apply { d?.ids("photos")?.let { addAll(it) } } }
    val specs = remember { mutableStateListOf<Spec>().apply { d.list("specs").forEach { r -> r.items().let { if (it.size == 2) add(Spec((it[0] as JsonPrimitive).content, (it[1] as JsonPrimitive).content)) } }; if (isEmpty()) add(Spec()) } }; var error by remember { mutableStateOf<String?>(null) }; var busy by remember { mutableStateOf(false) }
    fun num(s: String) = s.replace(Regex("\\s"), "").replace(',', '.')
    val re = if (cur == "USD" || cur == "EUR") Regex("\\d{1,9}(\\.\\d{1,2})?") else Regex("\\d{1,9}")   // сотые только у доллара и евро
    Page(tr(if (p == null) "Новый товар" else "Изменить товар"), onBack = onBack) {
        Txt(tr(if (live) "Изменения увидят покупатели после проверки HealKap. До этого в витрине остаётся текущая версия." else "После отправки товар проверит HealKap. О решении придёт уведомление."), 14.sp, Muted, modifier = Modifier.padding(2.dp, 4.dp, 2.dp, 14.dp))
        Tabs(listOf(tr("Товар"), tr("Чекап")), if (check) 1 else 0) { check = it == 1 }
        Label(tr("Фото"), tr("до 6, первое станет обложкой")); Photos(photos, 6, { "/api/app/market/photo/$it" }, "/app/market/photos", listOf(1f), 1200, true, GOODS_ERR)
        Gap(18.dp); Block {
            Field(tr("Название"), title, { title = it.take(120) }, tr(if (check) "Например, Чекап «Здоровое сердце»" else "Например, Ирригатор для полости рта")); Line()
            if (!check) { PickField(tr("Категория"), cat, m.ids("categories").filter { it != "Чекапы" }.map { it to tr(it) }, tr("Выберите категорию")) { cat = it }; Line() }
            Field(tr("Цена") + ", " + money(0.0, cur).drop(2), cost, { cost = it.take(12) }, "0", type = KeyboardType.Decimal); Line(); Field(tr("Старая цена"), old, { old = it.take(12) }, tr("необязательно"), type = KeyboardType.Decimal); Line()
            Field(tr("Описание"), descr, { descr = it.take(3000) }, tr(if (check) "Что входит в обследование, как подготовиться, сколько длится" else "Для чего, как пользоваться, состав"), single = false, minLines = 4)
        }
        if (!same) Txt(tr("Сейчас {1}. Укажите цену в новой валюте", money(d.num("price") ?: 0.0, was.orEmpty())), 14.sp, Muted, modifier = Modifier.padding(2.dp, 10.dp))
        Label(tr("Характеристики")); Column(verticalArrangement = Arrangement.spacedBy(9.dp)) { specs.forEach { s -> Row(horizontalArrangement = Arrangement.spacedBy(9.dp), verticalAlignment = Alignment.CenterVertically) { Small(s.k, tr("Параметр"), Modifier.weight(1f)) { s.k = it.take(80) }; Small(s.v, tr("Значение"), Modifier.weight(1f)) { s.v = it.take(80) }; Cross(tr("Убрать")) { specs.remove(s); if (specs.isEmpty()) specs.add(Spec()) } } } }
        if (specs.size < 12) Plus(tr("Добавить характеристику")) { specs.add(Spec()) }
        Label(tr("Наличие и получение")); Block {
            SwitchRow(null, tr(if (check) "Можно записаться" else "В наличии"), if (check) "" else tr("Без наличия товар виден, но заказать его нельзя"), stock) { stock = it }
            if (check) SetRow(null, tr("Проходится у вас"), note = tr("Время покупатель согласует с вами в чате"), last = true) else { SwitchRow(null, tr("Доставка"), tr("Стоимость сообщаете покупателю в чате"), ship) { ship = it }; SwitchRow(null, tr("Самовывоз"), tr("Покупатель забирает у вас"), pickup, last = true) { pickup = it } }
        }
        Fault(error); Btn(tr(if (live) "Отправить изменения на проверку" else "Отправить на проверку"), Modifier.fillMaxWidth(), busy = busy) {
            val a = num(cost); val b = num(old)
            error = when { photos.isEmpty() -> "Добавьте хотя бы одно фото"; title.trim().length < 3 -> "Название: от 3 символов"; !check && cat.isEmpty() -> "Выберите категорию"; !re.matches(a) || a.toDouble() <= 0 -> "Укажите цену числом"; b.isNotEmpty() && (!re.matches(b) || b.toDouble() <= a.toDouble()) -> "«Старая цена» должна быть больше цены"; !check && !ship && !pickup -> "Выберите доставку или самовывоз"; else -> null }?.let { tr(it) }
            if (error == null) { busy = true; Hk.scope.launch0({ busy = false }) { try {
                val body = JsonObject(obj("kind" to if (check) "checkup" else "product", "title" to title.trim(), "category" to if (check) "Чекапы" else cat, "currency" to cur, "price" to plain(a), "descr" to descr.trim(), "specs" to specs.map { listOf(it.k.trim(), it.v.trim()) }.filter { it[0].isNotEmpty() && it[1].isNotEmpty() }, "inStock" to stock, "delivery" to (!check && ship), "pickup" to (check || pickup), "photos" to photos.toList()) + ("oldPrice" to toJson(if (b.isEmpty()) null else plain(b))))
                val r = if (p == null) Hk.api.post("/app/market/products", body) else Hk.api.put("/app/market/products/" + p.text("id"), body); Hk.say(tr(if (r.bool("draft")) "Изменения отправлены на проверку" else "Товар отправлен на проверку в HealKap")); onDone() } catch (e: HkError) { error = errText(e, GOODS_ERR) } } }
        }
        Gap(14.dp); Rules(m)
    }
}
private fun plain(s: String): Number = s.toDouble().let { if (it % 1.0 == 0.0) it.toLong() else it }

/* ---------- заказы покупателей ---------- */

private val SALE = mapOf("new" to ("Новый" to Blue), "accepted" to ("Принят" to Green), "sent" to ("Отправлен" to Green), "ready" to ("Готов к получению" to Green), "done" to ("Выполнен" to Muted), "cancelled" to ("Отменён" to Red))
suspend fun mySales(): List<JsonElement> = Hk.api.get("/app/sales").list("orders")

@Composable fun SalesScreen() {
    val box = load("sales") { mySales() }; var done by remember { mutableStateOf(false) }; var cancel by remember { mutableStateOf("") }; var why by remember { mutableStateOf("") }; var busy by remember { mutableStateOf(false) }
    fun set(id: String, st: String, reason: String? = null) { if (busy) return; busy = true; Hk.act({ busy = false; box.reload() }, GOODS_ERR) { Hk.api.post("/app/sales/$id/status", obj("status" to st, "reason" to reason)); cancel = ""; Hk.say(tr(if (reason == null) "Покупатель получит уведомление" else "Заказ отменён, покупатель получит уведомление")) } }
    Page(tr("Заказы покупателей"), actions = { IconBtn(R.drawable.ic_bag, tr("Мои товары")) { Nav.go(Route.MyGoods) } }) {
        Tabs(listOf(tr("Активные"), tr("Завершённые")), if (done) 1 else 0) { done = it == 1; cancel = "" }; Gap(14.dp)
        box.Show { all -> val l = all.filter { (it.str("status") in listOf("done", "cancelled")) == done }; if (l.isEmpty()) Nothing(tr(if (done) "Завершённых заказов пока нет" else "Активных заказов нет"), tr("Когда покупатель оформит заказ, придёт уведомление"))
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) { l.forEach { o -> val id = o.text("id"); val st = o.text("status"); val (t, c) = SALE[st] ?: ("" to Muted); val peer = o.at("peer"); val cur = o.text("currency"); val pickup = o.str("ship") == "pickup"
                Block { Column(Modifier.padding(18.dp)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) { Column(Modifier.weight(1f)) { Txt(tr("Заказ {1}", "HK-" + o.text("no")), 16.sp, weight = FontWeight.Bold); Txt(listOfNotNull(instant(o.str("createdAt"))?.let { dayName(it.day()) + ", " + clock(it) }, peer.str("name") ?: tr("Аккаунт удалён")).joinToString(" · "), 13.sp, Muted, modifier = Modifier.padding(top = 2.dp)) }; Mark(tr(t), c) }
                    Box(Modifier.padding(top = 14.dp, bottom = 2.dp).fillMaxWidth().height(1.dp).background(Hair))
                    o.list("items").forEach { x -> val n = x.int("qty") ?: 1; Row(Modifier.padding(top = 8.dp), Arrangement.spacedBy(12.dp)) { Txt(x.text("title") + if (n > 1) " × $n" else "", 13.sp, Muted, modifier = Modifier.weight(1f)); Txt(money((x.num("price") ?: 0.0) * n, cur), 13.sp, weight = FontWeight.Medium) } }
                    Row(Modifier.padding(top = 8.dp)) { Txt(tr("Итого"), 13.sp, Muted, FontWeight.Bold, Modifier.weight(1f)); Txt(money(o.num("total") ?: 0.0, cur), 13.sp, weight = FontWeight.Bold) }
                    listOfNotNull(R.drawable.ic_pinf to if (pickup) tr("Самовывоз у вас") else tr("Доставка") + ": " + o.text("addr"), R.drawable.ic_docs to tr("Оплата при получении"), o.text("comment").takeIf { it.isNotEmpty() }?.let { R.drawable.ic_chat to it }, if (st == "cancelled") R.drawable.ic_end to if (o.str("cancelledBy") == "buyer") tr("Покупатель отменил заказ") else tr("Вы отменили") + (o.str("cancelReason")?.let { ": $it" } ?: "") else null)
                        .forEach { (ic, s) -> Row(Modifier.padding(top = 8.dp), Arrangement.spacedBy(10.dp)) { Ic(ic, 18.dp, Color(0xFFA9A9A9)); Txt(s, 13.sp, Muted) } }
                    if (cancel == id) { Gap(12.dp); Small(why, tr("Причина отмены, её увидит покупатель"), Modifier.fillMaxWidth()) { why = it.take(500) }; Gap(9.dp); Small(tr("Отменить заказ"), Modifier.fillMaxWidth(), Red, !busy) { if (why.trim().length < 3) Hk.say(tr("Напишите причину отмены")) else set(id, "cancelled", why.trim()) } }
                    Flow(Modifier.padding(top = 15.dp)) { val w = Modifier.weight(1f)
                        when (st) { "new" -> "accepted" to "Принять заказ"; "accepted" -> if (pickup) "ready" to "Готов к получению" else "sent" to "Отправлен"; "sent", "ready" -> "done" to "Выполнен"; else -> null }?.let { (k, x) -> Small(tr(x), w, enabled = !busy) { set(id, k) } }
                        if (peer != null) Small(tr("Написать покупателю"), w, White) { Hk.act { Nav.go(Route.Room(Hk.chats.start(peer.text("uid")))) } }
                        if (!done && cancel != id) Small(tr("Отменить"), w, Red) { cancel = id; why = "" } }
                } } } }
        }
    }
}
