package site.healk.app

import androidx.compose.foundation.background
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
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import site.healk.core.*

/* Посты врача и его прежние заказы покупателей: posts.js и seller.js сайта. Каждый пост сначала проверяет HealKap. Товары врачи не продают. */

/** Карточка сверху экрана: сколько занято или почему нельзя. */
@Composable private fun TopCard(title: String, note: String, action: (@Composable () -> Unit)? = null) = Block { Row(Modifier.padding(18.dp, 15.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) { Column(Modifier.weight(1f)) { Txt(title, 19.sp, weight = FontWeight.Bold); if (note.isNotEmpty()) Txt(note, 14.sp, Muted, modifier = Modifier.padding(top = 2.dp)) }; action?.invoke() } }
private fun JsonElement.ids(k: String) = list(k).map { (it as JsonPrimitive).content }

/** Фото в форме: добавить (с кадрированием), убрать. */
@Composable private fun Photos(ids: MutableList<String>, max: Int, url: (String) -> String, to: String, ratios: List<Float>, side: Int, words: Map<String, String>) {
    var busy by remember { mutableStateOf(false) }
    val add = photoPicker { p -> val b = Crop.ask(p.bytes, side = side, ratios = ratios) ?: return@photoPicker; busy = true; Hk.act({ busy = false }, words) { ids.add(Hk.api.upload(to, b).text("id")) }.join() }
    Flow { ids.toList().forEach { id -> Box(Modifier.size(94.dp).clip(RoundedCornerShape(20.dp)).background(Color(0xFF161618))) {
            AsyncImage(Hk.url(url(id)), tr("Фото"), Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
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
        Label(tr("Фото")); Photos(photos, max, { "/api/app/posts/photo/$it" }, "/app/posts/photos", listOf(.8f, 1f, 0f), 1600, POST_ERR)
        Fault(error); Btn(tr("Отправить на проверку"), Modifier.fillMaxWidth(), busy = busy) { if (text.isBlank() && photos.isEmpty()) error = tr("Напишите текст или добавьте фото") else { busy = true
            Hk.act({ busy = false }, POST_ERR) { val b = obj("body" to text.trim(), "photos" to photos.toList()); if (p == null) Hk.api.post("/app/posts", b) else Hk.api.put("/app/posts/" + p.text("id"), b); Cache.drop("myposts"); Nav.back(); if (p == null && Nav.stack.isEmpty()) Nav.go(Route.MyPosts); Hk.say(tr("Пост отправлен на проверку")) } } }
    }
}

/* ---------- заказы покупателей: новые не приходят, прежние врач доводит до конца ---------- */

private val SALE_ERR = mapOf("bad_transition" to "Статус заказа уже изменился", "reason_required" to "Укажите причину", "bad_request" to "Проверьте поля формы")
private val SALE = mapOf("new" to ("Новый" to Blue), "accepted" to ("Принят" to Green), "sent" to ("Отправлен" to Green), "ready" to ("Готов к получению" to Green), "done" to ("Выполнен" to Muted), "cancelled" to ("Отменён" to Red))
suspend fun mySales(): List<JsonElement> = Hk.api.get("/app/sales").list("orders")

@Composable fun SalesScreen() {
    val box = load("sales") { mySales() }; var done by remember { mutableStateOf(false) }; var cancel by remember { mutableStateOf("") }; var why by remember { mutableStateOf("") }; var busy by remember { mutableStateOf(false) }
    fun set(id: String, st: String, reason: String? = null) { if (busy) return; busy = true; Hk.act({ busy = false; box.reload() }, SALE_ERR) { Hk.api.post("/app/sales/$id/status", obj("status" to st, "reason" to reason)); cancel = ""; Hk.say(tr(if (reason == null) "Покупатель получит уведомление" else "Заказ отменён, покупатель получит уведомление")) } }
    Page(tr("Заказы покупателей")) {
        Tabs(listOf(tr("Активные"), tr("Завершённые")), if (done) 1 else 0) { done = it == 1; cancel = "" }; Gap(14.dp)
        box.Show { all -> val l = all.filter { (it.str("status") in listOf("done", "cancelled")) == done }; if (l.isEmpty()) Nothing(tr(if (done) "Завершённых заказов пока нет" else "Активных заказов нет"), tr("Когда покупатель оформит заказ, придёт уведомление"))
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) { l.forEach { o -> val id = o.text("id"); val st = o.text("status"); val (t, c) = SALE[st] ?: ("" to Muted); val peer = o.at("peer"); val cur = o.text("currency"); val pickup = o.str("ship") == "pickup"
                Block { Column(Modifier.padding(18.dp)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) { Column(Modifier.weight(1f)) { Txt(tr("Заказ {1}", "HK-" + o.text("no")), 16.sp, weight = FontWeight.Bold); Txt(listOfNotNull(instant(o.str("createdAt"))?.let { dayName(it.day()) + ", " + clock(it) }, peer.str("name") ?: tr("Аккаунт удалён")).joinToString(" · "), 13.sp, Muted, modifier = Modifier.padding(top = 2.dp)) }; Mark(tr(t), c) }
                    Box(Modifier.padding(top = 14.dp, bottom = 2.dp).fillMaxWidth().height(1.dp).background(Hair))
                    o.list("items").forEach { x -> val n = x.int("qty") ?: 1; Row(Modifier.padding(top = 8.dp), Arrangement.spacedBy(12.dp)) { Txt(x.text("title") + if (n > 1) " × $n" else "", 13.sp, Muted, modifier = Modifier.weight(1f)); Txt(money((x.num("price") ?: 0.0) * n, cur), 13.sp, weight = FontWeight.Medium) } }
                    Row(Modifier.padding(top = 8.dp)) { Txt(tr("Итого"), 13.sp, Muted, FontWeight.Bold, Modifier.weight(1f)); Txt(money(o.num("total") ?: 0.0, cur), 13.sp, weight = FontWeight.Bold) }
                    listOfNotNull(R.drawable.ic_pinf to if (pickup) tr("Самовывоз у вас") + (o.at("place")?.takeIf { !it.bool("only") }?.let { "\n" + tr(it.text("name")) } ?: "") else tr("Доставка") + ": " + o.text("addr"), R.drawable.ic_docs to tr("Оплата при получении"), o.text("comment").takeIf { it.isNotEmpty() }?.let { R.drawable.ic_chat to it }, if (st == "cancelled") R.drawable.ic_end to if (o.str("cancelledBy") == "buyer") tr("Покупатель отменил заказ") else tr("Вы отменили") + (o.str("cancelReason")?.let { ": $it" } ?: "") else null)
                        .forEach { (ic, s) -> Row(Modifier.padding(top = 8.dp), Arrangement.spacedBy(10.dp)) { Ic(ic, 18.dp, Color(0xFFA9A9A9)); Txt(s, 13.sp, Muted) } }
                    if (cancel == id) { Gap(12.dp); Small(why, tr("Причина отмены, её увидит покупатель"), Modifier.fillMaxWidth()) { why = it.take(500) }; Gap(9.dp); Small(tr("Отменить заказ"), Modifier.fillMaxWidth(), Red, !busy) { if (why.trim().length < 3) Hk.say(tr("Напишите причину отмены")) else set(id, "cancelled", why.trim()) } }
                    Flow(Modifier.padding(top = 15.dp)) { val w = Modifier.weight(1f)
                        when (st) { "new" -> "accepted" to "Принять заказ"; "accepted" -> if (pickup) "ready" to "Готов к получению" else "sent" to "Отправлен"; "sent", "ready" -> "done" to "Выполнен"; else -> null }?.let { (k, x) -> Small(tr(x), w, enabled = !busy) { set(id, k) } }
                        if (peer != null) Small(tr("Написать покупателю"), w, White) { Access.gate { Hk.act { Nav.go(Route.Room(Hk.chats.start(peer.text("uid")))) } } }
                        if (!done && cancel != id) Small(tr("Отменить"), w, Red) { cancel = id; why = "" } }
                } } } }
        }
    }
}
