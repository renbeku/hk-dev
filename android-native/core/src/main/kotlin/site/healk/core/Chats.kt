package site.healk.core

import java.time.Instant
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

fun instant(s: String?): Instant? = s?.let { runCatching { Instant.parse(it) }.getOrNull() }

data class Reply(val who: String, val text: String)

/** Сообщение на экране. [locked]: почему его нельзя прочитать здесь (код ошибки шифрования). */
data class Msg(
    val id: String, val me: Boolean, val type: String, val at: Instant, val text: String = "", val reply: Reply? = null,
    val place: JsonObject? = null, val file: JsonObject? = null, val mediaId: String? = null, val seconds: Int = 0, val call: JsonObject? = null,
    val fwd: Boolean = false, val locked: String? = null, val status: Status = Status.SENT, val heart: Boolean = false, val heartPeer: Boolean = false, val heard: Boolean = false,
    val enc: String? = null, val local: ByteArray? = null,
    val streamSeq: Long? = null, val messageReadAt: Instant? = null, val messageDeliveredAt: Instant? = null,
) {
    enum class Status { SENDING, WAITING, SENT }
    val name get() = file.text("name")
    val size get() = file.num("size")?.toLong() ?: 0
}

data class Chat(
    val id: String, val peer: String, val name: String, val nick: String, val role: String, val avatar: String?, val hidden: Boolean, val online: Boolean, val seen: Instant?,
    val unread: Int, val kind: String, val request: Boolean, val pending: Boolean, val blocked: Boolean, val at: Instant?, val last: Msg?,
)

/** Открытая переписка. */
data class Room(
    val id: String, val peer: String, val msgs: List<Msg> = emptyList(), val loaded: Boolean = false, val kind: String = "care",
    val request: Boolean = false, val pending: Boolean = false, val blocked: Boolean = false, val canCall: Boolean = true, val callsFromPeer: Boolean = true,
    val online: Boolean = false, val seen: Instant? = null, val typing: String? = null, val readAt: Instant? = null, val deliveredAt: Instant? = null, val keyChanged: Boolean = false,
    val cursor: String? = null, val pendingReads: Set<String> = emptySet(),
) {
    /** Пока собеседник не принял запрос, уходит только одно сообщение. */
    val oneSent get() = pending && msgs.any { it.me }
}

/** Переписка пациента. Без шифрования ничего не отправляется: у собеседника нет ключа, значит сообщение ждёт на телефоне. */
class Chats(private val api: Api, private val store: Store, private val e2ee: E2ee) {
    private val _list = MutableStateFlow<List<Chat>?>(null)
    val list: StateFlow<List<Chat>?> = _list
    private val _room = MutableStateFlow<Room?>(null)
    val room: StateFlow<Room?> = _room
    private val sending = Mutex()
    private val polling = Mutex()
    private val histTried = ConcurrentHashMap<String, Long>()
    private val files = ConcurrentHashMap<String, ByteArray>()

    fun reset() { _list.value = null; _room.value = null; files.clear(); histTried.clear() }

    /* ---------- список ---------- */

    suspend fun refresh() {
        if (e2ee.state.value != E2ee.State.READY) e2ee.init()
        val rows = api.get("/app/chats").items()
        _list.value = rows.map { r ->
            val p = r.at("peer"); val id = r.text("id")
            Chat(id, p.text("id"), p.text("name"), p.text("nick"), p.text("role"), p.str("avatar"), p.bool("hidden"), p.bool("online"), instant(p.str("lastSeen")), r.int("unread") ?: 0,
                r.str("kind") ?: "care", r.bool("request"), r.bool("pending"), r.bool("blocked"), instant(r.str("last_at")), r.at("last")?.let { read(id, p.text("id"), it) })
        }
        if (rows.isNotEmpty()) runCatching { api.post("/app/chats/delivered") }
    }

    private suspend fun read(chat: String, peer: String, m: JsonElement): Msg {
        val base = Msg(m.text("id"), m.bool("me"), m.text("type"), instant(m.str("created_at")) ?: Instant.now(), seconds = m.int("duration") ?: 0, call = m.at("call") as? JsonObject,
            fwd = m.bool("fwd"), mediaId = m.at("media").str("id") ?: m.str("media_id"), heard = m.str("listened_at") != null, enc = m.str("enc"), streamSeq = m.str("streamSeq")?.toLongOrNull(), messageReadAt = instant(m.str("read_at")), messageDeliveredAt = instant(m.str("delivered_at")))
        val enc = base.enc
        if (enc == null) return if (base.type == "call") base else shown(base, obj("body" to m.str("body"), "reply" to m.at("reply"), "location" to m.at("location"), "media" to m.at("media")))
        return try { shown(base, e2ee.open(chat, enc, peer, base.id).p) }
        catch (e: CancellationException) { throw e }
        catch (e: HkError) { base.copy(locked = if (e.net || e.status > 0) "network" else e.code) }
        catch (_: Exception) { base.copy(locked = "no_key") }
    }

