package site.healk.app

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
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
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.transformable
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import android.Manifest
import android.location.LocationManager
import java.time.Instant
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

private fun Chat.title() = docName(role, name)
@Composable private fun preview(m: Msg): String = when {
    m.locked != null -> tr("Зашифрованное сообщение"); m.type == "photo" -> tr("Фото"); m.type == "video" -> tr("Видео"); m.type == "voice" -> tr("Голосовое сообщение"); m.type == "doc" -> m.name.ifEmpty { tr("Файл") }
    m.type == "geo" -> tr("Геолокация"); m.type == "call" -> callName(m.me, m.call); else -> m.text
}
@Composable fun callName(me: Boolean, c: JsonElement?): String { val v = c.bool("video"); val ok = c.str("result") == "answered"; return tr(if (me) (if (ok) (if (v) "Исходящий видеозвонок" else "Исходящий звонок") else if (c.str("result") == "cancelled") "Звонок отменён" else "Нет ответа") else if (ok) (if (v) "Входящий видеозвонок" else "Входящий звонок") else if (c.str("result") == "declined") "Отклонённый звонок" else "Пропущенный звонок") }
@Composable private fun seen(online: Boolean, t: Instant?): String = if (online) tr("в сети") else if (t == null) "" else { val m = (System.currentTimeMillis() - t.toEpochMilli()) / 60_000; val d = t.day(); val now = java.time.LocalDate.now()
    if (m < 1) tr("был(а) только что") else if (m < 60) tr("был(а) {1} мин назад", m) else if (d == now) tr("был(а) в {1}", clock(t)) else if (d == now.minusDays(1)) tr("был(а) вчера в {1}", clock(t)) else tr("был(а) {1}", shortDay(t)) }

@Composable fun ChatsScreen() {
    val list by Hk.chats.list.collectAsState(); var calls by remember { mutableStateOf(false) }; var q by remember { mutableStateOf("") }; var new by remember { mutableStateOf(false) }; val st by Hk.e2ee.state.collectAsState()
    val hk = load("hkbox") { Hk.api.get("/app/hk/inbox").items() }; val dir = load("dir") { directory() }; LaunchedEffect(Unit) { runCatching { Hk.chats.refresh() } }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 110.dp)) {
        item { Top(tr("Сообщения"), false) { Bell(); IconBtn(R.drawable.ic_plus, tr("Новая переписка")) { new = true }
            Row(Modifier.glass(Pill).padding(3.dp)) { listOf(R.drawable.ic_chat to tr("Чаты"), R.drawable.ic_phone to tr("Звонки")).forEachIndexed { i, (ic, t) -> Box(Modifier.size(40.dp, 36.dp).tap(label = t) { calls = i == 1 }.clip(Pill).background(if ((i == 1) == calls) Color(0xFF2A2A2D) else Color.Transparent), Alignment.Center) { Ic(ic, 19.dp, if ((i == 1) == calls) Blue else White) } } } } }
        if (st == E2ee.State.RESTORE) item { Block(Modifier.padding(14.dp, 0.dp, 14.dp, 10.dp)) { SetRow(R.drawable.ic_lock, tr("Откройте переписку на этом устройстве"), note = tr("Ключ переписки остался на другом устройстве"), last = true) { Nav.go(Route.Encryption) } } }
        if (calls) item { Calls(list.orEmpty()) } else {
            item { SearchField(q, tr("Поиск по чатам"), Modifier.padding(14.dp, 0.dp, 14.dp, 10.dp)) { q = it } }
            val found = list.orEmpty().filter { q.isBlank() || it.title().contains(q.trim(), true) || it.nick.contains(q.trim().removePrefix("@"), true) }
            hk.value?.firstOrNull()?.takeIf { q.isBlank() }?.let { m -> item { ChatRow("HealKap", null, false, false, tr("Официальный аккаунт"), m.text("body"), instant(m.str("created_at")), hk.value.count { it.str("read_at") == null }, null, badge = { Badge(true, "pro", false) }) { Nav.go(Route.Hk) } } }
            if (list == null) item { Box(Modifier.fillMaxWidth().padding(60.dp), Alignment.Center) { Spin() } } else if (found.isEmpty() && (q.isNotBlank() || hk.value.isNullOrEmpty())) item { if (q.isBlank()) Empty(tr("Чатов пока нет"), tr("Напишите врачу или медцентру из их профиля"), action = tr("Найти врача")) { Nav.tab(1) } else Empty(tr("Ничего не найдено")) }
            items(found, { it.id }) { c -> val d = dir.value?.find { it.str("id") == c.peer }
                ChatRow(if (c.hidden) "@" + c.nick else c.title(), c.avatar, c.role != "patient", c.online, "", if (c.request) tr("Запрос на переписку") else c.last?.let { (if (it.me && it.type != "call") tr("Вы") + ": " else "") + preview(it) }.orEmpty(), c.at, c.unread, if (c.last?.me == true) c.last else null, badge = { d?.let { Badge(it.bool("verified"), it.text("plan"), it.bool("celebrity"), 15.dp) } }) { Nav.go(Route.Room(c.id)) } }
        }
    }
    if (new) NickSheet { new = false }
}

@Composable private fun ChatRow(name: String, avatar: String?, pro: Boolean, online: Boolean, sub: String, last: String, at: Instant?, unread: Int, mine: Msg?, badge: @Composable () -> Unit = {}, onClick: () -> Unit) =
    Row(Modifier.fillMaxWidth().tap(onClick = onClick).padding(16.dp, 9.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        Avatar(name.removePrefix("@"), avatar, 56.dp, pro, online)
        Column(Modifier.weight(1f)) { Row(verticalAlignment = Alignment.CenterVertically) { Txt(name, 16.sp, weight = FontWeight.SemiBold, lines = 1, modifier = Modifier.weight(1f, false)); badge(); Spacer(Modifier.width(8.dp)) }; if (sub.isNotEmpty()) Txt(sub, 12.sp, Blue, lines = 1); Txt(last, 14.sp, Muted, lines = if (sub.isEmpty()) 2 else 1) }
        Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(6.dp)) { Txt(at?.let { shortDay(it) }.orEmpty(), 12.sp, Muted); if (unread > 0) Count(unread) else if (mine != null) Ic(R.drawable.ic_check1, 14.dp, Muted) else Spacer(Modifier.height(14.dp)) }
    }

