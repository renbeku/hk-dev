package site.healk.app

import android.net.Uri
import androidx.annotation.OptIn
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.common.MediaItem
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.ByteArrayDataSource
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.ProgressiveMediaSource
import androidx.media3.ui.PlayerView
import coil3.compose.AsyncImage
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import site.healk.core.at
import site.healk.core.bool
import site.healk.core.instant
import site.healk.core.int
import site.healk.core.items
import site.healk.core.list
import site.healk.core.obj
import site.healk.core.str
import site.healk.core.text
import site.healk.core.toJson

suspend fun directory(): List<JsonElement> = Hk.api.get("/app/directory").items()

@Composable fun Bell() = IconBtn(R.drawable.ic_bell, tr("Уведомления"), dot = Hk.unreadNotes) { Nav.go(Route.Notes) }

/** Бегущая строка медцентров вверху ленты и поиска. */
@Composable fun Clinics(all: List<JsonElement>) {
    val list = all.filter { it.str("kind") == "clinic" }
    if (list.isNotEmpty()) LazyRow(contentPadding = PaddingValues(horizontal = 14.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(bottom = 14.dp)) {
        items(list, { it.text("id") }) { c -> Row(Modifier.tap { Nav.go(Route.Person(c.text("id"))) }.glass(Pill).padding(5.dp, 5.dp, 16.dp, 5.dp), Arrangement.spacedBy(9.dp), Alignment.CenterVertically) {
            Avatar(c.text("name"), c.str("avatar"), 34.dp, true); Column { Txt(c.text("name"), 13.5.sp, weight = FontWeight.SemiBold, lines = 1); Txt(c.text("city"), 11.5.sp, Muted, lines = 1) }
        } }
    }
}

@kotlin.OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)
@Composable fun FeedScreen() {
    var posts by remember { mutableStateOf(Cache.get<List<JsonElement>>("feed")) }; var error by remember { mutableStateOf<String?>(null) }; var end by remember { mutableStateOf(false) }; var busy by remember { mutableStateOf(false) }; var n by remember { mutableIntStateOf(0) }
    val dir = load("dir") { directory() }; val state = rememberLazyListState()
    LaunchedEffect(n) { try { posts = Hk.api.get("/app/hk/feed?limit=20").items().also { Cache.put("feed", it); end = it.size < 20 }; error = null } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (e: Exception) { error = errText(e) } finally { busy = false } }
    LaunchedEffect(state) { snapshotFlow { state.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0 }.collect { i ->
        val now = posts ?: return@collect
        if (!end && i >= now.size - 3) runCatching { Hk.api.get("/app/hk/feed?limit=20&before=" + Uri.encode(now.last().text("created_at"))).items() }.getOrNull()?.let { more -> end = more.isEmpty(); posts = (now + more).distinctBy { it.text("id") } }
    } }
    Views(posts)
    PullToRefreshBox(busy, { busy = true; n++; dir.reload() }, Modifier.fillMaxSize()) {
        LazyColumn(Modifier.fillMaxSize(), state, contentPadding = PaddingValues(bottom = 110.dp)) {
            item { Top("HealKap", false) { Bell() } }
            item { Clinics(dir.value.orEmpty()) }
            val list = posts
            if (list == null) item { if (error != null) Empty(tr("Не удалось загрузить"), error!!, action = tr("Повторить")) { n++ } else Box(Modifier.fillMaxWidth().padding(60.dp), Alignment.Center) { Spin() } }
            else if (list.isEmpty()) item { Empty(tr("Пока нет публикаций"), tr("Новости HealKap, врачей и медцентров появятся здесь")) }
            else items(list, { it.text("id") }) { p -> PostCard(p, dir.value.orEmpty(), onChange = { x -> posts = posts?.map { if (it.text("id") == x.text("id")) x else it }; Cache.put("feed", posts!!) }) { Nav.go(Route.Post(p.text("id"))) } }
        }
    }
}