    private fun shown(m: Msg, p: JsonObject) = m.copy(text = p.text("body"), reply = p.at("reply")?.let { Reply(it.text("who"), it.text("text")) },
        place = p.at("location") as? JsonObject, file = p.at("media") as? JsonObject, locked = null)

    /* ---------- открытая переписка ---------- */

    suspend fun start(peer: String): String = api.post("/app/chats", obj("to" to peer)).text("id")

    suspend fun open(id: String) {
        val known = _list.value?.find { it.id == id }
        if (_room.value?.id != id) _room.value = Room(id, known?.peer.orEmpty())
        poll(true); flush()
    }

    fun close() { _room.value = null }

    /** Новые сообщения и состояние собеседника. [all]: перечитать переписку целиком. */
    suspend fun poll(all: Boolean = false) = polling.withLock {
        val was = _room.value ?: return@withLock; val id = was.id; val full = all || !was.loaded
        if (e2ee.state.value != E2ee.State.READY) e2ee.init()
        val last = was.msgs.lastOrNull { it.status == Msg.Status.SENT }?.at
        val query = if (full) "" else if (was.cursor != null) "&cursor=${was.cursor}" else if (last == null) "" else "&after=$last"
        val r = api.get("/app/chats/$id/messages?sync=true$query"); val peer = r.text("peerId")
        val cursor = r.str("cursor"); val receipts = r.list("receipts").associateBy { it.text("id") }
        val pendingReadIds = if (cursor != null) r.list("messages").filter { !it.bool("me") && it.str("read_at") == null }.map { it.text("id") }.toSet() else emptySet()
        var got = r.list("messages").map { read(id, peer, it) }
        // Прежние сообщения на новом телефоне открываются из резервной копии, если она есть.
        if (got.any { it.locked == "no_key" } && System.currentTimeMillis() - (histTried[id] ?: 0) > 60_000) {
            histTried[id] = System.currentTimeMillis()
            if (e2ee.history(id) > 0) got = r.list("messages").map { read(id, peer, it) }
        }
        val hearts = r.list("hearts").associateBy { it.text("id") }; val heard = r.list("listened").map { it.toString().trim('"') }.toSet()
        _room.update { now ->
            if (now == null || now.id != id) return@update now
            val fresh = got.map { it.id }.toSet()
            val kept = if (full) now.msgs.filter { it.status != Msg.Status.SENT } else now.msgs.filter { it.id !in fresh }
            val list = (kept + got).map { m ->
                if (m.locked != null) e2ee.cached(m.id)?.let { return@map shown(m, it.p) }
                m
            }.map { m ->
                val receipt = receipts[m.id]
                m.copy(heart = hearts[m.id].bool("me"), heartPeer = hearts[m.id].bool("peer"), heard = m.heard || m.id in heard,
                    messageReadAt = if (receipt == null) m.messageReadAt else instant(receipt.str("read_at")),
                    messageDeliveredAt = if (receipt == null) m.messageDeliveredAt else instant(receipt.str("delivered_at")))
            }.sortedWith(compareBy({ it.status != Msg.Status.SENT }, { if (cursor != null) it.streamSeq ?: Long.MAX_VALUE else 0L }, { it.at }))
            now.copy(peer = peer, msgs = list, loaded = true, kind = r.str("kind") ?: "care", request = r.bool("request"), pending = r.bool("pending"), blocked = r.bool("blocked"),
                canCall = r.str("canCall") != "false", callsFromPeer = r.str("callsFromPeer") != "false", online = r.bool("peerOnline"), seen = instant(r.str("peerLastSeen")),
                typing = if (r.bool("peerTyping")) r.str("peerTypingKind") ?: "text" else null, readAt = instant(r.str("peerReadAt")), deliveredAt = instant(r.str("peerDeliveredAt")), cursor = cursor, pendingReads = if (cursor == null) emptySet() else now.pendingReads + pendingReadIds)
        }
        if (full) { restoreBox(id); checkKey() }
        if (cursor == null) {
            if (_room.value?.id == id && (got.any { !it.me } || full)) runCatching { api.post("/app/chats/$id/read") }
        } else {
            while (true) {
                val current = _room.value ?: break
                if (current.id != id || current.pendingReads.isEmpty()) break
                val ids = current.pendingReads.take(300)
                if (runCatching { api.post("/app/chats/$id/read", obj("ids" to ids)) }.isFailure) break
                _room.update { room -> if (room?.id == id) room.copy(pendingReads = room.pendingReads - ids.toSet()) else room }
            }
        }
    }