@Composable private fun Calls(chats: List<Chat>) = load("calls") { Hk.api.get("/app/calls").items() }.Show { l -> if (l.isEmpty()) Empty(tr("Звонков пока нет"), tr("Позвонить можно из профиля врача или из чата")) else Column { l.forEach { c ->
    val chat = chats.find { it.id == c.str("chatId") }; val bad = !c.bool("me") && c.at("call").str("result") != "answered"
    if (chat != null) Row(Modifier.fillMaxWidth().tap { Nav.go(Route.Room(chat.id)) }.padding(16.dp, 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) { Avatar(chat.name, chat.avatar, 48.dp, chat.role != "patient"); Column(Modifier.weight(1f)) { Txt(chat.title(), 15.5.sp, if (bad) Red else White, FontWeight.SemiBold, lines = 1); Txt(callName(c.bool("me"), c.at("call")) + ((c.int("duration") ?: 0).takeIf { it > 0 }?.let { " · " + mmss(it) } ?: ""), 13.sp, Muted, lines = 1) }; Txt(instant(c.str("created_at"))?.let { shortDay(it) }.orEmpty(), 12.sp, Muted); Ic(if (c.at("call").bool("video")) R.drawable.ic_video else R.drawable.ic_phone, 20.dp, Blue) }
} } }

/** Написать другому человеку по нику: до ответа он видит только ник и фото. */
@Composable private fun NickSheet(onClose: () -> Unit) = Sheet(onClose) {
    var nick by remember { mutableStateOf("") }; var who by remember { mutableStateOf<JsonElement?>(null) }; var note by remember { mutableStateOf("") }; var busy by remember { mutableStateOf(false) }
    fun find() { val n = nick.trim().removePrefix("@").lowercase(); if (n.length < 3 || busy) return; busy = true; note = ""; who = null; Hk.scope.launch0({ busy = false }) { try { who = Hk.api.get("/app/users/by-nick?nick=" + android.net.Uri.encode(n)) } catch (e: HkError) { if (e.status == 404) note = tr("Никого не нашли") else throw e } } }
    Txt(tr("Новая переписка"), 19.sp, weight = FontWeight.Bold); Txt(tr("Введите ник собеседника. Первое сообщение станет запросом, пока он его не примет."), 14.sp, Muted, modifier = Modifier.padding(vertical = 8.dp))
    Block { Field(tr("Ник"), nick, { nick = it.filter { c -> c.isLetterOrDigit() || c in "_@." }.take(33); who = null }, "@nick", action = ImeAction.Search, onDone = { find() }) }
    if (note.isNotEmpty()) Txt(note, 14.sp, Muted, modifier = Modifier.padding(6.dp, 10.dp)); Gap(12.dp)
    who?.let { w -> Row(Modifier.padding(bottom = 12.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) { Avatar(w.text("nick"), w.str("avatar"), 48.dp); Txt("@" + w.text("nick"), 16.sp, weight = FontWeight.SemiBold) } }
    Btn(tr(if (who == null) "Найти" else "Написать"), Modifier.fillMaxWidth(), busy = busy, enabled = nick.length >= 3) { val w = who; if (w == null) find() else { busy = true; Hk.act({ busy = false }) { val c = Hk.chats.start(w.text("id")); onClose(); Nav.go(Route.Room(c)) } } }
}

/* ---------- переписка ---------- */

@Composable fun RoomScreen(id: String) {
    val owner = LocalLifecycleOwner.current; val room by Hk.chats.room.collectAsState(); val list by Hk.chats.list.collectAsState(); val dir = load("dir") { directory() }; val st by Hk.e2ee.state.collectAsState(); val moving by Hk.e2ee.moving.collectAsState()
    var err by remember { mutableStateOf<String?>(null) }; var reply by remember { mutableStateOf<Msg?>(null) }; var menu by remember { mutableStateOf<Msg?>(null) }; var forward by remember { mutableStateOf<Msg?>(null) }; var trust by remember { mutableStateOf(false) }
    LaunchedEffect(id, st) { try { Hk.chats.open(id); err = null } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (e: Exception) { err = errText(e) } }
    LaunchedEffect(id, owner) { owner.lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) { Pushes.clear("chat:$id"); while (true) { delay(2500); runCatching { Hk.chats.poll() } } } }
    DisposableEffect(id) { onDispose { Player.stop(); if (Hk.chats.room.value?.id == id) Hk.chats.close(); Hk.go { Hk.chats.refresh() } } }
    val r = room?.takeIf { it.id == id } ?: Room(id, ""); val c = list?.find { it.id == id }; val d = dir.value?.find { it.str("id") == (r.peer.ifEmpty { c?.peer }) }
    val name = if (r.request && c != null) "@" + c.nick else d?.title() ?: c?.let { if (it.hidden) "@" + it.nick else docName(it.role, it.name) } ?: ""; val avatar = d?.str("avatar") ?: c?.avatar; val pro = d != null || (c != null && c.role != "patient")
    val calls = r.loaded && !r.blocked && !r.request && !r.pending && r.canCall
    val mic = permission(Manifest.permission.RECORD_AUDIO) { ok -> if (ok) Calls.start(id, r.peer, name, avatar, false) else Hk.say(tr("Нет доступа к микрофону")) }
    val cam = permission(Manifest.permission.RECORD_AUDIO, Manifest.permission.CAMERA) { if (!allowed(Manifest.permission.RECORD_AUDIO)) Hk.say(tr("Нет доступа к микрофону")) else Calls.start(id, r.peer, name, avatar, allowed(Manifest.permission.CAMERA)) }
    Column(Modifier.fillMaxSize().imePadding()) {
        Row(Modifier.statusBarsPadding().padding(12.dp, 8.dp).fillMaxWidth().glass(Pill).padding(6.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
            Box(Modifier.size(40.dp).tap(label = tr("Назад")) { Nav.back() }, Alignment.Center) { Ic(R.drawable.ic_back, 20.dp) }
            Row(Modifier.weight(1f).tap(label = tr("Открыть собеседника")) { Nav.go(Route.PeerInfo(id)) }, Arrangement.spacedBy(9.dp), Alignment.CenterVertically) { Avatar(name.removePrefix("@"), avatar, 40.dp, pro, r.online)
                Column { Row(verticalAlignment = Alignment.CenterVertically) { Txt(name, 15.sp, weight = FontWeight.SemiBold, lines = 1, modifier = Modifier.weight(1f, false)); d?.let { Badge(it.bool("verified"), it.text("plan"), it.bool("celebrity"), 14.dp) } }
                    Txt(when (r.typing) { "voice" -> tr("записывает аудио…"); null -> seen(r.online, r.seen).ifEmpty { d?.let { about(it) } ?: tr("Пациент") }; else -> tr("печатает…") }, 12.sp, if (r.typing != null || r.online) Blue else Muted, lines = 1) } }
            if (!r.request && !r.pending && !r.blocked) { Box(Modifier.size(40.dp).alpha(if (calls) 1f else .4f).tap(label = tr("Видеозвонок")) { if (calls) cam() else if (r.loaded) Hk.say(tr("Собеседник ограничил входящие звонки. Можно только писать")) }, Alignment.Center) { Ic(R.drawable.ic_video, 22.dp) }
                Box(Modifier.size(40.dp).alpha(if (calls) 1f else .4f).tap(label = tr("Позвонить")) { if (calls) mic() else if (r.loaded) Hk.say(tr("Собеседник ограничил входящие звонки. Можно только писать")) }, Alignment.Center) { Ic(R.drawable.ic_phonef, 20.dp) } }
        }
        val msgs = r.msgs.asReversed(); val scroll = rememberLazyListState(); LaunchedEffect(r.msgs.lastOrNull()?.id) { if (scroll.firstVisibleItemIndex < 4 || r.msgs.lastOrNull()?.me == true) scroll.scrollToItem(0) }
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), scroll, reverseLayout = true, contentPadding = PaddingValues(10.dp, 8.dp)) {
            if (!r.loaded && msgs.isEmpty()) item { Box(Modifier.fillParentMaxHeight(.8f).fillMaxWidth(), Alignment.Center) { if (err != null) Empty(tr("Не удалось загрузить"), err!!) else Spin() } }
            items(msgs.size, { msgs[it].id }) { i -> val m = msgs[i]; val prev = msgs.getOrNull(i + 1)
                Column { if (prev == null || prev.at.day() != m.at.day()) Txt(dayName(m.at.day()), 12.sp, Muted, FontWeight.Medium, Modifier.align(Alignment.CenterHorizontally).padding(vertical = 10.dp).glass(Pill).padding(12.dp, 5.dp))
                    Bubble(m, r, name, moving != null) { menu = m } } }
            item { Row(Modifier.fillMaxWidth().padding(20.dp, 16.dp).tap { Nav.go(Route.PeerInfo(id)) }, Arrangement.Center, Alignment.CenterVertically) { Ic(R.drawable.ic_lock, 13.dp, Muted); Txt(tr("Сообщения защищены сквозным шифрованием. Их видите только вы и собеседник"), 12.sp, Muted, align = TextAlign.Center, modifier = Modifier.padding(start = 6.dp)) } }
        }
        val note = Modifier.padding(horizontal = 12.dp, vertical = 6.dp)
        when {
            !r.loaded && err != null -> Btn(tr("Повторить"), note.fillMaxWidth().navigationBarsPadding(), Kind.GLASS) { Hk.act { Hk.chats.open(id); err = null } }
            r.blocked -> Notice(tr("Вы заблокировали собеседника"), tr("Этот пользователь не может вам писать и звонить"), tr("Разблокировать")) { Hk.act { Hk.chats.block(r.peer, false); Hk.say(tr("Пользователь разблокирован")) } }
            r.request -> Block(note.navigationBarsPadding()) { Column(Modifier.padding(16.dp)) { Txt(tr("Запрос на переписку"), 16.sp, weight = FontWeight.SemiBold); Txt(tr("Имя станет видно, когда вы примете запрос. До этого вам видны только ник и фото"), 13.5.sp, Muted, modifier = Modifier.padding(top = 4.dp, bottom = 12.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { Btn(tr("Принять"), Modifier.weight(1f), height = 44.dp) { Hk.act { Hk.chats.accept(id); Hk.say(tr("Запрос принят")) } }; Btn(tr("Отклонить"), Modifier.weight(1f), Kind.GLASS, height = 44.dp) { Hk.act { Hk.chats.decline(id); Nav.back() } } }
                Gap(8.dp); Btn(tr("Заблокировать"), Modifier.fillMaxWidth(), Kind.RED, height = 44.dp) { Hk.act { Hk.chats.block(r.peer, true); Hk.say(tr("Пользователь заблокирован")) } } } }
            st == E2ee.State.RESTORE -> Notice(tr("Откройте переписку на этом устройстве"), tr("Переписка зашифрована ключом, который хранится только на ваших устройствах."), tr("Открыть")) { Nav.go(Route.Encryption) }
            r.keyChanged -> Notice(tr("Ключ собеседника сменился"), tr("Так бывает при смене телефона. Пока вы не подтвердите новый ключ, сообщения не отправляются."), tr("Проверить ключ")) { trust = true }
            r.oneSent -> Txt(tr("Запрос отправлен. Ждём, когда собеседник его примет"), 13.5.sp, Muted, align = TextAlign.Center, modifier = Modifier.fillMaxWidth().navigationBarsPadding().padding(20.dp, 14.dp))
            else -> Composer(r, reply, name) { reply = null }
        }
    }
    menu?.let { m -> MsgMenu(m, r, { menu = null }, { reply = m }) { forward = m } }
    forward?.let { m -> ForwardSheet(m) { forward = null } }
    if (trust) TrustSheet(r.peer) { trust = false }
}

@Composable private fun Notice(title: String, text: String, action: String, onClick: () -> Unit) = Block(Modifier.padding(12.dp, 6.dp).navigationBarsPadding()) { Column(Modifier.padding(16.dp)) { Txt(title, 15.5.sp, weight = FontWeight.SemiBold); Txt(text, 13.5.sp, Muted, modifier = Modifier.padding(top = 4.dp, bottom = 12.dp)); Btn(action, Modifier.fillMaxWidth(), height = 44.dp, onClick = onClick) } }

private fun lockText(code: String, moving: Boolean) = if (moving) "Сообщение ещё загружается" else when (code) { "network" -> "Нет связи. Сообщение откроется, когда появится интернет"; "forged" -> "Подпись сообщения не подтверждена, поэтому оно скрыто"; "peer_key_changed" -> "Сообщение откроется, когда вы подтвердите новый ключ собеседника"; else -> "Сообщение зашифровано и на этом устройстве не открывается" }

@OptIn(ExperimentalFoundationApi::class)
@Composable private fun Bubble(m: Msg, r: Room, peer: String, moving: Boolean, onMenu: () -> Unit) {
    val media = m.locked == null && m.type in listOf("photo", "video"); val shape = RoundedCornerShape(20.dp, 20.dp, if (m.me) 5.dp else 20.dp, if (m.me) 20.dp else 5.dp)
    Box(Modifier.fillMaxWidth().padding(vertical = 2.5.dp), if (m.me) Alignment.CenterEnd else Alignment.CenterStart) {
        Box {
            Column(Modifier.padding(bottom = if (m.heart || m.heartPeer) 12.dp else 0.dp).widthIn(max = 300.dp).glass(shape, if (m.me) Blue else Color(0xFF1C1C1F)).combinedClickable(remember { androidx.compose.foundation.interaction.MutableInteractionSource() }, null, onLongClick = { Hk.tick(true); onMenu() }, onDoubleClick = { if (m.status == Msg.Status.SENT && m.locked == null) Hk.act { Hk.chats.heart(m) } }) { }.padding(if (media) 3.dp else 0.dp)) {
                val pad = Modifier.padding(horizontal = 13.dp)
                if (m.fwd) Txt(tr("Пересланное сообщение"), 12.sp, Color(0xCCFFFFFF), italic = true, modifier = pad.padding(top = 8.dp))
                m.reply?.let { q -> Row(pad.padding(top = 9.dp).height(IntrinsicSize.Min).clip(RoundedCornerShape(8.dp)).background(Color(0x24FFFFFF))) { Box(Modifier.width(3.dp).fillMaxHeight().background(White)); Column(Modifier.padding(8.dp, 4.dp)) { Txt(q.who, 12.sp, weight = FontWeight.SemiBold, lines = 1); Txt(q.text, 13.sp, Color(0xD9FFFFFF), lines = 1) } } }
                when {
                    m.locked != null -> Row(pad.padding(top = 9.dp), Arrangement.spacedBy(7.dp)) { Ic(R.drawable.ic_lock, 16.dp, Color(0xCCFFFFFF)); Txt(tr(lockText(m.locked!!, moving)), 14.sp, Color(0xCCFFFFFF), italic = true, modifier = Modifier.weight(1f, false)) }
                    m.type == "call" -> Row(pad.padding(top = 10.dp), Arrangement.spacedBy(9.dp), Alignment.CenterVertically) { Ic(if (m.call.bool("video")) R.drawable.ic_video else R.drawable.ic_phonef, 20.dp); Txt(callName(m.me, m.call) + if (m.seconds > 0) " · " + mmss(m.seconds) else "", 15.sp, weight = FontWeight.Medium) }
                    m.type == "photo" -> PhotoBody(m); m.type == "video" -> VideoBody(m)
                    m.type == "voice" -> VoiceBody(m, r)
                    m.type == "doc" -> { var busy by remember { mutableStateOf(false) }; Row(pad.padding(top = 10.dp).tap(!busy) { busy = true; Hk.act({ busy = false }) { openFile(Hk.chats.file(m), m.name, m.file.text("mime")) } }, Arrangement.spacedBy(10.dp), Alignment.CenterVertically) { Box(Modifier.size(42.dp).clip(CircleShape).background(Color(0x33FFFFFF)), Alignment.Center) { if (busy) Spin(20.dp) else Ic(R.drawable.ic_file, 21.dp) }; Column(Modifier.weight(1f, false)) { Txt(m.name.ifEmpty { tr("Файл") }, 14.5.sp, weight = FontWeight.SemiBold, lines = 2); Txt(fileSize(m.size), 12.sp, Color(0xCCFFFFFF)) } } }
                    m.type == "geo" -> Row(pad.padding(top = 10.dp).tap { val g = "${m.place.str("lat")},${m.place.str("lng")}"; link("geo:$g?q=$g") }, Arrangement.spacedBy(9.dp), Alignment.CenterVertically) { Ic(R.drawable.ic_pinf, 24.dp); Column { Txt(m.place.text("label").ifEmpty { tr("Геолокация") }, 15.sp, weight = FontWeight.Medium); Txt(tr("Открыть на карте"), 12.5.sp, Color(0xCCFFFFFF)) } }
                }
                if (m.text.isNotEmpty() && m.locked == null) Txt(m.text, 16.sp, modifier = pad.padding(top = 8.dp))
                Row(Modifier.align(Alignment.End).padding(start = 13.dp, end = 11.dp, top = 2.dp, bottom = 6.dp), Arrangement.spacedBy(4.dp), Alignment.CenterVertically) { Txt(clock(m.at), 11.sp, Color(0xBFFFFFFF)); if (m.me && m.type != "call") Tick(m, r) }
            }
            if (m.heart || m.heartPeer) Box(Modifier.align(if (m.me) Alignment.BottomStart else Alignment.BottomEnd).size(26.dp).glass(CircleShape, Color(0xFF26262A)), Alignment.Center) { Ic(R.drawable.ic_heartf, 14.dp, Red) }
        }
    }
}

@Composable private fun Tick(m: Msg, r: Room) = when {
    m.status == Msg.Status.SENDING -> Ic(R.drawable.ic_clock, 13.dp, Color(0xBFFFFFFF), tr("Отправляется")); m.status == Msg.Status.WAITING -> Txt(tr("Ожидает собеседника"), 11.sp, Color(0xBFFFFFFF)); r.pending -> Txt(tr("Ожидает собеседника"), 11.sp, Color(0xBFFFFFFF))
    r.readAt?.let { it >= m.at } == true -> Ic(R.drawable.ic_check2, 15.dp, White, tr("Прочитано")); r.deliveredAt?.let { it >= m.at } == true -> Ic(R.drawable.ic_check2, 15.dp, Color(0x99FFFFFF), tr("Доставлено")); else -> Ic(R.drawable.ic_check1, 14.dp, Color(0x99FFFFFF), tr("Отправлено"))
}

@Composable private fun PhotoBody(m: Msg) {
    val img by produceState(BodyCache[m.id], m.id) { if (value == null) try { value = withContext(Dispatchers.Default) { decode(Hk.chats.file(m), 900)?.asImageBitmap() }?.also { BodyCache[m.id] = it } } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (_: Exception) { } }; val i = img
    if (i == null) Box(Modifier.size(230.dp), Alignment.Center) { Spin() } else androidx.compose.foundation.Image(i, tr("Фото"), Modifier.width(250.dp).aspectRatio((i.width.toFloat() / i.height).coerceIn(.6f, 1.8f)).clip(RoundedCornerShape(17.dp)).tap { Hk.act { Nav.go(Route.Photo(null, Hk.chats.file(m))) } }, contentScale = ContentScale.Crop)
}
private val BodyCache = object : LinkedHashMap<String, androidx.compose.ui.graphics.ImageBitmap>(16, .75f, true) { override fun removeEldestEntry(e: MutableMap.MutableEntry<String, androidx.compose.ui.graphics.ImageBitmap>?) = size > 24 }

@Composable private fun VideoBody(m: Msg) {
    var bytes by remember { mutableStateOf<ByteArray?>(null) }; var busy by remember { mutableStateOf(false) }
    Box(Modifier.size(250.dp, 200.dp).clip(RoundedCornerShape(17.dp)).background(Color.Black), Alignment.Center) { val b = bytes
        if (b != null) Video(null, b, Modifier.fillMaxSize(), true) else if (busy) Spin() else Box(Modifier.size(58.dp).tap(label = tr("Смотреть видео")) { busy = true; Hk.act({ busy = false }) { bytes = Hk.chats.file(m) } }.glass(CircleShape, Color(0x99000000)), Alignment.Center) { Ic(R.drawable.ic_playf, 24.dp) } }
}

@Composable private fun VoiceBody(m: Msg, r: Room) {
    val on = Player.id == m.id; var busy by remember { mutableStateOf(false) }; val total = m.seconds.coerceAtLeast(1)
    Row(Modifier.padding(start = 10.dp, end = 13.dp, top = 9.dp).width(220.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
        Box(Modifier.size(42.dp).tap(!busy, tr(if (on && Player.playing) "Пауза" else "Слушать")) { if (on) Player.toggle() else { busy = true; Hk.act({ busy = false }) { Player.play(m.id, Hk.chats.file(m)); if (!m.me && !m.heard) Hk.chats.listened(m) } } }.clip(CircleShape).background(Color(0x33FFFFFF)), Alignment.Center) { if (busy) Spin(20.dp) else Ic(if (on && Player.playing) R.drawable.ic_pause else R.drawable.ic_playf, 19.dp) }
        Column(Modifier.weight(1f)) { val bars = remember(m.id) { val x = java.util.Random(m.id.hashCode().toLong()); List(26) { 6 + x.nextInt(16) } }; val k = if (on) Player.at else 0f
            Row(Modifier.height(24.dp).pointerInput(on) { detectTapGestures { if (on) Player.seek(it.x / size.width) } }, Arrangement.spacedBy(2.5.dp), Alignment.CenterVertically) { bars.forEachIndexed { i, h -> Box(Modifier.weight(1f).height(h.dp).clip(Pill).background(if (i / 26f < k) White else Color(0x66FFFFFF))) } }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) { Txt(mmss(if (on) (total * k).toInt() else total), 11.5.sp, Color(0xCCFFFFFF)); if (!m.heard) Box(Modifier.size(6.dp).clip(CircleShape).background(if (m.me) White else Blue)) } }
    }
}

/* ---------- строка ввода ---------- */

@Composable private fun Composer(r: Room, reply: Msg?, peer: String, onSent: () -> Unit) {
    val key = "draft|" + r.id; var text by remember(r.id) { mutableStateOf(Cache.get<String>(key).orEmpty()) }; var attach by remember { mutableStateOf(false) }; var rec by remember { mutableStateOf<Rec?>(null) }; var sec by remember { mutableIntStateOf(0) }; val only = r.pending
    var typed by remember { mutableLongStateOf(0) }
    val answer = reply?.let { Reply(if (it.me) tr("Вы") else peer, preview(it).take(120)) }
    fun send(type: String, body: String = "", place: kotlinx.serialization.json.JsonObject? = null, bytes: ByteArray? = null, mime: String = "", name: String = "", s: Int? = null) { val a = answer; onSent(); Hk.act { try { Hk.chats.send(type, body, a, place, bytes, mime, name, s) } catch (e: HkError) { if (type == "text" && text.isEmpty()) text = body; throw e } } }
    fun picked(p: Picked) { if (p.mime.startsWith("image/") && p.mime != "image/gif") Hk.act { send("photo", bytes = shrink(p.bytes), mime = "image/jpeg", name = "photo.jpg") } else if (p.mime.startsWith("video/")) send("video", bytes = p.bytes, mime = p.mime, name = p.name) else send("doc", bytes = p.bytes, mime = p.mime, name = p.name) }
    val photo = photoPicker(true) { picked(it) }; val file = filePicker(25) { picked(it) }
    val mic = permission(Manifest.permission.RECORD_AUDIO) { ok -> if (ok) { Player.stop(); rec = Rec.start(); if (rec == null) Hk.say(tr("Нет доступа к микрофону")) } else Hk.say(tr("Нет доступа к микрофону")) }
    val geo = permission(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION) { ok -> if (!ok) Hk.say(tr("Нет доступа к геолокации")) else Hk.act { where()?.let { (a, b) -> send("geo", place = obj("lat" to a, "lng" to b, "label" to "", "live" to false)) } ?: Hk.say(tr("Не удалось определить место. Включите геолокацию на телефоне")) } }
    DisposableEffect(Unit) { onDispose { rec?.cancel() } }
    LaunchedEffect(rec) { sec = 0; while (rec != null) { if (sec % 4 == 0) launchTyping("voice"); delay(1000); sec++; if (sec >= 600) { val x = rec; rec = null; x?.stop()?.let { send("voice", bytes = it.first, mime = "audio/mp4", name = "voice.m4a", s = it.second) } } } }
    Column(Modifier.navigationBarsPadding().padding(10.dp, 6.dp)) {
        if (r.pending) Txt(tr("Первое сообщение станет запросом. Пока собеседник не примет его, вы видите только ники и фото друг друга"), 12.5.sp, Muted, align = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(12.dp, 4.dp, 12.dp, 8.dp))
        if (reply != null && answer != null) Row(Modifier.fillMaxWidth().padding(6.dp, 0.dp, 6.dp, 6.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) { Box(Modifier.width(3.dp).height(34.dp).background(Blue)); Column(Modifier.weight(1f)) { Txt(answer.who, 13.sp, Blue, FontWeight.SemiBold, lines = 1); Txt(answer.text, 13.sp, Muted, lines = 1) }; Box(Modifier.size(36.dp).tap(label = tr("Отменить ответ"), onClick = onSent), Alignment.Center) { Ic(R.drawable.ic_close, 16.dp, Muted) } }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Bottom) { val x = rec
            if (x != null) {
                IconBtn(R.drawable.ic_trash, tr("Удалить запись"), 46.dp, Red) { x.cancel(); rec = null; Hk.say(tr("Запись удалена")) }
                Row(Modifier.weight(1f).height(46.dp).glass(Pill).padding(horizontal = 18.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) { Box(Modifier.size(9.dp).clip(CircleShape).background(Red)); Txt(mmss(sec), 16.sp, weight = FontWeight.Medium); Txt(tr("Идёт запись"), 14.sp, Muted) }
                IconBtn(R.drawable.ic_sendup, tr("Отправить"), 46.dp, fill = Blue) { rec = null; x.stop()?.let { send("voice", bytes = it.first, mime = "audio/mp4", name = "voice.m4a", s = it.second) } ?: Hk.say(tr("Запись слишком короткая")) }
            } else {
                if (!only) IconBtn(R.drawable.ic_clip, tr("Прикрепить"), 46.dp) { attach = true }
                Box(Modifier.weight(1f).heightIn(min = 46.dp, max = 150.dp).glass(RoundedCornerShape(23.dp)), Alignment.CenterStart) { Field("", text, { text = it.take(4000); Cache.put(key, text); val now = System.currentTimeMillis(); if (it.isNotEmpty() && now - typed > 3000) { typed = now; launchTyping("text") } }, tr("Сообщение"), single = false) }
                if (text.isBlank() && !only) IconBtn(R.drawable.ic_mic, tr("Записать голосовое"), 46.dp) { mic() } else IconBtn(R.drawable.ic_sendup, tr("Отправить"), 46.dp, fill = Blue, enabled = text.isNotBlank()) { val t = text.trim(); text = ""; Cache.put(key, ""); send("text", t) }
            }
        }
    }
    if (attach) Sheet({ attach = false }) { Block {
        SetRow(R.drawable.ic_image, tr("Фото или видео")) { attach = false; photo() }; SetRow(R.drawable.ic_file, tr("Файл"), note = tr("До 25 МБ")) { attach = false; file() }; SetRow(R.drawable.ic_pin, tr("Геолокация"), last = true) { attach = false; geo() } }
        Txt(tr("Всё, что вы отправите, шифруется на этом телефоне"), 13.sp, Muted, align = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(top = 12.dp)) }
}
private fun launchTyping(kind: String) = Hk.go { Hk.chats.typing(kind) }

@android.annotation.SuppressLint("MissingPermission")
private suspend fun where(): Pair<Double, Double>? {
    val lm = Hk.ctx.getSystemService(LocationManager::class.java); val from = lm.getProviders(true).filter { it != LocationManager.PASSIVE_PROVIDER }
    from.mapNotNull { runCatching { lm.getLastKnownLocation(it) }.getOrNull() }.filter { System.currentTimeMillis() - it.time < 120_000 }.minByOrNull { it.accuracy }?.let { return it.latitude to it.longitude }
    return kotlinx.coroutines.withTimeoutOrNull(15_000) { kotlinx.coroutines.suspendCancellableCoroutine { k -> val l = object : android.location.LocationListener { override fun onLocationChanged(x: android.location.Location) { lm.removeUpdates(this); if (k.isActive) k.resumeWith(Result.success(x.latitude to x.longitude)) }; override fun onProviderDisabled(p: String) {}; override fun onProviderEnabled(p: String) {}; @Deprecated("") override fun onStatusChanged(p: String?, s: Int, e: android.os.Bundle?) {} }
        k.invokeOnCancellation { lm.removeUpdates(l) }; if (from.isEmpty()) k.resumeWith(Result.success(null)) else from.forEach { runCatching { lm.requestLocationUpdates(it, 0, 0f, l, android.os.Looper.getMainLooper()) } } } }
}

/* ---------- действия с сообщением ---------- */

@Composable private fun MsgMenu(m: Msg, r: Room, onClose: () -> Unit, onReply: () -> Unit, onForward: () -> Unit) = Sheet(onClose) {
    val open = m.locked == null && m.status == Msg.Status.SENT && m.type != "call"
    Block {
        if (m.status == Msg.Status.WAITING) SetRow(R.drawable.ic_trash, tr("Не отправлять"), color = Red, last = true, right = {}) { onClose(); Hk.chats.discard(m.id) }
        else if (!open) Txt(tr("С этим сообщением ничего сделать нельзя"), 14.5.sp, Muted, modifier = Modifier.padding(18.dp)) else {
            if (!r.blocked && !r.request && !r.pending) SetRow(R.drawable.ic_reply, tr("Ответить"), right = {}) { onClose(); onReply() }
            SetRow(if (m.heart) R.drawable.ic_heartf else R.drawable.ic_heart, tr(if (m.heart) "Убрать сердечко" else "Поставить сердечко"), right = {}) { onClose(); Hk.act { Hk.chats.heart(m) } }
            if (m.text.isNotEmpty()) SetRow(R.drawable.ic_copy, tr("Скопировать"), right = {}) { onClose(); copy(m.text, tr("Скопировано")) }
            if (m.file != null) SetRow(R.drawable.ic_down, tr("Открыть в другом приложении"), right = {}) { onClose(); Hk.act { openFile(Hk.chats.file(m), m.name, m.file.text("mime")) } }
            SetRow(R.drawable.ic_share, tr("Переслать"), last = true, right = {}) { onClose(); onForward() }
        }
    }
}

@Composable private fun ForwardSheet(m: Msg, onClose: () -> Unit) = Sheet(onClose) {
    val list by Hk.chats.list.collectAsState(); val to = remember { mutableStateListOf<String>() }; var busy by remember { mutableStateOf(false) }; val l = list.orEmpty().filter { !it.request && !it.pending && !it.blocked }
    Txt(tr("Переслать"), 19.sp, weight = FontWeight.Bold); Gap(8.dp)
    if (l.isEmpty()) Empty(tr("Нет чатов для пересылки")) else { LazyColumn(Modifier.weight(1f, false)) { items(l, { it.id }) { c -> val on = c.id in to; Row(Modifier.fillMaxWidth().tap { if (on) to.remove(c.id) else if (to.size < 10) to.add(c.id) }.padding(vertical = 7.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) { Avatar(c.name, c.avatar, 44.dp, c.role != "patient"); Txt(c.title(), 15.5.sp, lines = 1, modifier = Modifier.weight(1f)); Box(Modifier.size(24.dp).pick(on, CircleShape), Alignment.Center) { if (on) Ic(R.drawable.ic_check1, 13.dp, Blue) } } } }
        Gap(12.dp); Btn(tr("Отправить"), Modifier.fillMaxWidth(), busy = busy, enabled = to.isNotEmpty()) { busy = true; Hk.act({ busy = false }) { val n = Hk.chats.forward(m, l.filter { it.id in to }); onClose(); Hk.say(if (n > 1) tr("Переслано в чаты: {1}", n) else tr(if (n == 1) "Переслано" else "Не удалось переслать")) } } }
}

/** Новый ключ собеседника принимает только человек, сверив код. */
@Composable private fun TrustSheet(peer: String, onClose: () -> Unit) = Sheet(onClose) {
    var key by remember { mutableStateOf<site.healk.core.PubKey?>(null) }; var code by remember { mutableStateOf<List<String>?>(null) }; var busy by remember { mutableStateOf(false) }
    LaunchedEffect(peer) { runCatching { key = Hk.e2ee.peerKey(peer).key; code = Hk.e2ee.safetyCode(peer, key) } }
    Txt(tr("Ключ собеседника сменился"), 19.sp, weight = FontWeight.Bold); Txt(tr("Сверьте код с собеседником при встрече или по обычному телефону, не в этом чате. Если код другой, не подтверждайте."), 14.sp, Muted, modifier = Modifier.padding(vertical = 10.dp))
    code?.let { SafetyCode(it) } ?: Box(Modifier.fillMaxWidth().padding(20.dp), Alignment.Center) { Spin() }; Gap(16.dp)
    Btn(tr("Подтвердить новый ключ"), Modifier.fillMaxWidth(), busy = busy, enabled = code != null) { busy = true; Hk.act({ busy = false }) { Hk.e2ee.trustPeer(peer, key!!); Hk.chats.checkKey(); Hk.chats.poll(true); onClose(); Hk.say(tr("Новый ключ подтверждён")) } }; Gap(8.dp); Btn(tr("Не сейчас"), Modifier.fillMaxWidth(), Kind.GLASS, onClick = onClose)
}
@Composable fun SafetyCode(c: List<String>) = Column(Modifier.fillMaxWidth().glass().padding(16.dp), Arrangement.spacedBy(8.dp)) { c.chunked(4).forEach { r -> Row(Modifier.fillMaxWidth(), Arrangement.SpaceEvenly) { r.forEach { Txt(it, 17.sp, weight = FontWeight.SemiBold) } } } }

/** О собеседнике: профиль, код безопасности, звонки, блокировка. */
@Composable fun PeerScreen(id: String) {
    val room by Hk.chats.room.collectAsState(); val list by Hk.chats.list.collectAsState(); val dir = load("dir") { directory() }; val c = list?.find { it.id == id }; var block by remember { mutableStateOf(false) }
    LaunchedEffect(id) { if (Hk.chats.room.value?.id != id) runCatching { Hk.chats.open(id) } }
    val r = room?.takeIf { it.id == id }; val peer = r?.peer?.ifEmpty { null } ?: c?.peer.orEmpty(); val d = dir.value?.find { it.str("id") == peer }; val code by produceState<List<String>?>(null, peer) { if (peer.isNotEmpty()) value = runCatching { Hk.e2ee.safetyCode(peer) }.getOrNull() }
    val name = d?.title() ?: c?.let { if (it.hidden) "@" + it.nick else docName(it.role, it.name) }.orEmpty()
    Page(tr("О переписке")) {
        Column(Modifier.fillMaxWidth().padding(vertical = 14.dp), horizontalAlignment = Alignment.CenterHorizontally) { Avatar(name.removePrefix("@"), d?.str("avatar") ?: c?.avatar, 110.dp, d != null, r?.online == true); Gap(12.dp); Txt(name, 20.sp, weight = FontWeight.Bold, align = TextAlign.Center); c?.nick?.takeIf { it.isNotEmpty() }?.let { Txt("@$it", 14.sp, Blue) } }
        if (d != null) Block { SetRow(R.drawable.ic_user, tr("Открыть профиль"), last = true) { Nav.go(Route.Person(peer)) } }
        Title(tr("Код безопасности")); val k = code; if (k != null) { SafetyCode(k); Txt(tr("Сравните с кодом на телефоне собеседника (в его чате с вами). Если совпадает, переписку никто не подменяет."), 13.5.sp, Muted, modifier = Modifier.padding(6.dp, 10.dp)) } else Txt(tr("Собеседник ещё не открыл обновлённое приложение. Сообщения подождут его ключ и уйдут сами."), 13.5.sp, Muted, modifier = Modifier.padding(6.dp, 4.dp))
        if (r != null) { Title(tr("Действия")); Block {
            if (r.kind == "peer" && !r.request && !r.pending) SwitchRow(R.drawable.ic_phone, tr("Принимать звонки от этого человека"), on = r.callsFromPeer) { on -> Hk.act { Hk.chats.callsFrom(id, on) } }
            SetRow(R.drawable.ic_shield, tr("Пожаловаться")) { Hk.act { Hk.api.post("/app/complaints", obj("targetType" to "user", "targetId" to peer, "text" to "Жалоба на собеседника в переписке")); Hk.say(tr("Жалоба отправлена, спасибо")) } }
            SetRow(R.drawable.ic_lock, tr(if (r.blocked) "Разблокировать" else "Заблокировать"), color = if (r.blocked) White else Red, last = true) { if (r.blocked) Hk.act { Hk.chats.block(peer, false) } else block = true }
        } }
    }
    if (block) Ask(tr("Заблокировать собеседника?"), tr("Он не сможет вам писать и звонить. Разблокировать можно здесь или в настройках."), tr("Заблокировать"), true, onNo = { block = false }) { Hk.act { Hk.chats.block(peer, true); Hk.say(tr("Пользователь заблокирован")) } }
}

/** Фото на весь экран: двумя пальцами увеличить, касанием закрыть. */
@Composable fun PhotoScreen(r: Route.Photo) {
    var zoom by remember { mutableFloatStateOf(1f) }; var x by remember { mutableFloatStateOf(0f) }; var y by remember { mutableFloatStateOf(0f) }
    val st = androidx.compose.foundation.gestures.rememberTransformableState { z, p, _ -> zoom = (zoom * z).coerceIn(1f, 5f); if (zoom > 1f) { x += p.x * zoom; y += p.y * zoom } else { x = 0f; y = 0f } }
    val mod = Modifier.fillMaxSize().transform(st).graphics(zoom, x, y)
    Box(Modifier.fillMaxSize().background(Color.Black).pointerInput(Unit) { detectTapGestures(onDoubleTap = { if (zoom > 1f) { zoom = 1f; x = 0f; y = 0f } else zoom = 2.5f }) }) {
        val bmp = remember(r) { r.bytes?.let { decode(it, 2600)?.asImageBitmap() } }
        if (bmp != null) androidx.compose.foundation.Image(bmp, tr("Фото"), mod, contentScale = ContentScale.Fit) else AsyncImage(r.url, tr("Фото"), mod, contentScale = ContentScale.Fit)
        Box(Modifier.statusBarsPadding().padding(12.dp, 8.dp)) { IconBtn(R.drawable.ic_back, tr("Назад")) { Nav.back() } }
    }
}
private fun Modifier.transform(s: androidx.compose.foundation.gestures.TransformableState) = transformable(s)
private fun Modifier.graphics(z: Float, x: Float, y: Float) = graphicsLayer { scaleX = z; scaleY = z; translationX = x; translationY = y }
