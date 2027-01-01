package site.healk.app

import kotlinx.coroutines.flow.drop
import androidx.compose.runtime.snapshotFlow
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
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
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.border
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.ui.text.style.TextDecoration
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay

/** Корзина и избранные товары хранятся в аккаунте и одинаковы на всех устройствах. */
object Cart {
    var qty by mutableStateOf<Map<String, Int>>(emptyMap()); private set
    var favs by mutableStateOf<Set<String>>(emptySet()); private set
    /** Насколько лайки на экране ушли от тех, что прислал сервер: лайк демо товара это «В избранное». */
    private var more by mutableStateOf<Map<String, Int>>(emptyMap())
    fun likes(p: JsonElement) = (p.int("likes") ?: 0) + (more[p.text("id")] ?: 0)
    fun counted() { if (changes.isEmpty()) more = emptyMap() }
    private var changes = LinkedHashMap<String, JsonElement>(); private var job: Job? = null

    private fun take(r: JsonElement) { if (changes.isNotEmpty()) return; qty = r.list("cart").associate { it.text("id") to (it.int("qty") ?: 1) }; favs = r.list("fav").map { (it as JsonPrimitive).content }.toSet() }
    suspend fun refresh() { if (changes.isEmpty()) take(Hk.api.get("/app/market/saved")) else push() }
    fun clear() { job?.cancel(); changes.clear(); qty = emptyMap(); favs = emptySet(); more = emptyMap() }

    private suspend fun push() {
        val sent = LinkedHashMap(changes); if (sent.isEmpty()) return
        val r = Hk.api.post("/app/market/saved", obj("items" to sent.values)); sent.forEach { (k, v) -> if (changes[k] == v) changes.remove(k) }; take(r)
    }
    private fun later() { job?.cancel(); job = Hk.scope.launch0({}) { delay(500); push() } }

    fun set(p: JsonElement, n: Int) { val id = p.text("id"); val v = n.coerceIn(0, 9); qty = if (v == 0) qty - id else qty + (id to v); note(id, "qty" to v, "price" to p.num("price").takeIf { v > 0 }, "currency" to p.str("currency").takeIf { v > 0 }) }
    fun drop(id: String) { qty = qty - id; note(id, "qty" to 0) }
    fun fav(id: String) { val on = id !in favs; favs = if (on) favs + id else favs - id; more = more + (id to (more[id] ?: 0) + if (on) 1 else -1); note(id, "fav" to on) }
    private fun note(id: String, vararg f: Pair<String, Any?>) { val was = (changes[id] as? kotlinx.serialization.json.JsonObject).orEmpty(); changes[id] = kotlinx.serialization.json.JsonObject(was + obj("id" to id, *f)); later() }
}

internal suspend fun market(): JsonElement {
    val result = linkedMapOf<String, JsonElement>()
    val places = linkedMapOf<String, JsonElement>()
    val cursors = hashSetOf<String>()
    var next: String? = null
    var first: kotlinx.serialization.json.JsonObject? = null
    do {
        val page = Hk.api.get("/public/market?paged=true&limit=500" + (next?.let { "&cursor=" + android.net.Uri.encode(it) } ?: ""))
        if (page !is kotlinx.serialization.json.JsonObject || page.at("products") !is kotlinx.serialization.json.JsonArray) throw HkError("bad_answer")
        if (first == null) first = page
        for (r in page.list("products")) r.str("id")?.let { result[it] = r }
        (page.at("places") as? kotlinx.serialization.json.JsonObject)?.let { places.putAll(it) }
        next = page.str("next")
        if (next != null && !cursors.add(next)) throw HkError("bad_answer")
    } while (next != null)
    Cart.counted()
    return kotlinx.serialization.json.JsonObject(first.orEmpty() + mapOf("products" to kotlinx.serialization.json.JsonArray(result.values.toList()), "places" to kotlinx.serialization.json.JsonObject(places)))
}
@Composable private fun goods(m: JsonElement?) = remember(m, I18n.lang) { m.list("products").map { it.inLang() } }
private val seen = java.util.Collections.synchronizedSet(HashSet<String>())
private fun JsonElement.photo(i: Int = 0) = (list("photos").getOrNull(i) as? JsonPrimitive)?.let { Hk.url("/api/public/market/photo/" + it.content) }
@Composable private fun Photo(p: JsonElement, i: Int, modifier: Modifier, fit: Boolean = false) = Box(modifier.background(Color(0xFF161618)), Alignment.Center) { Ic(R.drawable.ic_bag, 28.dp, Dim); p.photo(i)?.let { AsyncImage(it, p.text("title"), Modifier.fillMaxSize(), contentScale = if (fit) ContentScale.Fit else ContentScale.Crop) } }
@Composable private fun Old(p: JsonElement) = p.num("oldPrice")?.let { androidx.compose.material3.Text(money(it, p.text("currency")), color = Muted, fontSize = 12.sp, textDecoration = TextDecoration.LineThrough) }