/** Просмотры: каждый показанный пост считается один раз. */
private val viewed = java.util.Collections.synchronizedSet(HashSet<String>())
@Composable private fun Views(posts: List<JsonElement>?) = LaunchedEffect(posts) { val ids = posts.orEmpty().take(30).map { it.text("id") }.filter { viewed.add(it) }; if (ids.isNotEmpty()) runCatching { Hk.api.post("/app/hk/posts/views", obj("ids" to ids)) } }

private fun JsonElement.with(vararg f: Pair<String, Any?>) = JsonObject((this as JsonObject) + f.associate { it.first to toJson(it.second) })

@Composable fun PostCard(p: JsonElement, dir: List<JsonElement>, full: Boolean = false, onChange: (JsonElement) -> Unit, onOpen: () -> Unit) {
    val a = p.at("author"); val who = dir.find { it.str("id") == a.str("id") }; val media = p.list("media").filter { it.str("kind") in listOf("image", "video") }; val body = p.text("body"); var menu by remember { mutableStateOf(false) }
    fun like() {
        val on = !p.bool("liked"); onChange(p.with("liked" to on, "likes" to (p.int("likes") ?: 0) + if (on) 1 else -1))
        Hk.scope.launch0({}) { try { Hk.api.post("/app/hk/posts/${p.text("id")}/like", obj("on" to on)) } catch (e: Exception) { onChange(p); throw e } }
    }
    Column(Modifier.padding(horizontal = 12.dp).padding(bottom = 14.dp).fillMaxWidth().glass(), Arrangement.Top) {
        Row(Modifier.fillMaxWidth().background(if (media.isEmpty()) Color(0xFF0D1524) else Color.Transparent).tap(enabled = who != null) { Nav.go(Route.Person(a.text("id"))) }.padding(12.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
            Avatar(if (a == null) "HealKap" else a.text("name"), a.str("avatar"), 42.dp, a != null)
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) { Txt(if (a == null) "HealKap" else a.text("name"), 15.sp, weight = FontWeight.SemiBold, lines = 1, modifier = Modifier.weight(1f, false)); if (a == null) Badge(true, "pro", false) else who?.let { Badge(it.bool("verified"), it.text("plan"), it.bool("celebrity")) } }
                Txt(if (a == null) tr("Официальный аккаунт") else if (a.str("role") == "clinic") tr("Медцентр") else who?.text("specialty")?.let { tr(it) }?.ifEmpty { null } ?: tr("Врач"), 12.sp, Color(0xFFCFE2FF), lines = 1)
            }
            Box(Modifier.size(36.dp).tap(label = tr("Действия")) { menu = true }, Alignment.Center) { Ic(R.drawable.ic_more, 20.dp) }
        }
        if (media.isNotEmpty()) Gallery(media) { if (!p.bool("liked")) like() }
        if (body.isNotEmpty()) Box(Modifier.fillMaxWidth().then(if (media.isEmpty()) Modifier.background(Brush.verticalGradient(listOf(Color(0xFF0D1524), Color(0xFF14203A)))) else Modifier).tap(!full, onClick = onOpen).padding(20.dp, if (media.isEmpty()) 12.dp else 14.dp, 20.dp, if (media.isEmpty()) 26.dp else 8.dp)) { Txt(body, if (media.isEmpty()) 17.sp else 15.sp, lines = if (full) Int.MAX_VALUE else 9) }
        p.at("location")?.let { l -> Row(Modifier.tap { link("geo:${l.str("lat")},${l.str("lng")}?q=${l.str("lat")},${l.str("lng")}") }.padding(18.dp, 6.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) { Ic(R.drawable.ic_pin, 17.dp, Blue); Txt(l.text("label").ifEmpty { tr("Геолокация") }, 13.5.sp, Blue, lines = 1) } }
        Row(Modifier.padding(start = 10.dp, top = 4.dp), Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
            val liked = p.bool("liked")
            Act(if (liked) R.drawable.ic_heartf else R.drawable.ic_heart, "${p.int("likes") ?: 0}", tr("Нравится"), if (liked) Red else White) { like() }
            Act(R.drawable.ic_comment, p.text("comments"), tr("Комментарии"), White, onOpen)
        }
        Row(Modifier.fillMaxWidth().padding(20.dp, 2.dp, 20.dp, 14.dp), Arrangement.SpaceBetween, Alignment.CenterVertically) { Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) { Ic(R.drawable.ic_eye, 15.dp, Muted); Txt(p.text("views"), 12.sp, Muted) }; Txt(instant(p.str("created_at"))?.let { ago(it) }.orEmpty(), 12.sp, Muted) }
    }
    if (menu) Sheet({ menu = false }) { Block {
        if (body.isNotEmpty()) SetRow(R.drawable.ic_copy, tr("Скопировать текст"), right = {}) { menu = false; copy(body, tr("Текст скопирован")) }
        SetRow(R.drawable.ic_shield, tr("Пожаловаться"), last = true, right = {}) { menu = false; Hk.act { Hk.api.post("/app/complaints", obj("targetType" to "content", "targetId" to p.text("id"))); Hk.say(tr("Жалоба отправлена, спасибо")) } }
    } }
}