    /** Ключ собеседника сменился: отправка остановлена, пока человек не подтвердит новый. */
    suspend fun checkKey() {
        val r = _room.value ?: return
        if (r.peer.isEmpty() || e2ee.state.value != E2ee.State.READY) return
        val changed = runCatching { e2ee.peerKey(r.peer).changed }.getOrNull() ?: return
        _room.update { if (it?.id == r.id) it.copy(keyChanged = changed) else it }
    }

    /* ---------- отправка ---------- */

    @Serializable private data class Waiting(val id: String, val chat: String, val peer: String, val type: String, val payload: JsonObject, val seconds: Int? = null,
        val mime: String? = null, val name: String? = null, val at: Long)

    private fun box(name: String) = e2ee.me + "|" + name

    /** Отправить. [bytes]: файл, голосовое, фото или видео. Ошибку показывает экран; неотправленное сообщение исчезает из переписки. */
    suspend fun send(type: String, text: String = "", reply: Reply? = null, place: JsonObject? = null, bytes: ByteArray? = null, mime: String = "", name: String = "", seconds: Int? = null) {
        val r = _room.value ?: return
        val payload = obj("body" to text, "reply" to reply?.let { obj("who" to it.who, "text" to it.text) }, "location" to place)
        val w = Waiting("p" + UUID.randomUUID(), r.id, r.peer, type, payload, seconds, bytes?.let { mime }, bytes?.let { name }, moment())
        put(shownWaiting(w, bytes, Msg.Status.SENDING))
        try { sending.withLock { deliver(w, bytes, false) } } catch (e: Exception) { drop(w.id); if (e is HkError && e.code == "peer_key_changed") checkKey(); throw e }
    }

    private val lastMoment = java.util.concurrent.atomic.AtomicLong()
    /** Время отправки, у каждого сообщения своё: по нему ждущие сообщения уходят по порядку. */
    private fun moment() = lastMoment.updateAndGet { maxOf(it + 1, System.currentTimeMillis()) }

    private fun shownWaiting(w: Waiting, bytes: ByteArray?, s: Msg.Status) = shown(Msg(w.id, true, w.type, Instant.ofEpochMilli(w.at), seconds = w.seconds ?: 0, status = s, local = bytes), w.payload)
        .copy(file = w.mime?.let { obj("mime" to it, "name" to w.name, "size" to (bytes?.size ?: 0)) })

    private fun put(m: Msg) = _room.update { r -> r?.copy(msgs = r.msgs.filter { it.id != m.id } + m) }
    private fun drop(id: String) = _room.update { r -> r?.copy(msgs = r.msgs.filter { it.id != id }) }

    private suspend fun deliver(w: Waiting, bytes: ByteArray?, again: Boolean) {
        val st = e2ee.init()
        if (st != E2ee.State.READY) throw HkError(if (st == E2ee.State.RESTORE) "e2ee_restore" else "e2ee_error")
        val ready = e2ee.peerReady(w.peer, again)
        if (ready.changed) throw HkError("peer_key_changed")
        if (ready.wait) return wait(w, bytes)
        var plain = w.payload; var media: String? = null
        if (bytes != null) {
            val kind = when (w.type) { "photo" -> "image"; "video" -> "video"; "voice" -> "audio"; else -> w.mime!!.substringBefore('/').takeIf { it in listOf("image", "video", "audio") } ?: "document" }
            val (ct, info) = e2ee.sealFile(bytes, w.mime!!)
            media = api.upload("/app/chats/${w.chat}/media?enc=1&kind=$kind", ct).text("id")
            plain = JsonObject(plain + ("media" to JsonObject(info + ("name" to toJson(w.name?.ifEmpty { "file" } ?: "file")))))
        }
        val enc = e2ee.encrypt(w.chat, plain, w.peer) ?: return wait(w, bytes)
        val m = api.post("/app/chats/${w.chat}/messages", obj("type" to w.type, "enc" to enc, "mediaId" to media, "duration" to w.seconds))
        e2ee.keepMine(m.text("id"), w.chat, plain)
        if (media != null && bytes != null) remember(media, bytes)
        store.write(listOf(Store.Op("outbox", box(w.id), null), Store.Op("outfile", box(w.id), null)))
        if (_room.value?.id == w.chat) { val done = read(w.chat, w.peer, m).copy(local = bytes); drop(w.id); put(done) }
    }