@Composable fun MarketScreen() {
    val m = load("market") { market() }; val dir = load("dir") { directory() }; val who = remember(dir.value) { dir.value.orEmpty().associateBy { it.str("id") } }; LaunchedEffect(Unit) { runCatching { Cart.refresh() } }
    var cat by remember { mutableStateOf("") }; var liked by remember { mutableStateOf(false) }; var filter by remember { mutableStateOf(false) }
    var q by remember { mutableStateOf("") }; var sort by remember { mutableStateOf("new") }; val words = q.trim().lowercase().removePrefix("@").split(' ').filter { it.isNotEmpty() }
    // Ищем по названию, категории, продавцу и его городу. Сервер отдаёт новые первыми, демо товары последними; по цене сравниваем внутри одной валюты.
    val all = goods(m.value); val shown = all.filter { p -> (cat.isEmpty() || p.str("category") == cat) && (!liked || p.str("id") in Cart.favs) && (words.isEmpty() || p.at("seller").let { s -> val by = who[s.str("uid")]
        listOf(p.text("title"), p.text("titleRu"), p.text("category"), tr(p.text("category")), if (p.str("kind") == "checkup") tr("Чекап") else "", s.text("name"), s.text("login"), by.text("city"), by.text("cityWords")) }.let { t -> words.all { w -> t.any { it.lowercase().contains(w) } } }) }
        .let { l -> if (sort == "new") l else l.sortedWith(compareBy<JsonElement>({ it.bool("demo") }, { it.text("currency") }).thenBy { (it.num("price") ?: 0.0) * if (sort == "high") -1 else 1 }) }
    val now = remember { rowTurn() }; val promo = remember(all) { all.filter { it.bool("promo") }.groupBy { it.at("seller").str("uid") }.values.flatMap { it.take(3) }.toSet().let { keep -> withDemo(all.filter { it in keep || it.bool("demo") }, now) { it.bool("demo") } } }   // не больше трёх от одного продавца, свободные места занимают демо товары, как на сайте
    // Верх стоит на месте: содержимое уходит под него, как в ленте.
    Column(Modifier.fillMaxSize()) {
        Top(tr("HealMarket"), false) {
            IconBtn(R.drawable.ic_filter, tr("Категории"), color = if (cat.isEmpty() && sort == "new") White else Blue) { filter = true }
            if (!Hk.pro) IconBtn(if (liked) R.drawable.ic_heartf else R.drawable.ic_heart, tr("Избранные товары"), color = if (liked) Red else White, dot = Cart.favs.count { f -> all.any { it.str("id") == f } }) { liked = !liked }
            IconBtn(R.drawable.ic_bag, tr("Корзина"), dot = Cart.qty.values.sum()) { Nav.go(Route.Cart) }
        }
        if (promo.isNotEmpty() && cat.isEmpty() && !liked) Capsules(promo, CAPS_MARKET, { it.text("id") }, Modifier.padding(bottom = 10.dp)) { p -> Row(Modifier.tap { Nav.go(Route.Product(p.text("id"))) }.glass(Pill).padding(6.dp, 5.dp, 17.dp, 5.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) { Photo(p, 0, Modifier.size(38.dp).clip(CircleShape)); Column { Txt(p.text("title") + if (p.bool("demo")) DEMO else "", 15.sp, weight = FontWeight.SemiBold, lines = 1, modifier = Modifier.widthIn(max = if (p.bool("demo")) 230.dp else 180.dp)); Txt(money(p.num("price") ?: 0.0, p.text("currency")), 13.sp, weight = FontWeight.SemiBold) } } }
        SearchField(q, tr("Товар, категория или продавец"), Modifier.fillMaxWidth().padding(horizontal = 14.dp)) { q = it }
        val at = rememberLazyGridState(); LaunchedEffect(at) { snapshotFlow { listOf(q, cat, sort, liked) }.drop(1).collect { at.scrollToItem(0) } }
        LazyVerticalGrid(GridCells.Fixed(2), Modifier.weight(1f).fillMaxWidth().padding(top = 2.dp).underTop { if (at.firstVisibleItemIndex > 0) 999 else at.firstVisibleItemScrollOffset }, at, PaddingValues(14.dp, 8.dp, 14.dp, 130.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            if (words.isNotEmpty() && shown.isNotEmpty()) item(span = { GridItemSpan(2) }) { Txt(tr("Найдено: {1}", shown.size), 13.sp, Muted, modifier = Modifier.padding(start = 6.dp)) }
            if (cat.isNotEmpty()) item(span = { GridItemSpan(2) }) { Row(verticalAlignment = Alignment.CenterVertically) { Txt(tr(cat), 15.sp, weight = FontWeight.SemiBold, modifier = Modifier.weight(1f).padding(start = 6.dp)); Link(tr("Показать все"), size = 13.5.sp) { cat = "" } } }
            if (shown.isEmpty()) item(span = { GridItemSpan(2) }) { m.Show { if (words.isNotEmpty()) Empty(tr("Ничего не нашли"), tr("Попробуйте другое слово или сбросьте фильтры"), action = tr("Сбросить фильтры")) { q = ""; cat = ""; sort = "new"; liked = false } else if (liked) Empty(tr("В избранном пока пусто"), tr("Нажмите на сердечко у товара, чтобы сохранить его")) else if (cat.isEmpty()) Empty(tr("Пока нет товаров"), tr("Здесь появятся товары и чекапы медцентров. Каждый проверен HealKap")) else Empty(tr("В этой категории пока нет товаров"), tr("Выберите другую категорию в фильтрах")) } }
            items(shown, { it.text("id") }) { p -> Column(Modifier.tap { Nav.go(Route.Product(p.text("id"))) }.glass(RoundedCornerShape(31.dp))) {
                val s = p.at("seller")
                Box { Photo(p, 0, Modifier.fillMaxWidth().aspectRatio(1f / 1.2f)); val old = p.num("oldPrice"); val pr = p.num("price") ?: 0.0; val by = who[s.str("uid")]
                    Row(Modifier.fillMaxWidth().background(androidx.compose.ui.graphics.Brush.verticalGradient(listOf(Color(0x99000000), Color.Transparent))).tap(by != null) { Nav.go(Route.Person(s.text("uid"))) }.padding(12.dp, 11.dp, 10.dp, 24.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) { Avatar(s.text("name"), s.str("avatar"), 26.dp, true); Txt(s.text("name"), 13.sp, weight = FontWeight.SemiBold, lines = 1, modifier = Modifier.weight(1f, false)); by?.let { Badge(it.ticked(), it.text("plan"), it.bool("celebrity"), 16.dp) } }
                    (if (old != null) "−${Math.round((1 - pr / old) * 100)}%" else if (p.str("kind") == "checkup") tr("Чекап") else null)?.let { Box(Modifier.align(Alignment.BottomStart).padding(10.dp).clip(Pill).background(if (old != null) RedBtn else Blue).padding(9.dp, 3.dp)) { Txt(it, 12.sp, weight = FontWeight.Bold) } } }
                Column(Modifier.padding(12.dp, 10.dp, 12.dp, 12.dp)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(7.dp), verticalAlignment = Alignment.CenterVertically) { Txt(money(p.num("price") ?: 0.0, p.text("currency")), 16.sp, weight = FontWeight.Bold); Old(p) }
                    Box(Modifier.height(40.dp)) { Txt(p.text("title"), 13.sp, Color(0xD1FFFFFF), lines = 2) }; p.int("views")?.let { v -> Gap(6.dp); Stats(v, Cart.likes(p)) }; Gap(8.dp)
                    val id = p.text("id"); val on = id in Cart.qty
                    Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) { IconBtn(if (id in Cart.favs) R.drawable.ic_heartf else R.drawable.ic_heart, tr("В избранное"), 45.dp, if (id in Cart.favs) Red else White) { Cart.fav(id) }
                        if (p.bool("inStock")) IconBtn(if (on) R.drawable.ic_check1 else R.drawable.ic_bag, tr(if (on) "Убрать из корзины" else "В корзину"), 45.dp, fill = if (on) Blue else Glass) { Cart.set(p, if (on) 0 else 1) } else Txt(tr(if (p.bool("demo")) "Не продаётся" else "Нет в наличии"), 12.sp, Muted) }
                }
            } }
        }
    }
    if (filter) Sheet({ filter = false }) { Column(Modifier.scroll()) { Title(tr("Сортировка")); Block { val l = listOf("new" to "Сначала новые", "low" to "Сначала дешевле", "high" to "Сначала дороже"); l.forEachIndexed { i, (k, t) -> SetRow(null, tr(t), last = i == l.lastIndex, right = { if (k == sort) Ic(R.drawable.ic_check1, 18.dp, Blue) }) { sort = k; filter = false } } }; Title(tr("Категории")); Block { val l = listOf("") + m.value.list("categories").map { (it as JsonPrimitive).content }; l.forEachIndexed { i, c -> SetRow(null, tr(c.ifEmpty { "Все" }), last = i == l.lastIndex, right = { if (c == cat) Ic(R.drawable.ic_check1, 18.dp, Blue) }) { cat = c; filter = false } } } } }
}

@Composable fun Stepper(n: Int, onChange: (Int) -> Unit) = Row(Modifier.height(40.dp).glass(Pill), verticalAlignment = Alignment.CenterVertically) {
    Box(Modifier.size(42.dp).tap(label = tr("Меньше")) { onChange(n - 1) }, Alignment.Center) { Ic(if (n == 1) R.drawable.ic_trash else R.drawable.ic_minus, 17.dp) }
    Txt("$n", 15.sp, weight = FontWeight.SemiBold, align = TextAlign.Center, modifier = Modifier.widthIn(min = 18.dp)); Box(Modifier.size(42.dp).tap(n < 9, tr("Больше")) { onChange(n + 1) }, Alignment.Center) { Ic(R.drawable.ic_plus, 17.dp) }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable fun ProductScreen(id: String) {
    val m = load("market") { market() }; val dir = load("dir") { directory() }; val p = goods(m.value).find { it.str("id") == id }
    if (p == null) { Column { Top(""); m.Show { Empty(tr("Товар больше не продаётся")) } }; return }
    val s = p.at("seller"); val check = p.str("kind") == "checkup"; val n = Cart.qty[id] ?: 0; val stock = p.bool("inStock"); val demo = p.bool("demo"); val photos = p.list("photos").size
    if (demo) LaunchedEffect(id) { if (seen.add(id)) runCatching { Hk.api.post("/app/demo776/goods/$id/view") } }   // просмотр от человека один раз
    Page(tr(p.text("category")), bottom = { Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
        IconBtn(if (id in Cart.favs) R.drawable.ic_heartf else R.drawable.ic_heart, tr("В избранное"), 50.dp, if (id in Cart.favs) Red else White) { Cart.fav(id) }
        if (!stock) Btn(tr(if (demo) "Не продаётся" else "Нет в наличии"), Modifier.weight(1f), Kind.GLASS, enabled = false) {} else if (n > 0) { Stepper(n) { Cart.set(p, it) }; Btn(tr("Перейти в корзину"), Modifier.weight(1f)) { Nav.go(Route.Cart) } }
        else Btn(tr("В корзину") + " · " + money(p.num("price") ?: 0.0, p.text("currency")), Modifier.weight(1f)) { Cart.set(p, 1) }
    } }) {
        if (photos > 0) { val pg = rememberPagerState { photos }
            Box { HorizontalPager(pg, Modifier.fillMaxWidth().aspectRatio(1f).clip(Card)) { i -> Photo(p, i, Modifier.fillMaxSize().tap { Nav.go(Route.Photo(p.photo(i))) }) }
                if (photos > 1) Row(Modifier.align(Alignment.BottomCenter).padding(12.dp), Arrangement.spacedBy(5.dp)) { repeat(photos) { Box(Modifier.size(6.dp).clip(CircleShape).background(if (it == pg.currentPage) White else Color(0x66FFFFFF))) } } } }
        Gap(16.dp); Row(horizontalArrangement = Arrangement.spacedBy(9.dp), verticalAlignment = Alignment.CenterVertically) { Txt(money(p.num("price") ?: 0.0, p.text("currency")), 24.sp, weight = FontWeight.Bold); Old(p) }
        Txt(p.text("title"), 18.sp, weight = FontWeight.SemiBold, modifier = Modifier.padding(vertical = 4.dp)); Txt(if (demo) tr("Демо товар, купить нельзя") else tr(if (!stock) "Нет в наличии" else if (check) "Можно записаться" else "В наличии") + " · " + tr("Проверено HealKap"), 13.5.sp, if (stock) Green else Muted); p.int("views")?.let { v -> Stats(v, Cart.likes(p), Modifier.padding(top = 6.dp)) }; Gap(14.dp)
        Block {
            val known = dir.value?.any { it.str("id") == s.str("uid") } == true
            Row(Modifier.fillMaxWidth().tap(known) { Nav.go(Route.Person(s.text("uid"))) }.padding(14.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) { Avatar(s.text("name"), s.str("avatar"), 44.dp, true); Column(Modifier.weight(1f)) { Txt(tr(if (check) "Проводит" else "Продавец"), 12.5.sp, Muted); Txt(s.text("name"), 15.5.sp, weight = FontWeight.SemiBold, lines = 1) }; if (known) Ic(R.drawable.ic_chev, 18.dp, Muted) }; if (!demo) Line()
            if (!demo) SetRow(R.drawable.ic_chat, tr("Написать продавцу"), last = true) { Access.gate { Hk.act { Nav.go(Route.Room(Hk.chats.start(s.text("uid")))) } } }
        }; Gap(10.dp)
        if (!demo) Block {
            if (check) SetRow(R.drawable.ic_pin, tr("Проходится у продавца"), note = tr("время согласуете в чате")) else { if (p.bool("delivery")) SetRow(R.drawable.ic_truck, tr("Доставка"), note = tr("стоимость уточните в чате с продавцом")); if (p.bool("pickup")) SetRow(R.drawable.ic_pin, tr("Самовывоз у продавца"), note = tr("бесплатно")) }
            SetRow(R.drawable.ic_wallet, tr("Оплата"), note = tr("При получении наличными или картой продавцу"), last = true)
        }
        if (p.text("descr").isNotEmpty()) { Title(tr("Описание")); Block { Txt(p.text("descr"), 15.sp, modifier = Modifier.padding(18.dp, 14.dp)) } }
        val specs = p.list("specs").map { r -> r.items().map { (it as JsonPrimitive).content } }.filter { it.size == 2 }
        if (specs.isNotEmpty()) { Title(tr("Характеристики")); Block { specs.forEachIndexed { i, (k, v) -> Row(Modifier.fillMaxWidth().padding(18.dp, 12.dp), Arrangement.spacedBy(14.dp)) { Txt(k, 14.sp, Muted, modifier = Modifier.weight(1f)); Txt(v, 14.sp, modifier = Modifier.weight(1f), align = TextAlign.End) }; if (i < specs.lastIndex) Line() } } }
        Gap(10.dp); if (!demo) Link(tr("Пожаловаться на товар"), Modifier.fillMaxWidth(), Muted, 13.5.sp) { Hk.act { Hk.api.post("/app/complaints", obj("targetType" to "product", "targetId" to id)); Hk.say(tr("Жалоба отправлена, спасибо")) } }
    }
}

/** Корзина, потом оформление. Сумму заказа считает сервер по своей цене, оплата при получении. */
@Composable fun CartScreen() {
    val m = load("market") { market() }; LaunchedEffect(Unit) { runCatching { Cart.refresh() } }; val all = goods(m.value)
    val known = Cart.qty.keys.mapNotNull { id -> all.find { it.str("id") == id } }; val ok = known.filter { it.bool("inStock") }; val off = known.filter { !it.bool("inStock") }; val gone = if (m.value == null) emptyList() else Cart.qty.keys.filter { id -> all.none { it.str("id") == id } }
    var pay by remember { mutableStateOf(false) }; var ship by remember { mutableStateOf("delivery") }; var addr by remember { mutableStateOf("") }; var note by remember { mutableStateOf("") }; var busy by remember { mutableStateOf(false) }; var done by remember { mutableStateOf<List<JsonElement>?>(null) }
    LaunchedEffect(Hk.me.str("id")) {
        val uid = Hk.me.str("id") ?: return@LaunchedEffect
        val key = "market-intent:$uid"
        val intent = Hk.pref(key) ?: return@LaunchedEffect
        val receipt = runCatching { Hk.api.get("/app/orders/intents/$intent").list("orders") }.getOrNull().orEmpty()
        if (receipt.isNotEmpty() && !busy && Hk.me.str("id") == uid && Hk.pref(key) == intent) {
            Hk.pref(key, null); done = receipt; Cache.drop("orders")
            runCatching { Cart.refresh() }
        }
    }
    fun q(p: JsonElement) = Cart.qty[p.text("id")] ?: 0
    val total = ok.groupBy { it.text("currency") }.map { (c, l) -> money(l.sumOf { (it.num("price") ?: 0.0) * q(it) }, c) }.joinToString(" + "); val count = ok.sumOf { q(it) }; val orders = ok.map { it.at("seller").text("uid") + it.text("currency") }.distinct().size
    val can = { k: String -> ok.isNotEmpty() && ok.all { it.bool(k) } }; if (!can(ship)) ship = if (can("delivery")) "delivery" else "pickup"
    // Самовывоз: у продавца с несколькими филиалами покупатель выбирает, где заберёт заказ. Один филиал сервер ставит без вопроса.
    var place by remember { mutableStateOf<Map<String, String>>(emptyMap()) }; val sellers = ok.map { it.at("seller") }.distinctBy { it.text("uid") }; val from = sellers.map { it to m.value.at("places").list(it.text("uid")) }.filter { it.second.size > 1 }
    val choose = ship == "pickup" && from.any { (s, l) -> l.none { it.str("id") == place[s.text("uid")] } }
    done?.let { l -> Page(tr("Заказ оформлен")) {
        Empty(tr(if (l.size > 1) "Заказы оформлены" else "Заказ оформлен") + " " + l.joinToString(", ") { "HK-" + it.text("no") }, tr("Продавец получил уведомление. Детали доставки и оплаты обсудите в чате."))
        Btn(tr("Мои заказы"), Modifier.fillMaxWidth()) { Nav.back(); Nav.go(Route.Orders) }; Gap(9.dp); Btn(tr("Вернуться к покупкам"), Modifier.fillMaxWidth(), Kind.GLASS) { Nav.back() } }; return }
    androidx.activity.compose.BackHandler(pay) { pay = false }
    if (ok.isEmpty() && off.isEmpty() && gone.isEmpty()) { Page(tr("Корзина")) { if (m.value == null) m.Show { } else Empty(tr("В корзине пока пусто"), tr("Добавьте товары в HealMarket"), action = tr("Перейти к товарам")) { Nav.tab(2) } }; return }
    if (!pay) Page(tr("Корзина") + if (count > 0) " · $count" else "", bottom = if (ok.isEmpty()) null else ({ if (orders > 1) Txt(tr("Отдельных заказов: {1}. Товары от разных продавцов или в разных валютах.", orders), 13.sp, Muted, modifier = Modifier.padding(4.dp, 0.dp, 4.dp, 10.dp)); Btn(tr("Оформить заказ") + " · " + total, Modifier.fillMaxWidth()) { Access.gate { pay = true } } })) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            (ok + off).forEach { p -> val stock = p.bool("inStock"); Row(Modifier.fillMaxWidth().alpha(if (stock) 1f else .6f).glass().padding(10.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) { Photo(p, 0, Modifier.size(84.dp).clip(RoundedCornerShape(18.dp)).tap { Nav.go(Route.Product(p.text("id"))) })
                Column(Modifier.weight(1f)) { Txt(p.text("title"), 14.5.sp, weight = FontWeight.Medium, lines = 2); Txt(p.at("seller").text("name"), 12.5.sp, Muted, lines = 1); Gap(6.dp)
                    Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) { if (stock) { Txt(money((p.num("price") ?: 0.0) * q(p), p.text("currency")), 15.5.sp, weight = FontWeight.Bold); Stepper(q(p)) { Cart.set(p, it) } } else { Txt(tr("Нет в наличии"), 14.sp, Muted); IconBtn(R.drawable.ic_trash, tr("Убрать из корзины")) { Cart.drop(p.text("id")) } } } } } }
            if (gone.isNotEmpty()) Row(Modifier.fillMaxWidth().glass().padding(16.dp, 10.dp), Arrangement.SpaceBetween, Alignment.CenterVertically) { Txt(tr("Больше не продаётся: {1}", gone.size), 14.5.sp); IconBtn(R.drawable.ic_trash, tr("Убрать из корзины")) { gone.forEach { Cart.drop(it) } } }
        }
    } else Page(tr("Оформление"), bottom = { val need = ship == "delivery" && addr.trim().length < 5
        Btn(tr(if (need) "Укажите адрес доставки" else if (choose) "Выберите филиал" else "Подтвердить заказ"), Modifier.fillMaxWidth(), busy = busy, enabled = !need && !choose) { busy = true; Hk.scope.launch0({ busy = false }) {
            // Keep the unresolved ID in the encrypted device store; no address/comment is stored.
            val uid = Hk.me.str("id") ?: throw HkError("unauthorized", 401)
            val key = "market-intent:$uid"
            val intent = Hk.pref(key) ?: java.util.UUID.randomUUID().toString().also { Hk.pref(key, it) }
            fun clearIntent() { if (Hk.pref(key) == intent) Hk.pref(key, null) }
            try { val r = Hk.api.post("/app/orders", obj("intent" to intent, "items" to ok.map { obj("id" to it.text("id"), "qty" to q(it), "price" to it.num("price"), "currency" to it.str("currency")) }, "ship" to ship, "addr" to addr.trim().takeIf { ship == "delivery" }, "places" to from.map { (s, _) -> obj("seller" to s.text("uid"), "branch" to place[s.text("uid")]) }.takeIf { ship == "pickup" && it.isNotEmpty() }, "comment" to note.trim()))
                val receipt = r.list("orders")
                check(receipt.isNotEmpty()) { "incomplete order receipt" }
                clearIntent(); if (Hk.me.str("id") == uid) { done = receipt; Cache.drop("orders"); Cart.refresh() }
            } catch (e: HkError) {
                val prior = e.data.list("orders")
                if (e.code == "order_intent_conflict" && prior.isNotEmpty()) {
                    clearIntent(); if (Hk.me.str("id") == uid) { done = prior; Cache.drop("orders"); Cart.refresh() }
                } else { m.reload(); if (e.code in listOf("price_changed", "product_unavailable", "out_of_stock")) pay = false; throw e } } } }
        Link(tr("Назад в корзину"), Modifier.fillMaxWidth(), Muted) { pay = false }
    }) {
        Title(tr("Получение")); Block {
            listOf(Triple("delivery", R.drawable.ic_truck, "Доставка"), Triple("pickup", R.drawable.ic_pin, "Самовывоз у продавца")).forEach { (k, ic, t) -> SetRow(ic, tr(t), note = if (can(k)) "" else tr("недоступно для товаров в корзине"), color = if (can(k)) White else Muted, right = { if (ship == k) Ic(R.drawable.ic_check1, 18.dp, Blue) }, onClick = if (can(k)) ({ ship = k }) else null) }
            if (ship == "delivery") { Field(tr("Адрес"), addr, { addr = it.take(300) }, tr("Город, улица, дом, квартира")); Line() }
            else from.forEach { (s, l) -> val uid = s.text("uid"); SetRow(R.drawable.ic_pinf, tr("Выберите филиал"), note = if (sellers.size > 1) s.text("name") else "")
                l.forEach { b -> SetRow(null, tr(b.text("name")), note = b.text("address"), right = { if (place[uid] == b.str("id")) Ic(R.drawable.ic_check1, 18.dp, Blue) }) { place = place + (uid to b.text("id")) } } }
            Txt(tr(if (ship == "delivery") "Стоимость и срок доставки продавец сообщит в чате" else if (from.size == sellers.size) "Время получения продавец сообщит в чате" else "Адрес и время получения продавец сообщит в чате"), 13.5.sp, Muted, modifier = Modifier.padding(18.dp, 12.dp))
        }
        Title(tr("Комментарий продавцу")); Block { Field("", note, { note = it.take(500) }, tr("Например, удобное время"), single = false) }
        Title(tr("Оплата")); Block { SetRow(R.drawable.ic_wallet, tr("При получении наличными или картой продавцу"), last = true) }
        Title(tr("Итого")); Block { SetRow(null, tr("Товары ({1})", count), value = total, last = true) }
    }
}