@Composable private fun Act(ic: Int, n: String, label: String, color: Color, onClick: () -> Unit) = Row(Modifier.height(44.dp).tap(label = label, onClick = onClick).padding(horizontal = 9.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) { Ic(ic, 23.dp, color); Txt(n, 15.sp, weight = FontWeight.Medium) }

@kotlin.OptIn(ExperimentalFoundationApi::class)
@Composable private fun Gallery(media: List<JsonElement>, onLike: (() -> Unit)? = null) {
    val pager = rememberPagerState { media.size }; var beat by remember { mutableIntStateOf(0) }
    Box(Modifier.fillMaxWidth().aspectRatio(1f).background(Color(0xFF111113))) {
        HorizontalPager(pager, Modifier.fillMaxSize()) { i -> val u = Hk.url("/api/app/hk/media/" + media[i].text("id"))!!
            if (media[i].str("kind") == "video") Video(u, null, Modifier.fillMaxSize()) else FeedPhoto(u, onLike?.let { f -> { beat++; f() } }) { Nav.go(Route.Photo(u)) }
        }
        if (media.size > 1) Row(Modifier.align(Alignment.BottomCenter).padding(10.dp), Arrangement.spacedBy(5.dp)) { repeat(media.size) { Box(Modifier.size(6.dp).clip(CircleShape).background(if (it == pager.currentPage) White else Color(0x66FFFFFF))) } }
        if (beat > 0) key(beat) { BigHeart(Modifier.align(Alignment.Center)) }
    }
}

/** Фото в посте: касание открывает на весь экран, двойное ставит «Нравится», удержание увеличивает под пальцем, пока его не отпустят. */
@Composable private fun FeedPhoto(url: String, onDouble: (() -> Unit)?, onOpen: () -> Unit) {
    var held by remember { mutableStateOf(false) }; var at by remember { mutableStateOf(TransformOrigin.Center) }
    val zoom by animateFloatAsState(if (held) 2.2f else 1f, tween(180), label = "zoom"); val like by rememberUpdatedState(onDouble); val open by rememberUpdatedState(onOpen)
    Box(Modifier.fillMaxSize().clipToBounds()
        .semantics { contentDescription = tr("Фото"); onClick { open(); true } }
        .pointerInput(Unit) { detectTapGestures(onDoubleTap = if (onDouble == null) null else { _ -> Hk.tick(); like?.invoke() }, onTap = { Hk.tick(); open() }) }
        .pointerInput(Unit) {
            fun move(p: Offset) { at = TransformOrigin((p.x / size.width).coerceIn(0f, 1f), (p.y / size.height).coerceIn(0f, 1f)) }
            detectDragGesturesAfterLongPress(onDragStart = { Hk.tick(); move(it); held = true }, onDragEnd = { held = false }, onDragCancel = { held = false }) { c, _ -> c.consume(); move(c.position) }
        }) { AsyncImage(url, null, Modifier.fillMaxSize().graphicsLayer { scaleX = zoom; scaleY = zoom; transformOrigin = at }, contentScale = ContentScale.Crop) }
}

/** Сердце поверх фото после двойного касания: появилось, постояло и погасло. */
@Composable private fun BigHeart(modifier: Modifier) {
    val t = remember { Animatable(0f) }; LaunchedEffect(Unit) { t.animateTo(1f, tween(700, easing = LinearEasing)) }
    if (t.value < 1f) Box(modifier.graphicsLayer { val v = t.value; val a = (v / .25f).coerceAtMost(1f); scaleX = .6f + .4f * a; scaleY = scaleX; alpha = if (v < .7f) a else (1f - v) / .3f }) { Ic(R.drawable.ic_heartf, 104.dp, Red) }
}

@OptIn(UnstableApi::class)
@Composable fun Video(url: String?, bytes: ByteArray?, modifier: Modifier = Modifier, start: Boolean = false) {
    val player = remember(url, bytes) { ExoPlayer.Builder(Hk.ctx).build().apply {
        val src: DataSource.Factory = if (bytes != null) DataSource.Factory { ByteArrayDataSource(bytes) } else OkHttpDataSource.Factory { Hk.api.http.newCall(it) }
        setMediaSource(ProgressiveMediaSource.Factory(src).createMediaSource(MediaItem.fromUri(url ?: "bytes:///video"))); playWhenReady = start; prepare()
    } }
    DisposableEffect(player) { onDispose { player.release() } }
    AndroidView({ PlayerView(it).apply { this.player = player; setShowNextButton(false); setShowPreviousButton(false) } }, modifier)
}

/** Пост целиком и комментарии к нему. */
@Composable fun PostScreen(id: String) {
    val dir = load("dir") { directory() }; val post = load("post$id") { Hk.api.get("/app/hk/posts/$id") }; val com = load("com$id") { Hk.api.get("/app/hk/posts/$id/comments").items() }
    var changed by remember { mutableStateOf<JsonElement?>(null) }; var text by remember { mutableStateOf("") }; var reply by remember { mutableStateOf<JsonElement?>(null) }; var busy by remember { mutableStateOf(false) }
    fun send() { if (text.isBlank() || busy) return; busy = true; Hk.act({ busy = false }) { Hk.api.post("/app/hk/posts/$id/comments", obj("body" to text.trim(), "replyTo" to reply.str("id"))); text = ""; reply = null; com.reload(); post.reload(); changed = null } }
    Column(Modifier.fillMaxSize().imePadding()) {
        Top(tr("Публикация"))
        LazyColumn(Modifier.weight(1f)) {
            item { post.Show { p -> PostCard(changed ?: p, dir.value.orEmpty(), true, { changed = it }) {} } }
            item { Title(tr("Комментарии")) }
            item { com.Show { l -> if (l.isEmpty()) Empty(tr("Комментариев пока нет"), tr("Напишите первым")) else Column { l.forEach { c -> Comment(c, { reply = c }) { com.reload() } } } } }
        }
        if (reply != null) Row(Modifier.fillMaxWidth().padding(20.dp, 4.dp), Arrangement.SpaceBetween, Alignment.CenterVertically) { Txt(tr("Ответ для") + " " + reply.at("author").text("name"), 13.sp, Muted); Box(Modifier.size(32.dp).tap(label = tr("Отменить ответ")) { reply = null }, Alignment.Center) { Ic(R.drawable.ic_close, 16.dp, Muted) } }
        Row(Modifier.navigationBarsPadding().padding(12.dp, 8.dp), Arrangement.spacedBy(8.dp), Alignment.Bottom) {
            Box(Modifier.weight(1f).glass()) { Field("", text, { text = it.take(1000) }, tr("Добавить комментарий…"), single = false) }
            IconBtn(R.drawable.ic_sendup, tr("Отправить"), 46.dp, fill = Blue, enabled = text.isNotBlank() && !busy, onClick = { send() })
        }
    }
}

@Composable private fun Comment(c: JsonElement, onReply: () -> Unit, onGone: () -> Unit) {
    var liked by remember(c) { mutableStateOf(c.bool("liked")) }; val n = (c.int("likes") ?: 0) + (if (liked) 1 else 0) - (if (c.bool("liked")) 1 else 0); val a = c.at("author"); var ask by remember { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth().padding(start = if (c.str("replyTo") != null) 46.dp else 16.dp, end = 12.dp, top = 9.dp, bottom = 9.dp), Arrangement.spacedBy(10.dp)) {
        Avatar(a.text("name"), a.str("avatar"), 36.dp)
        Column(Modifier.weight(1f)) {
            Txt(a.text("name"), 13.5.sp, weight = FontWeight.SemiBold, lines = 1); c.str("replyName")?.let { Txt(tr("Ответ для") + " " + it, 12.sp, Blue, lines = 1) }; Txt(c.text("body"), 15.sp)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) { Txt(instant(c.str("createdAt"))?.let { ago(it) }.orEmpty(), 12.sp, Muted); Link(tr("Ответить"), size = 12.5.sp, color = Muted, onClick = onReply); if (c.bool("mine")) Link(tr("Удалить"), size = 12.5.sp, color = Muted) { ask = true } }
        }
        Column(Modifier.width(40.dp).heightIn(min = 44.dp).tap(label = tr("Нравится")) { liked = !liked; Hk.go { Hk.api.post("/app/hk/comments/${c.text("id")}/like", obj("on" to liked)) } }, horizontalAlignment = Alignment.CenterHorizontally) { Spacer(Modifier.height(6.dp)); Ic(if (liked) R.drawable.ic_heartf else R.drawable.ic_heart, 18.dp, if (liked) Red else Muted); if (n > 0) Txt("$n", 11.5.sp, Muted) }
    }
    if (ask) Ask(tr("Точно удалить?"), yes = tr("Удалить"), danger = true, onNo = { ask = false }) { Hk.act { Hk.api.post("/app/hk/comments/${c.text("id")}/delete"); onGone() } }
}