    /** У собеседника ещё нет ключа: сообщение ждёт здесь и уйдёт само. */
    private fun wait(w: Waiting, bytes: ByteArray?) {
        store.write(listOfNotNull(Store.Op("outbox", box(w.id), J.encodeToString(w)), bytes?.let { Store.Op("outfile", box(w.id), Crypto.b64(it)) }))
        if (_room.value?.id == w.chat) put(shownWaiting(w, bytes, Msg.Status.WAITING))
    }

    private fun waiting(): List<Waiting> = if (e2ee.me == null) emptyList() else store.rows("outbox", box("")).map { J.decodeFromString<Waiting>(it.second) }.sortedBy { it.at }
    private fun bytesOf(w: Waiting) = store.get("outfile", box(w.id))?.let(Crypto::unb64)

    private fun restoreBox(chat: String) = waiting().filter { it.chat == chat }.forEach { w -> if (_room.value?.msgs?.none { it.id == w.id } == true) put(shownWaiting(w, bytesOf(w), Msg.Status.WAITING)) }

    /** Отправить то, что ждало ключ собеседника. */
    suspend fun flush() = sending.withLock {
        for ((_, list) in waiting().groupBy { it.chat }) for (w in list) try { deliver(w, bytesOf(w), true) } catch (e: CancellationException) { throw e } catch (_: Exception) { break }
    }

    fun discard(id: String) { store.write(listOf(Store.Op("outbox", box(id), null), Store.Op("outfile", box(id), null))); drop(id) }

    /* ---------- файлы ---------- */

    private fun remember(id: String, b: ByteArray) { if (files.values.sumOf { it.size } > 40 shl 20) files.clear(); files[id] = b }

    /** Расшифрованный файл сообщения. На диск открытым не пишется. */
    suspend fun file(m: Msg): ByteArray {
        m.local?.let { return it }
        val id = m.mediaId ?: throw HkError("not_found"); files[id]?.let { return it }
        val raw = api.download("/app/chats/media/$id"); val info = m.file
        return (if (info.str("k") != null) e2ee.openFile(raw, info!!) else raw).also { remember(id, it) }
    }

    /* ---------- действия ---------- */

    suspend fun heart(m: Msg) {
        val r = _room.value ?: return; val on = !m.heart
        change(m.id) { it.copy(heart = on) }
        try { api.post("/app/chats/${r.id}/messages/${m.id}/heart", obj("on" to on)) } catch (e: HkError) { change(m.id) { it.copy(heart = !on) }; throw e }
    }

    private fun change(id: String, f: (Msg) -> Msg) = _room.update { r -> r?.copy(msgs = r.msgs.map { if (it.id == id) f(it) else it }) }

    suspend fun listened(m: Msg) { val r = _room.value ?: return; change(m.id) { it.copy(heard = true) }; runCatching { api.post("/app/chats/${r.id}/messages/${m.id}/listened") } }
    suspend fun typing(kind: String = "text") { _room.value?.let { r -> runCatching { api.post("/app/chats/${r.id}/typing", obj("kind" to kind)) } } }

    /** Переслать в другие переписки: для каждой сообщение шифруется заново. Возвращает, сколько ушло. */
    suspend fun forward(m: Msg, to: List<Chat>): Int {
        val r = _room.value ?: return 0; val p = e2ee.cached(m.id)?.p ?: throw HkError("cannot_forward")
        val plain = obj("body" to p.text("body"), "location" to p.at("location"), "media" to p.at("media")); val enc = LinkedHashMap<String, String>()
        for (c in to) runCatching { e2ee.encrypt(c.id, plain, c.peer, true) }.getOrNull()?.let { enc[c.id] = it }
        if (enc.isEmpty()) throw HkError("peer_no_key")
        val out = api.post("/app/chats/${r.id}/messages/${m.id}/forward", obj("to" to enc.keys, "enc" to enc))
        for (x in out.list("results")) if (x.bool("ok")) e2ee.keepMine(x.at("message").text("id"), x.text("chat"), plain)
        return out.int("sent") ?: 0
    }

    suspend fun accept(id: String) { api.post("/app/chats/$id/accept"); if (_room.value?.id == id) poll(true) }
    suspend fun decline(id: String) { api.post("/app/chats/$id/decline"); if (_room.value?.id == id) close(); refresh() }
    suspend fun block(peer: String, on: Boolean) { if (on) api.post("/app/blocks", obj("userId" to peer)) else api.del("/app/blocks/$peer"); if (_room.value?.peer == peer) poll(true) }
    suspend fun callsFrom(id: String, on: Boolean) { api.put("/app/chats/$id/calls", obj("on" to on)); poll(true) }
}