private val ORDER = mapOf("new" to ("Ждёт продавца" to Muted), "accepted" to ("Принят" to Green), "sent" to ("Отправлен" to Green), "ready" to ("Готов к получению" to Green), "done" to ("Выполнен" to Muted), "cancelled" to ("Отменён" to Red))

@Composable fun OrdersScreen() {
    val box = load("orders") { Hk.api.get("/app/orders").list("orders") }; val m = load("market") { market() }; var open by remember { mutableStateOf("") }; var cancel by remember { mutableStateOf<JsonElement?>(null) }
    Column(Modifier.fillMaxSize()) { Top(tr("Мои заказы")); box.Show { l -> if (l.isEmpty()) Box(Modifier.padding(horizontal = 23.dp)) { Nothing(tr("Заказов пока нет"), tr("Выберите товары в HealMarket"), tr("Перейти к товарам")) { Nav.tab(2) } } else TopList(contentPadding = PaddingValues(23.dp, 6.dp, 23.dp, 130.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) { items(l, { it.text("id") }) { o ->
        val (st, col) = ORDER[o.text("status")] ?: ("" to Muted); val its = o.list("items"); val n = its.sumOf { it.int("qty") ?: 1 }; val peer = o.at("peer"); val cur = o.text("currency"); val more = open == o.text("id")
        Block { Column(Modifier.padding(16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) { Column(Modifier.weight(1f)) { Txt(tr("Заказ {1}", "HK-" + o.text("no")), 16.sp, weight = FontWeight.Bold); Txt(listOfNotNull(instant(o.str("createdAt"))?.let { dayName(it.day()) + ", " + clock(it) }, peer.str("name")).joinToString(" · "), 12.5.sp, Muted, lines = 1) }; if (st.isNotEmpty()) Txt(tr(st), 13.sp, col, FontWeight.SemiBold) }
            Row(Modifier.padding(vertical = 12.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) { its.take(4).forEach { x -> val p = m.value.list("products").find { it.str("id") == x.str("id") }; if (p != null) Photo(p, 0, Modifier.size(50.dp).clip(RoundedCornerShape(14.dp))) else Box(Modifier.size(50.dp).glass(RoundedCornerShape(14.dp)), Alignment.Center) { Ic(R.drawable.ic_bag, 20.dp, Muted) } }; Spacer(Modifier.weight(1f)); Column(horizontalAlignment = Alignment.End) { Txt(plural(n, "{1} товар", "{1} товара", "{1} товаров"), 12.5.sp, Muted); Txt(money(o.num("total") ?: 0.0, cur), 16.sp, weight = FontWeight.Bold) } }
            if (more) Column(Modifier.padding(bottom = 12.dp), Arrangement.spacedBy(6.dp)) {
                its.forEach { x -> val k = x.int("qty") ?: 1; Row { Txt(x.text("title") + if (k > 1) " × $k" else "", 14.sp, modifier = Modifier.weight(1f)); Txt(money((x.num("price") ?: 0.0) * k, cur), 14.sp) } }
                Txt(if (o.str("ship") == "pickup") o.at("place").let { p -> listOf(tr("Самовывоз у продавца"), if (p.bool("only")) "" else tr(p.text("name")), p.text("address")).filter { it.isNotEmpty() }.joinToString("\n") } else tr("Доставка") + ": " + o.text("addr"), 13.5.sp, Muted); Txt(tr("Оплата при получении"), 13.5.sp, Muted); if (o.text("comment").isNotEmpty()) Txt(o.text("comment"), 13.5.sp, Muted)
                if (o.str("status") == "cancelled") Txt(if (o.str("cancelledBy") == "buyer") tr("Вы отменили заказ") else tr("Отменён продавцом") + (o.str("cancelReason")?.let { ": $it" } ?: ""), 13.5.sp, Muted)
            }
            val rv = o.at("review"); if (rv != null) Row(Modifier.padding(bottom = 10.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) { Txt(tr(if (rv.str("status") == "pending") "На проверке" else "Ваша оценка"), 13.sp, Muted); Stars(rv.int("rating") ?: 0, 14.dp) }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { Btn(tr(if (more) "Свернуть" else "Подробнее"), Modifier.weight(1f), Kind.GLASS, height = 42.dp) { open = if (more) "" else o.text("id") }
                if (o.str("status") == "new") Btn(tr("Отменить"), Modifier.weight(1f), Kind.RED, height = 42.dp) { cancel = o } else if (o.str("status") == "done" && rv == null && peer != null) Btn(tr("Оставить отзыв"), Modifier.weight(1f), height = 42.dp) { Nav.go(Route.Review("order", o.text("id"), peer.text("name"))) }
                if (peer != null) IconBtn(R.drawable.ic_chat, tr("Написать продавцу")) { Access.gate { Hk.act { Nav.go(Route.Room(Hk.chats.start(peer.text("uid")))) } } } }
        } } } } } }
    cancel?.let { o -> Ask(tr("Точно отменить?"), tr("Заказ {1}", "HK-" + o.text("no")), tr("Отменить заказ"), true, tr("Назад"), { cancel = null }) { Hk.act { Hk.api.post("/app/orders/${o.text("id")}/cancel"); box.reload(); Hk.say(tr("Заказ отменён")) } } }
}