/** Сообщения от HealKap: обычный список, отвечать на них нельзя. */
@Composable fun HealKapScreen() {
    val box = load("hkbox") { Hk.api.get("/app/hk/inbox").items() }
    LaunchedEffect(box.value) { box.value.orEmpty().filter { it.str("read_at") == null }.forEach { m -> runCatching { Hk.api.post("/app/hk/inbox/${m.text("id")}/read") } } }
    Column(Modifier.fillMaxSize()) {
        Top("HealKap"); Txt(tr("Официальный аккаунт"), 13.sp, Muted, modifier = Modifier.padding(start = 70.dp, bottom = 8.dp))
        LazyColumn(Modifier.fillMaxSize().navigationBarsPadding(), reverseLayout = true, contentPadding = PaddingValues(14.dp)) {
            val l = box.value
            if (l.isNullOrEmpty()) item { box.Show { Empty(tr("Сообщений пока нет")) } } else items(l, { it.text("id") }) { m ->
                Column(Modifier.padding(end = 50.dp, bottom = 10.dp).glass()) {
                    m.list("media").filter { it.str("kind") in listOf("image", "video") }.let { if (it.isNotEmpty()) Gallery(it) }
                    if (m.text("body").isNotEmpty()) Txt(m.text("body"), 15.5.sp, modifier = Modifier.padding(16.dp, 12.dp, 16.dp, 2.dp)); Txt(instant(m.str("created_at"))?.let { shortDay(it) }.orEmpty(), 11.5.sp, Muted, modifier = Modifier.padding(16.dp, 4.dp, 16.dp, 11.dp))
                }
            }
        }
    }
}
