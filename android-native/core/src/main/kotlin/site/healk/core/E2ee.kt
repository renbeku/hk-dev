package site.healk.core

import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import site.healk.core.Crypto.b64
import site.healk.core.Crypto.rnd
import site.healk.core.Crypto.unb64

/**
 * Сквозное шифрование HKS: то же, что `e2ee.js`, байт в байт по форматам. Меняется одно, меняется и другое.
 * Главное правило: ответу сервера о чужих ключах и подписях не верить, всё проверяется здесь.
 */
class E2ee(private val api: Api, private val store: Store, private val scope: CoroutineScope) {
    enum class State { OFF, LOADING, READY, RESTORE, ERROR }

    /** Содержимое сообщения и кто его на самом деле зашифровал. */
    @Serializable data class Opened(val p: JsonObject, val f: String? = null)
    data class Peer(val key: PubKey?, val changed: Boolean, val at: Long)
    data class Ready(val key: PubKey?, val changed: Boolean, val wait: Boolean)
    data class MyDevice(val id: String, val name: String, val seen: String?, val current: Boolean)
    data class LinkRequest(val id: String, val pub: String, val name: String, val code: String)
    data class Moving(val code: String, val n: Int, val all: Int?, val off: Boolean = false)
    class Doc(val name: String, val mime: String, val size: Long)

    private val _state = MutableStateFlow(State.OFF)
    val state: StateFlow<State> = _state
    private val _moving = MutableStateFlow<Moving?>(null)
    /** Идёт перенос переписки с другого устройства. */
    val moving: StateFlow<Moving?> = _moving

    @Volatile var me: String? = null; private set
    @Volatile var server: ServerKey? = null; private set
    /** У аккаунта предельное число устройств, это не подключено и новых сообщений не прочитает. */
    @Volatile var full = false; private set
    /** Прежний код восстановления перестал действовать после смены ключа. */
    @Volatile var lostBackup = false

    @Volatile private var key: AccountKey? = null
    @Volatile private var olds: List<OldKey> = emptyList()
    @Volatile private var dev: Device? = null
    val deviceId get() = dev?.id

    private val initLock = Mutex()
    private val sessions = Mutex()
    private val rotation = Mutex()
    private val gathering = Mutex()
    private val peers = ConcurrentHashMap<String, Peer>()
    private val checked = ConcurrentHashMap.newKeySet<String>()
    private val opened = ConcurrentHashMap<String, Opened>()
    private var linkJob: Job? = null

    private fun err(code: String) = HkError(code)
    private fun box(name: String) = (me ?: throw err("e2ee_restore")) + "|" + name
    private fun k() = key ?: throw err("no_key")
    private inline fun <reified T> load(table: String, name: String): T? = store.get(table, name)?.let { J.decodeFromString<T>(it) }
    private inline fun <reified T> save(table: String, name: String, v: T) = store.put(table, name, J.encodeToString(v))
    private inline fun <reified T> JsonElement.to(): T = J.decodeFromJsonElement(this)

    /* ---------- ключ аккаунта ---------- */

    private fun genKey(): AccountKey { val e = Crypto.genDh(); val s = Crypto.genPair("sign"); return AccountKey(e.priv, e.pub, s.priv, s.pub) }
    private fun ring() = load<KeyRing>("keys", box("ring")) ?: KeyRing()
    private fun use(r: KeyRing) { key = r.cur; olds = r.olds }

    /** Сделать ключ текущим. Прежний остаётся, чтобы открывать старые сообщения. */
    private fun adopt(next: AccountKey) {
        val was = ring()
        val list = (listOfNotNull(was.cur?.let { OldKey(it.encPriv, it.encPub, it.sigPub) }) + was.olds + next.prev.orEmpty().map { OldKey(Crypto.jwkOf(it.p, it.d), it.p, it.s) })
            .filter { it.encPub != next.encPub }.distinctBy { it.encPub }.take(40)
        KeyRing(next, list).let { save("keys", box("ring"), it); use(it) }
    }

    private fun stash(next: AccountKey) = save("keys", box("ring"), ring().copy(next = next))
    private fun mineIs(s: ServerKey?, k: AccountKey?) = s != null && k != null && s.encPub == k.encPub && s.sigPub == k.sigPub
    private suspend fun fetchMe(): JsonElement = api.get("/app/e2ee/me").also { server = it.at("key")?.to<ServerKey>() }

    suspend fun init(force: Boolean = false): State = initLock.withLock {
        if (!force && _state.value in listOf(State.READY, State.RESTORE)) return@withLock _state.value
        withContext(Dispatchers.Default) {
            if (_state.value != State.READY) _state.value = State.LOADING
            _state.value = try { start() } catch (e: CancellationException) { throw e } catch (_: Exception) { State.ERROR }
            _state.value
        }
    }

    private suspend fun start(again: Boolean = false): State {
        val r = fetchMe(); val id = r.text("userId")
        if (me != null && me != id) reset()
        me = id
        var st = ring()
        if (st.next != null && mineIs(server, st.next)) { adopt(st.next!!); st = ring() }
        val ready = when {
            mineIs(server, st.cur) -> { use(st); true }
            server == null -> {
                val rec = st.next ?: st.cur ?: genKey()
                if (st.cur == null) stash(rec)
                try { api.put("/app/e2ee/key", obj("encPub" to rec.encPub, "sigPub" to rec.sigPub)) }
                catch (e: HkError) { if (e.code == "key_exists" && !again) return start(true); throw e }
                adopt(rec); server = ServerKey(rec.encPub, rec.sigPub); true
            }
            else -> { use(st); takeRekey() }   // ключ аккаунта есть, но на этом телефоне его нет или он устарел
        }
        if (!ready) return State.RESTORE
        val lost = !runCatching { ensureDevice() }.getOrDefault(true)
        if (lost) return State.RESTORE
        if (r.bool("rotate")) runCatching { rotate() }
        return State.READY
    }

    /** Забыть всё из памяти (выход из аккаунта). Ключи на устройстве остаются, как и на сайте. */
    fun reset() {
        linkJob?.cancel(); linkJob = null; _moving.value = null
        key = null; olds = emptyList(); dev = null; me = null; server = null; full = false; lostBackup = false
        peers.clear(); opened.clear(); _state.value = State.OFF
    }

    /* ---------- ключи собеседников ---------- */

    private fun pin(uid: String): Pin? = load("pins", box(uid))
    private fun pinSet(uid: String, p: Pin) = save("pins", box(uid), p)
    private fun Pin.same(k: PubKey) = encPub == k.encPub && sigPub == k.sigPub

    suspend fun peerKey(uid: String, fresh: Boolean = false): Peer {
        val c = peers[uid]; val now = System.currentTimeMillis()
        var keyNow = c?.key; var at = c?.at ?: 0
        if (c == null || fresh || now - c.at >= 60_000) {
            val r = api.get("/app/e2ee/keys/$uid"); keyNow = r.at("key")?.to<PubKey>(); at = now
            val old = pin(uid)
            if (keyNow != null && old != null && !old.same(keyNow)) follow(uid, old, keyNow, r.list("chain").map { it.to<Hop>() })
        }
        val p = pin(uid)
        if (keyNow != null && p == null) pinSet(uid, Pin(keyNow.encPub, keyNow.sigPub))
        return Peer(keyNow, keyNow != null && p != null && !p.same(keyNow), at).also { peers[uid] = it }
    }

    private fun rotBase(uid: String, r: Hop) = listOf("hk-rotate", uid, r.oldEnc, r.oldSig, r.newEnc, r.newSig).joinToString("|")

    /** Ключи подписи, сменившиеся на пути от известного ключа до присланного, или null, если цепочка подписей не сошлась. */
    private fun walk(uid: String, from: PubKey, to: PubKey, chain: List<Hop>): List<String>? {
        val past = ArrayDeque<String>(); var hop = from
        for (r in chain) {
            if (PubKey(r.oldEnc, r.oldSig) != hop || !Crypto.verify(r.oldSig, rotBase(uid, r), r.proof)) continue
            past.addFirst(r.oldSig); hop = PubKey(r.newEnc, r.newSig)
            if (hop == to) return past
        }
        return null
    }

    private fun follow(uid: String, p: Pin, to: PubKey, chain: List<Hop>) {
        val past = walk(uid, PubKey(p.encPub, p.sigPub), to, chain) ?: return
        pinSet(uid, Pin(to.encPub, to.sigPub, (past + p.olds).distinct().take(15), (past + p.rot).distinct().take(15), System.currentTimeMillis(), p.v2))
    }

    /** Человек подтвердил новый ключ собеседника. [seen]: тот ключ, код безопасности которого человек видел. */
    suspend fun trustPeer(uid: String, seen: PubKey) {
        val c = peerKey(uid, true)
        if (c.key != seen) throw err("key_changed")
        if (!c.changed) return
        val p = pin(uid)!!
        pinSet(uid, Pin(seen.encPub, seen.sigPub, (listOf(p.sigPub) + p.olds).filter { it != seen.sigPub }.take(5), v2 = p.v2)); peers.remove(uid)
    }

    private suspend fun sigOf(uid: String, fresh: Boolean = false): String? {
        if (uid == me) return k().sigPub
        val c = peerKey(uid, fresh)
        return if (c.changed) pin(uid)?.sigPub else c.key?.sigPub
    }

    private fun markV2(uid: String) { pin(uid)?.let { if (!it.v2) pinSet(uid, it.copy(v2 = true)) } }
    private fun isV2(uid: String) = pin(uid)?.v2 == true

    /** 12 групп по 5 цифр: одинаковы у обоих собеседников, если между ними никто не встал. */
    suspend fun safetyCode(uid: String, seen: PubKey? = null): List<String>? {
        val pk = seen ?: peerKey(uid).key ?: return null; val mine = key ?: return null
        val h = Crypto.sha512(listOf(me!! to mine.encPub + mine.sigPub, uid to pk.encPub + pk.sigPub).sortedBy { it.first }.joinToString("|") { "${it.first}:${it.second}" })
        return (0 until 12).map { i -> ((0..3).fold(0L) { a, j -> (a shl 8) or (h[i * 4 + j].toLong() and 0xff) } % 100000).toString().padStart(5, '0') }
    }

    /* ---------- сообщения по ключу аккаунта (v1) ---------- */

    private fun wrapKey(priv: Jwk, pub: String, salt: ByteArray, uid: String) = Crypto.hkdf(Crypto.dh(priv, pub), salt, "hk-e2ee-wrap|$uid")
    private fun sigBase(chat: String, e: Envelope) = (listOf("hk1", chat, e.s, e.iv, e.ct, e.e) + e.w!!.toSortedMap().map { "${it.key}:${it.value}" }).joinToString("|")

    private fun seal1(chat: String, payload: JsonObject, peer: String, peerPub: String): String {
        val fk = rnd(32); val iv = rnd(12); val ct = Crypto.enc(fk, iv, payload.toString().encodeToByteArray(), "hk1|$chat")
        val eph = Crypto.genDh(); val e = unb64(eph.pub)
        val w = listOf(me!! to k().encPub, peer to peerPub).associate { (uid, pub) -> uid to b64(Crypto.sealIv(wrapKey(eph.priv, pub, e, uid), fk)) }
        val env = Envelope(1, me!!, b64(iv), b64(ct), eph.pub, w)
        return J.encodeToString(env.copy(g = Crypto.sign(k().sigPriv, sigBase(chat, env))))
    }

    private fun unwrap(wrapped: String, e: String): ByteArray {
        val raw = unb64(wrapped); val salt = unb64(e)
        for (p in listOf(k().encPriv) + olds.map { it.encPriv }) runCatching { return Crypto.openIv(wrapKey(p, e, salt, me!!), raw) }
        throw err("no_key")
    }

    /**
     * Расшифровать сообщение. Ошибки: `no_key` здесь его не открыть, `forged` подпись неверна или это повтор,
     * `peer_key_pending` подписано новым ключом собеседника, который ещё не подтвердили.
     */
    suspend fun open(chat: String, enc: String, peer: String, id: String): Opened = withContext(Dispatchers.Default) {
        cached(id)?.let { return@withContext it }
        k()
        val env = try { J.decodeFromString<Envelope>(enc) } catch (e: Exception) { throw HkError("forged", cause = e) }
        if (env.v == 2) return@withContext open2(chat, env, peer, id)
        val fk = unwrap(env.w?.get(me!!) ?: throw err("not_for_me"), env.e!!)
        val p = J.parseToJsonElement(Crypto.dec(fk, unb64(env.iv), unb64(env.ct), "hk1|$chat").decodeToString()) as JsonObject
        val base = sigBase(chat, env); var pending: String? = null
        val sigs = when (env.s) {
            me -> listOf(k().sigPub) + olds.map { it.sigPub }
            peer -> { val c = peerKey(peer); if (c.changed) pending = c.key!!.sigPub; pin(peer)?.let { listOf(it.sigPub) + it.olds }.orEmpty() }
            else -> emptyList()
        }
        if (sigs.none { Crypto.verify(it, base, env.g) }) throw err(if (pending != null && Crypto.verify(pending, base, env.g)) "peer_key_pending" else "forged")
        // Одноразовый ключ e входит в подпись: то же содержимое под другим номером это повтор, который подставил сервер.
        val seen = box("v1|" + env.e); val first = store.get("keys", seen)
        if (first != null && first != id) throw err("forged")
        if (first == null) store.put("keys", seen, id)
        Opened(p, env.s).also { keep(id, chat, it) }
    }

    /* ---------- расшифрованное на устройстве ---------- */

    @Serializable private data class Kept(val s: String, val p: JsonObject, val f: String? = null)

    fun cached(id: String): Opened? {
        if (me == null) return null
        return opened[id] ?: load<Kept>("msgs", box(id))?.let { Opened(it.p, it.f) }?.also { opened[id] = it }
    }

    fun keep(id: String, chat: String, m: Opened, backup: Boolean = true) {
        opened[id] = m; save("msgs", box(id), Kept(chat, m.p, m.f)); if (backup) histQueue(id)
    }

    /** Моё только что отправленное сообщение: с сервера его этот телефон уже не расшифрует. */
    fun keepMine(id: String, chat: String, p: JsonObject) = keep(id, chat, Opened(p, me))

    /* ---------- файлы ---------- */

    /** Зашифрованный файл и данные для сообщения (`media`): ключ, iv, тип и размер. */
    fun sealFile(bytes: ByteArray, mime: String): Pair<ByteArray, JsonObject> {
        val fk = rnd(32); val iv = rnd(12)
        return Crypto.enc(fk, iv, bytes) to obj("k" to b64(fk), "iv" to b64(iv), "mime" to mime, "size" to bytes.size)
    }

    fun openFile(bytes: ByteArray, info: JsonElement): ByteArray = Crypto.dec(unb64(info.text("k")), unb64(info.text("iv")), bytes)

    /** «Мои документы»: прочитать может только сам владелец. */
    fun sealDoc(bytes: ByteArray, name: String, mime: String): Pair<ByteArray, String> {
        if (_state.value != State.READY) throw err("e2ee_restore")
        val fk = rnd(32); val iv = rnd(12); val miv = rnd(12); val eph = Crypto.genDh()
        val meta = obj("name" to name.take(200).ifEmpty { "file" }, "mime" to mime, "size" to bytes.size).toString()
        val env = DocEnvelope(1, eph.pub, b64(Crypto.sealIv(wrapKey(eph.priv, k().encPub, unb64(eph.pub), me!!), fk)), b64(iv), b64(miv), b64(Crypto.enc(fk, miv, meta.encodeToByteArray(), "hkdoc1|meta")))
        return Crypto.enc(fk, iv, bytes, "hkdoc1") to J.encodeToString(env)
    }

    fun docMeta(enc: String): Doc {
        val env = J.decodeFromString<DocEnvelope>(enc)
        val m = J.parseToJsonElement(Crypto.dec(unwrap(env.w, env.e), unb64(env.miv), unb64(env.m), "hkdoc1|meta").decodeToString())
        return Doc(m.text("name"), m.text("mime"), m.num("size")?.toLong() ?: 0)
    }

    fun openDoc(enc: String, bytes: ByteArray): ByteArray = J.decodeFromString<DocEnvelope>(enc).let { Crypto.dec(unwrap(it.w, it.e), unb64(it.iv), bytes, "hkdoc1") }

    /* ---------- результаты анализов: то же, что в `e2ee.js` ---------- */

    /** Что показать у результата: OK действует, NEXT заменён, STOP отозван, иначе код ошибки в [code]. */
    data class ResultState(val kind: Kind, val code: String? = null) { enum class Kind { OK, NEXT, STOP, BAD } }

    private fun sha(b: ByteArray) = b64(Crypto.sha256(b))
    private fun sha(s: String) = sha(s.encodeToByteArray())
    private fun resKeysBase(lab: String, st: JsonElement) = listOf("hk-res", "keys", lab, st.text("signer"), st.text("n"),
        st.list("keys").joinToString(",") { listOf(it.text("n"), it.text("sig"), it.text("copy")).joinToString(":") }, st.list("members").map { it.string() }.sorted().joinToString(",")).joinToString("|")
    private fun resFileBase(r: JsonElement) = listOf("hk-res", "file", r.text("lab"), me, r.text("appt"), r.text("id"), r.text("v"), r.text("prev"), r.text("n"), r.text("at"),
        sha((r.at("tests") ?: JsonArray(emptyList())).toString()), r.text("hash"), sha(r.text("env"))).joinToString("|")
    private fun resStopBase(r: JsonElement, s: JsonElement) = listOf("hk-res", "stop", r.text("lab"), r.text("id"), s.text("reason"), s.text("n"), s.text("at")).joinToString("|")

    /**
     * Ключи результатов лаборатории, которым можно верить: номер и ключ подписи. [g]: ответ сервера о лаборатории ({ st, gone, chain }).
     * `res_key_changed`: ключ лаборатории сменился без подписи прежним, `res_key_wait`: список ещё не подписан новым ключом.
     */
    private suspend fun resultKeys(lab: String, g: JsonElement?): Map<Int, String> {
        val st = g.at("st") ?: throw err("res_forged"); val gone = g.bool("gone"); val signer = st.text("signer")
        if (st.at("keys") !is JsonArray || st.at("members") !is JsonArray) throw err("res_forged")
        var c = if (gone) null else peerKey(lab)
        if (c?.key != null && c.key.sigPub != signer) c = peerKey(lab, true)   // ключ могли сменить минуту назад
        if (c?.changed == true) throw err("res_key_changed")
        var trusted = c?.key?.sigPub; val genuine by lazy { Crypto.verify(signer, resKeysBase(lab, st), st.str("proof")) }
        if (gone) {   // лаборатории в HealKap уже нет: сверяем с тем ключом, который запомнили, смену принимаем по подписям
            val pin = pin(lab); trusted = if (pin == null) signer else pin.sigPub
            if (pin != null && pin.sigPub != signer) {
                val chain = g.list("chain").map { it.to<Hop>() }; val from = chain.find { it.oldSig == pin.sigPub }; val last = chain.find { it.newSig == signer }
                if (from != null && last != null && walk(lab, PubKey(from.oldEnc, from.oldSig), PubKey(last.newEnc, last.newSig), chain) != null) {
                    trusted = signer; pinSet(lab, pin.copy(encPub = last.newEnc, sigPub = last.newSig, olds = (listOf(pin.sigPub) + pin.olds).take(15)))
                }
            }
            if (pin == null && genuine) pinSet(lab, Pin("", signer))
        }
        if (trusted == null) throw err("res_forged")
        if (signer != trusted) throw err("res_key_wait")
        if (!genuine) throw err("res_forged")
        // Ключи из прежних проверенных списков остаются: лаборатория могла начать список заново, а старые файлы у пациента открываются.
        val was = load<Map<Int, String>>("keys", box("res|$lab")).orEmpty().toMutableMap()
        for (k in st.list("keys")) { val n = k.int("n") ?: throw err("res_forged"); val sig = k.text("sig"); if (was[n] != null && was[n] != sig) throw err("res_forged"); was[n] = sig }
        save("keys", box("res|$lab"), was.toMap()); return was
    }

    /** Проверить строку результата и, если дан шифр, его отпечаток. true: лаборатория отозвала файл, и подпись отзыва верна. */
    private fun checkResult(r: JsonElement, keys: Map<Int, String>, bytes: ByteArray? = null): Boolean {
        val s = r.at("stop"); val sig = keys[(s ?: r).int("n")] ?: throw err("res_key_gone")
        if (s != null) { if (!Crypto.verify(sig, resStopBase(r, s), s.str("sig"))) throw err("res_forged"); return true }
        if (!Crypto.verify(sig, resFileBase(r), r.str("sig")) || (bytes != null && sha(bytes) != r.text("hash"))) throw err("res_forged")
        return false
    }

    /** «Заменён» ставим по проверенной подписи новой строки, а не со слов сервера. */
    suspend fun resultStates(items: List<JsonElement>, labs: JsonElement?): Map<String, ResultState> = withContext(Dispatchers.Default) {
        val keys = HashMap<String, Result<Map<Int, String>>>(); val out = LinkedHashMap<String, ResultState>()
        for (r in items) out[r.text("id")] = try {
            val lab = r.text("lab"); val k = keys.getOrPut(lab) { try { Result.success(resultKeys(lab, labs.at(lab))) } catch (e: CancellationException) { throw e } catch (e: Exception) { Result.failure(e) } }.getOrThrow()
            ResultState(if (checkResult(r, k)) ResultState.Kind.STOP else ResultState.Kind.OK)
        } catch (e: CancellationException) { throw e } catch (e: Exception) { ResultState(ResultState.Kind.BAD, (e as? HkError)?.code ?: "res_forged") }
        fun ok(id: String?) = out[id]?.kind == ResultState.Kind.OK
        for (r in items) { val prev = r.str("prev"); if (prev != null && ok(r.text("id")) && ok(prev)) out[prev] = ResultState(ResultState.Kind.NEXT) }
        out
    }

    /** Код моего ключа: его называют лаборатории, когда она переспрашивает после смены телефона. */
    fun resultCode(): String { val m = key ?: return ""; val h = Crypto.sha256("hk-res|code|${m.encPub}|${m.sigPub}".encodeToByteArray())
        return (0 until 6).joinToString(" ") { i -> ((0..2).fold(0) { a, j -> (a shl 8) or (h[i * 3 + j].toInt() and 0xff) } % 10000).toString().padStart(4, '0') } }

    /** Файл открывается в другом приложении, поэтому страницей он быть не может, что бы ни стояло в описании. */
    private fun resMime(m: String) = if (m in setOf("application/pdf", "image/jpeg", "image/png")) m else "application/octet-stream"
    private fun resKey(env: JsonElement): ByteArray { k(); return try { unwrap(env.text("w"), env.text("e")) } catch (_: Exception) { throw err("res_no_key") } }

    fun resultMeta(r: JsonElement): Doc {
        val env = J.parseToJsonElement(r.text("env"))
        val m = J.parseToJsonElement(Crypto.dec(resKey(env), unb64(env.text("miv")), unb64(env.text("m")), "hk-res|meta|" + r.text("id")).decodeToString())
        return Doc(m.text("name"), resMime(m.text("mime")), m.num("size")?.toLong() ?: 0)
    }

    suspend fun openResult(r: JsonElement, labs: JsonElement?, bytes: ByteArray): Pair<Doc, ByteArray> = withContext(Dispatchers.Default) {
        if (checkResult(r, resultKeys(r.text("lab"), labs.at(r.text("lab"))), bytes)) throw err("res_stopped")
        val env = J.parseToJsonElement(r.text("env")); resultMeta(r) to Crypto.dec(resKey(env), unb64(env.text("iv")), bytes, "hk-res|data|" + r.text("id"))
    }

    /* ---------- устройство ---------- */

    private fun devSave(d: Device) { save("keys", box("dev"), d); dev = d }
    private fun devBase(uid: String, id: String, ik: String) = "hk-dev|$uid|$id|$ik"
    private fun spkBase(id: String, spk: Int, pub: String) = "hk-spk|$id|$spk|$pub"
    private fun newSpk(devId: String, id: Int): Spk { val p = Crypto.genDh(); return Spk(id, p.priv, p.pub, System.currentTimeMillis(), Crypto.sign(k().sigPriv, spkBase(devId, id, p.pub))) }
    private fun Spk.open() = obj("id" to id, "pub" to pub, "sig" to sig)
    private fun moreOpks(d: Device): Pair<Device, List<JsonObject>> {
        val fresh = (d.nextOpk until d.nextOpk + 60).associateWith { Crypto.genDh() }
        return d.copy(opks = d.opks + fresh, nextOpk = d.nextOpk + 60) to fresh.map { obj("id" to it.key, "pub" to it.value.pub) }
    }

    /** Телефон зарегистрирован и у него есть запас одноразовых ключей. false: его отключили с другого устройства, ключи здесь стёрты. */
    private suspend fun ensureDevice(): Boolean {
        var d = load<Device>("keys", box("dev"))?.takeIf { it.acctPub == k().sigPub }
        val mine = api.get("/app/e2ee/devices/$me").items().map { it.to<PeerDevice>() }.find { it.id == d?.id }
        if (d == null || mine == null) {
            if (d == null) {
                val id = UUID.randomUUID().toString(); val ik = Crypto.genDh()
                d = Device(id, ik, k().sigPub, Crypto.sign(k().sigPriv, devBase(me!!, id, ik.pub)), newSpk(id, 1))
            }
            devSave(d)
            try { api.post("/app/e2ee/devices", obj("id" to d.id, "ik" to d.ik.pub, "cert" to d.cert)) }
            catch (e: HkError) { if (e.code == "device_conflict") { revokedHere(); return false }; full = e.code == "too_many_devices"; throw e }
            full = false
            val (next, opks) = moreOpks(d); devSave(next)
            api.put("/app/e2ee/devices/${d.id}/prekeys", obj("spk" to d.spk.open(), "opks" to opks))
            return true
        }
        dev = d
        if (mine.mark) runCatching { api.post("/app/e2ee/devices", obj("id" to d.id, "ik" to d.ik.pub, "cert" to d.cert)) }
        val now = System.currentTimeMillis(); val day = 86_400_000L; var spk: JsonObject? = null; var opks: List<JsonObject>? = null
        if (now - d.spk.at > 7 * day) {
            d = d.copy(spkOld = (listOf(d.spk) + d.spkOld).filter { now - it.at < 40 * day }.take(6), spk = newSpk(d.id, d.spk.id + 1)); spk = d.spk.open()
        }
        if ((mine.opks ?: 0) < 30) moreOpks(d).let { d = it.first; opks = it.second }
        if (spk != null || opks != null) { devSave(d!!); api.put("/app/e2ee/devices/${d!!.id}/prekeys", obj("spk" to spk, "opks" to opks)) }
        return true
    }

    /** Телефон отключили с другого устройства: ключи и сохранённая здесь переписка стираются. */
    private fun revokedHere() {
        store.write(listOf("keys", "sessions", "msgs").flatMap { t -> store.rows(t, box("")).map { Store.Op(t, it.first, null) } })
        dev = null; key = null; olds = emptyList(); opened.clear(); _state.value = State.RESTORE
    }

    private suspend fun devicesOf(uid: String, again: Boolean = false): List<PeerDevice> {
        val list = api.get("/app/e2ee/devices/$uid").items().map { it.to<PeerDevice>() }
        val sig = sigOf(uid)
        val ok = if (sig == null) emptyList() else list.filter { d -> d.spk != null && genuine(sig, uid, d) }
        // Подписи не сошлись: возможно, ключ только что сменили, а здесь ещё прежний.
        if (!again && ok.size < list.size) {
            if (uid == me) syncKey() else peerKey(uid, true)
            if (key != null && sigOf(uid) != sig) return devicesOf(uid, true)
        }
        if (uid != me && ok.isNotEmpty()) markV2(uid)
        return ok
    }

    private fun genuine(sig: String, uid: String, d: PeerDevice): Boolean {
        val s = d.spk ?: return false; val vk = listOf(sig, uid, d.id, d.ik, d.cert, s.id, s.pub, s.sig).joinToString("|")
        return vk in checked || (Crypto.verify(sig, devBase(uid, d.id, d.ik), d.cert) && Crypto.verify(sig, spkBase(d.id, s.id, s.pub), s.sig)).also { if (it) checked += vk }
    }

    suspend fun myDevices(): List<MyDevice> = api.get("/app/e2ee/devices/$me").items().map { MyDevice(it.text("id"), it.text("name"), it.str("last_seen_at"), it.str("id") == dev?.id) }

    /* ---------- сессии и сообщения v2 ---------- */

    private fun sessGet(id: String): List<Session> = load<List<Session>>("sessions", box(id)).orEmpty().filter { dev!!.id in it.ad.split('|') }
    private fun adOf(au: String, ad: String, aik: String, bu: String, bd: String, bik: String) = "hk-ad|$au|$ad|$aik|$bu|$bd|$bik"
    private fun secret(parts: List<ByteArray>) = b64(Crypto.hkdf(parts.fold(ByteArray(32) { -1 }) { a, b -> a + b }, Ratchet.ZERO, "hk-x3dh"))

    private suspend fun initSession(b: PeerDevice, uid: String): Session? {
        val sig = sigOf(uid) ?: return null; val spk = b.spk ?: return null
        if (!genuine(sig, uid, b)) return null
        val d = dev!!; val ek = Crypto.genDh()
        val sk = secret(listOfNotNull(Crypto.dh(d.ik.priv, spk.pub), Crypto.dh(ek.priv, b.ik), Crypto.dh(ek.priv, spk.pub), b.opk?.let { Crypto.dh(ek.priv, it.pub) }))
        val dhs = Crypto.genDh(); val (rk, cks) = Ratchet.rootKey(sk, Crypto.dh(dhs.priv, spk.pub))
        return Session(adOf(me!!, d.id, d.ik.pub, uid, b.id, b.ik), rk, dhs, spk.pub, cks, ek = ek.pub, x = Intro(d.ik.pub, ek.pub, spk.id, b.opk?.id, d.cert), peerIk = b.ik)
    }

    private suspend fun respSession(x: Intro, su: String, sd: String): Session {
        fun cert(pub: String?) = Crypto.verify(pub, devBase(su, sd, x.ik), x.cert)
        // Сообщение могли отправить до смены ключа, а открыть после: тогда устройство подписано прежним ключом.
        suspend fun known() = cert(sigOf(su, true)) || (if (su == me) k().prev.orEmpty().map { it.s } else pin(su)?.rot.orEmpty()).any { cert(it) }
        var fine = known()
        if (!fine && su == me) { syncKey(); fine = key != null && known() }
        if (!fine) { val c = if (su == me) null else peerKey(su); throw err(if (c != null && c.changed && cert(c.key!!.sigPub)) "peer_key_pending" else "forged") }
        val d = dev!!; val spk = (listOf(d.spk) + d.spkOld).find { it.id == x.spk }; val opk = x.opk?.let { d.opks[it] }
        if (spk == null || (x.opk != null && opk == null)) throw err("no_prekey")
        val sk = secret(listOfNotNull(Crypto.dh(spk.priv, x.ik), Crypto.dh(d.ik.priv, x.ek), Crypto.dh(spk.priv, x.ek), opk?.let { Crypto.dh(it.priv, x.ek) }))
        return Session(adOf(su, sd, x.ik, me!!, d.id, d.ik.pub), sk, Pair256(spk.priv, spk.pub), ek = x.ek, peerIk = x.ik)
    }

    private suspend fun seal2(chat: String, payload: JsonObject, peer: String, peerDevs: List<PeerDevice>): String {
        val others = devicesOf(me!!).filter { it.id != dev?.id }
        if (_state.value != State.READY || dev == null) throw err("e2ee_restore")
        val fk = rnd(32); val iv = rnd(12); val ct = Crypto.enc(fk, iv, payload.toString().encodeToByteArray(), "hk2|$chat|$me")
        val inner = obj("k" to b64(fk), "c" to chat, "m" to me).toString().encodeToByteArray()
        val out = LinkedHashMap<String, Ratcheted>()
        sessions.withLock {
            val ops = mutableListOf<Store.Op>()
            for ((d, uid) in peerDevs.map { it to peer } + others.map { it to me!! }) {
                var list = sessGet(d.id)
                if (list.firstOrNull()?.peerIk != d.ik) {
                    val b = runCatching { api.post("/app/e2ee/devices/${d.id}/claim").to<PeerDevice>() }.getOrNull()
                    if (b == null || b.ik != d.ik) continue
                    val st = initSession(b.copy(id = d.id), uid) ?: continue
                    list = (listOf(st) + list.filter { it.peerIk == d.ik }).take(5)
                }
                val (next, m) = Ratchet.encrypt(list[0], inner)
                out[d.id] = m; ops += Store.Op("sessions", box(d.id), J.encodeToString(listOf(next) + list.drop(1)))
            }
            // Сначала состояние на диск, потом сообщение в сеть: один ключ не должен использоваться дважды.
            if (ops.isNotEmpty()) store.write(ops)
        }
        if (peerDevs.none { it.id in out }) throw err("e2ee_error")
        return J.encodeToString(Envelope(2, me!!, b64(iv), b64(ct), sd = dev!!.id, d = out))
    }

    private suspend fun open2(chat: String, env: Envelope, peer: String, id: String): Opened {
        if (env.s != me && env.s != peer) throw err("forged")
        val sd = env.sd ?: throw err("forged"); val m = env.d?.get(dev?.id ?: "") ?: throw err("no_key")
        return sessions.withLock {
            cached(id)?.let { return@withLock it }
            val list = sessGet(sd); var fresh: Session? = null
            val cands = if (m.x == null) list else list.find { it.ek == m.x.ek }?.let { listOf(it) } ?: listOf(respSession(m.x, env.s, sd).also { fresh = it })
            var used: Session? = null; var next: Session? = null; var pt: ByteArray? = null
            for (c in cands) { val r = runCatching { Ratchet.decrypt(c, m) }.getOrNull() ?: continue; used = c; next = r.first; pt = r.second; break }
            if (used == null || next == null || pt == null) throw err("no_key")
            val km = J.parseToJsonElement(pt.decodeToString())
            // Чья это сессия, записано в ней самой: собеседник не может выдать своё сообщение за моё.
            val ad = used.ad.split('|'); val owner = if (ad[2] == sd) ad[1] else ad[4]
            if (km.str("c") != chat || km.str("m") != env.s || owner != env.s) throw err("forged")
            val p = J.parseToJsonElement(Crypto.dec(unb64(km.text("k")), unb64(env.iv), unb64(env.ct), "hk2|$chat|${env.s}").decodeToString()) as JsonObject
            val ops = mutableListOf(
                Store.Op("sessions", box(sd), J.encodeToString((listOf(next) + list.filter { it !== used }).take(5))),
                Store.Op("msgs", box(id), J.encodeToString(Kept(chat, p, env.s))),
            )
            val opk = m.x?.opk
            if (fresh != null && opk != null) { dev = dev!!.let { it.copy(opks = it.opks - opk) }; ops += Store.Op("keys", box("dev"), J.encodeToString(dev!!)) }
            store.write(ops)
            if (env.s != me) markV2(env.s)
            Opened(p, env.s).also { opened[id] = it; histQueue(id) }
        }
    }

    /** Можно ли сейчас писать: changed ключ собеседника сменился и не подтверждён, wait сообщение подождёт на телефоне. */
    suspend fun peerReady(uid: String, fresh: Boolean = false): Ready {
        val c = peerKey(uid, fresh)
        return Ready(c.key, c.changed, c.key == null || (!c.changed && isV2(uid) && devicesOf(uid).isEmpty()))
    }

    /** null: собеседник ещё не создал ключ, сообщение подождёт. Без шифрования ничего не отправляется никогда. */
    suspend fun encrypt(chat: String, payload: JsonObject, peer: String, fresh: Boolean = false): String? = withContext(Dispatchers.Default) {
        if (_state.value != State.READY) throw err("e2ee_restore")
        val pk = peerKey(peer, fresh); val pub = pk.key ?: return@withContext null
        if (pk.changed) throw err("peer_key_changed")
        val list = devicesOf(peer)
        if (list.isEmpty()) return@withContext if (isV2(peer)) null else seal1(chat, payload, peer, pub.encPub)
        if (dev == null) ensureDevice()
        seal2(chat, payload, peer, list)
    }

    /* ---------- смена ключа аккаунта ---------- */

    private fun boxKey(priv: Jwk, pub: String, id: String) = Crypto.hkdf(Crypto.dh(priv, pub), Ratchet.ZERO, "hk-rekey|$me|$id")
    private fun boxBase(id: String, b: RekeyBox) = listOf("hk-rekey", me, id, b.e, b.iv, b.ct).joinToString("|")

    private fun rekeyed(rec: AccountKey) {
        val d = dev!!
        devSave(d.copy(acctPub = rec.sigPub, cert = Crypto.sign(rec.sigPriv, devBase(me!!, d.id, d.ik.pub)), spk = d.spk.copy(sig = Crypto.sign(rec.sigPriv, spkBase(d.id, d.spk.id, d.spk.pub)))))
        adopt(rec)
    }

    /** Ключ аккаунта сменило другое моё устройство: забрать новый, если его подписал прежний. */
    private suspend fun takeRekey(): Boolean = runCatching {
        val mine = key ?: return false; val now = server ?: return false
        val d = load<Device>("keys", box("dev")) ?: return false
        if (d.acctPub != mine.sigPub && d.acctPub != now.sigPub) return false
        val r = api.get("/app/e2ee/rekey/${d.id}")
        walk(me!!, PubKey(mine.encPub, mine.sigPub), now.pub, r.list("chain").map { it.to<Hop>() }) ?: return false
        val b = J.decodeFromString<RekeyBox>(r.text("box"))
        if (!Crypto.verify(now.sigPub, boxBase(d.id, b), b.g)) return false
        val rec = J.decodeFromString<AccountKey>(Crypto.dec(boxKey(d.ik.priv, b.e, d.id), unb64(b.iv), unb64(b.ct)).decodeToString())
        if (rec.encPub != now.encPub || rec.sigPub != now.sigPub) return false
        dev = d; rekeyed(rec); true
    }.getOrDefault(false)

    private suspend fun syncKey() {
        if (key == null || _state.value != State.READY) return
        fetchMe()
        if (!mineIs(server, key) && !takeRekey()) _state.value = State.RESTORE
    }

    private suspend fun rotate(cut: String? = null): Boolean = rotation.withLock {
        repeat(4) {
            val r = api.get("/app/e2ee/rotate" + if (cut != null) "?cut=$cut" else ""); val cur = k()
            if (r.str("encPub") != cur.encPub) { syncKey(); return@withLock false }
            val rec = genKey().copy(
                prev = (listOf(PrevKey(cur.encPub, cur.encPriv.d, cur.sigPub)) + cur.prev.orEmpty()).take(40),
                hk = cur.hk?.let { b64(rnd(32)) }, hks = cur.hk?.let { (listOf(it) + cur.hks.orEmpty()).take(40) },
            )
            val plain = J.encodeToString(rec).encodeToByteArray()
            val (keep, drop) = r.list("devices").map { it.to<PeerDevice>() }.partition { it.keep && genuine(cur.sigPub, me!!, it) }
            val out = keep.map { d ->
                val eph = Crypto.genDh(); val iv = rnd(12)
                val b = RekeyBox(eph.pub, b64(iv), b64(Crypto.enc(boxKey(eph.priv, d.ik, d.id), iv, plain)))
                obj("id" to d.id, "cert" to Crypto.sign(rec.sigPriv, devBase(me!!, d.id, d.ik)), "spk" to d.spk!!.id, "spkSig" to Crypto.sign(rec.sigPriv, spkBase(d.id, d.spk.id, d.spk.pub)),
                    "box" to J.encodeToString(b.copy(g = Crypto.sign(rec.sigPriv, boxBase(d.id, b)))))
            }
            if (dev == null || !(full || keep.any { it.id == dev!!.id })) throw err("e2ee_error")   // себя без ключа не оставляем
            val hop = Hop(cur.encPub, cur.sigPub, rec.encPub, rec.sigPub, "")
            try {
                api.post("/app/e2ee/rotate", obj("oldEnc" to cur.encPub, "encPub" to rec.encPub, "sigPub" to rec.sigPub, "proof" to Crypto.sign(cur.sigPriv, rotBase(me!!, hop)), "devices" to out, "drop" to drop.map { it.id }, "cut" to cut))
            } catch (e: HkError) {
                if (e.code == "rekey_stale") return@repeat
                if (e.code == "key_changed") { syncKey(); return@withLock false }
                throw e
            }
            lostBackup = server?.hasBackup == true
            rekeyed(rec); server = server!!.copy(encPub = rec.encPub, sigPub = rec.sigPub, hasBackup = false, due = false)
            return@withLock true
        }
        throw err("e2ee_error")
    }

    /** Отключить другое моё устройство, а без [id] только сменить ключ. Ключ аккаунта сменяется, поэтому сервер сначала просит подтвердить личность (`stepup_required`). */
    suspend fun revokeDevice(id: String?) = withContext(Dispatchers.Default) {
        syncKey(); if (_state.value != State.READY) throw err("e2ee_restore")
        if (server!!.confirm || id == null) { if (!rotate(id)) throw err("key_changed") } else api.del("/app/e2ee/devices/$id")
        if (full) runCatching { ensureDevice() }
        if (!server!!.confirm && fetchMe().bool("rotate")) runCatching { rotate() }
    }

    /* ---------- код восстановления ---------- */

    private fun norm(code: String) = code.uppercase().filter { it in 'A'..'Z' || it in '0'..'9' }
    private fun codeKey(code: String, salt: ByteArray, rounds: Int) = Crypto.pbkdf2("hk-e2ee-backup|${norm(code)}".encodeToByteArray(), salt, rounds)

    suspend fun makeBackup(): String = withContext(Dispatchers.Default) {
        syncKey(); if (_state.value != State.READY) throw err("e2ee_restore")
        if (k().hk == null) adopt(k().copy(hk = b64(rnd(32))))   // ключ копии истории едет вместе с ключом аккаунта
        val code = rnd(24).map { ALPHABET[it.toInt() and 31] }.joinToString("")
        val salt = rnd(16); val iv = rnd(12); val rounds = 210_000
        val ct = Crypto.enc(codeKey(code, salt, rounds), iv, J.encodeToString(k()).encodeToByteArray())
        api.put("/app/e2ee/backup", obj("encPub" to k().encPub, "backup" to J.encodeToString(Backup(1, b64(salt), rounds, b64(iv), b64(ct)))))
        server = server!!.copy(hasBackup = true)
        store.rows("msgs", box("")).forEach { histQueue(it.first.substringAfter('|')) }
        code.chunked(4).joinToString(" ")
    }

    suspend fun restoreWithCode(code: String) = withContext(Dispatchers.Default) {
        if (norm(code).length != 24) throw err("bad_code")
        val b = J.decodeFromString<Backup>(api.get("/app/e2ee/backup").text("backup"))
        if (b.i !in 1..5_000_000) throw err("bad_code")
        val rec = try { J.decodeFromString<AccountKey>(Crypto.dec(codeKey(code, unb64(b.s), b.i), unb64(b.iv), unb64(b.ct)).decodeToString()) } catch (_: Exception) { throw err("bad_code") }
        finishRestore(rec)
    }

    private suspend fun finishRestore(rec: AccountKey) {
        fetchMe(); if (server?.encPub != rec.encPub) throw err("key_changed")
        adopt(rec); runCatching { ensureDevice() }; _state.value = State.READY
    }

    /** Новый ключ вместо потерянного: прежние сообщения здесь не откроются, собеседники увидят отметку о смене ключа. */
    suspend fun resetKey() = withContext(Dispatchers.Default) {
        val rec = genKey(); stash(rec)
        api.put("/app/e2ee/key", obj("encPub" to rec.encPub, "sigPub" to rec.sigPub, "replace" to true))
        adopt(rec); server = ServerKey(rec.encPub, rec.sigPub, confirm = server?.confirm == true)
        runCatching { ensureDevice() }; _state.value = State.READY
    }

    /* ---------- перенос с другого устройства ---------- */

    private fun linkKey(priv: Jwk, pub: String) = Crypto.hkdf(Crypto.dh(priv, pub), ByteArray(16), "hk-e2ee-link")
    private val codes = ConcurrentHashMap<String, String>()

    /** 20 цифр из временного ключа нового устройства. Считаются медленно и зависят от аккаунта: подобрать ключ с тем же кодом нельзя. */
    private fun linkCode(pub: String): String = codes.getOrPut("$me|$pub") {
        val h = Crypto.pbkdf2(unb64(pub), "hk-e2ee-link-code|$me".encodeToByteArray(), 300_000)
        java.math.BigInteger(1, h).mod(java.math.BigInteger.TEN.pow(20)).toString().padStart(20, '0').chunked(4).joinToString(" ")
    }

    /** Попросить ключ и переписку у подключённого устройства. Ход виден в [moving], ошибка приходит в [onEnd] (null: всё перенесено). */
    suspend fun requestLink(onEnd: (HkError?) -> Unit) = withContext(Dispatchers.Default) {
        cancelLink()
        val tmp = Crypto.genDh()
        val l = LinkState(api.post("/app/e2ee/link", obj("pub" to tmp.pub)).text("id"), tmp.pub, tmp.priv, System.currentTimeMillis())
        save("keys", box("link"), l); runLink(l, onEnd)
    }

    /** Продолжить перенос, который прервался вместе с приложением. */
    fun resumeLink(onEnd: (HkError?) -> Unit) {
        if (linkJob?.isActive == true || _state.value !in listOf(State.READY, State.RESTORE)) return
        load<LinkState>("keys", box("link"))?.let { l -> scope.launch(Dispatchers.Default) { runLink(l, onEnd) } }
    }

    suspend fun cancelLink() {
        linkJob?.cancel(); linkJob = null; _moving.value = null
        load<LinkState>("keys", box("link"))?.let { store.del("keys", box("link")); runCatching { api.del("/app/e2ee/link/${it.id}") } }
    }

    private fun runLink(from: LinkState, onEnd: (HkError?) -> Unit) {
        val code = linkCode(from.pub); val own = box("link"); val url = "/app/e2ee/link/${from.id}"; var l = from
        _moving.value = Moving(code, l.n, l.all)
        fun show(off: Boolean = false) { _moving.value = Moving(code, l.n, l.all, off) }
        suspend fun <T> retry(fn: suspend () -> T): T {
            var i = 0
            while (true) {
                try { return fn().also { if (i > 1) show() } }
                catch (e: HkError) { if (!(e.net || e.status == 429 || e.status >= 500)) throw e; if (i > 0) show(true) }
                delay(minOf(1000L shl minOf(i++, 4), 15_000))
            }
        }
        linkJob = scope.launch(Dispatchers.Default) {
            val end = try {
                var r = retry { api.get(url) }
                while (r.str("box") == null) { delay(3000); r = retry { api.get(url) } }
                val b = J.decodeFromString<LinkBox>(r.text("box")); val lk = linkKey(l.priv, b.e)
                val rec = J.decodeFromString<AccountKey>(Crypto.dec(lk, unb64(b.iv), unb64(b.ct)).decodeToString())
                l = l.copy(all = r.int("parts") ?: 0); save("keys", own, l); show()
                // Сначала ключ: с этой минуты новые сообщения шифруют и для этого телефона.
                if (_state.value != State.READY) retry { finishRestore(rec) }
                else if (rec.encPub == k().encPub && rec.hk != null && k().hk == null) adopt(k().copy(hk = rec.hk, hks = rec.hks))
                while (l.n < l.all!!) {
                    val part = Crypto.openIv(lk, unb64(retry { api.get("$url/part/${l.n}") }.text("blob")), "hk-part|${l.n}")
                    for (x in J.parseToJsonElement(part.decodeToString()).items()) if (cached(x.text("i")) == null)
                        keep(x.text("i"), x.text("s"), Opened(x.at("p") as? JsonObject ?: continue, x.str("f")), false)
                    l = l.copy(n = l.n + 1); save("keys", own, l); show()
                }
                store.del("keys", own); runCatching { api.del(url) }; null
            } catch (e: CancellationException) { throw e } catch (e: HkError) {
                if (e.status == 404) { store.del("keys", own); err(if (l.all != null) "link_lost" else if (System.currentTimeMillis() - l.at > 14 * 60_000) "timeout" else "declined") }
                else { if (e.code == "key_changed") store.del("keys", own); e }
            } catch (_: Exception) { err("link_lost") }
            _moving.value = null; onEnd(end)
        }
    }

    /** Запросы новых устройств, которые хотят подключиться к этому аккаунту. */
    suspend fun pendingLinks(): List<LinkRequest> = withContext(Dispatchers.Default) {
        if (_state.value != State.READY) return@withContext emptyList()
        val own = load<LinkState>("keys", box("link"))?.id
        api.get("/app/e2ee/link").items().filter { it.str("id") != own }.map { LinkRequest(it.text("id"), it.text("pub"), it.text("name"), linkCode(it.text("pub"))) }
    }

    suspend fun approveLink(l: LinkRequest) = withContext(Dispatchers.Default) {
        syncKey(); if (_state.value != State.READY) throw err("e2ee_restore")
        val eph = Crypto.genDh(); val lk = linkKey(eph.priv, l.pub); var parts = 0
        val cur = mutableListOf<JsonObject>(); var size = 0
        suspend fun flush() {
            if (cur.isEmpty() || parts >= 2000) return
            api.put("/app/e2ee/link/${l.id}/part/$parts", obj("blob" to b64(Crypto.sealIv(lk, toJson(cur).toString().encodeToByteArray(), "hk-part|$parts"))))
            parts++; cur.clear(); size = 0
        }
        for ((id, v) in store.rows("msgs", box(""))) {
            val m = J.decodeFromString<Kept>(v); val x = obj("i" to id.substringAfter('|'), "s" to m.s, "p" to m.p, "f" to m.f); val n = x.toString().length
            if (n > 600_000) continue
            if (size + n > 600_000) flush()
            cur += x; size += n
        }
        flush()
        val iv = rnd(12); val b = LinkBox(eph.pub, b64(iv), b64(Crypto.enc(lk, iv, J.encodeToString(k()).encodeToByteArray())))
        api.post("/app/e2ee/link/${l.id}", obj("box" to J.encodeToString(b), "parts" to parts))
        Unit
    }

    suspend fun declineLink(id: String) { runCatching { api.del("/app/e2ee/link/$id") } }

    /* ---------- ещё не открытые сообщения ---------- */

    /**
     * Загрузить и открыть сообщения, до которых человек ещё не дошёл: их ключ есть только у этого телефона.
     * Нужно перед подключением нового устройства и перед созданием кода. Возвращает, сколько не удалось.
     */
    suspend fun gather(): Int = gathering.withLock {
        withContext(Dispatchers.Default) {
            if (_state.value != State.READY || full) return@withContext 0
            if (dev == null) ensureDevice()
            val id = dev?.id ?: return@withContext 0
            var after = dev!!.swept.orEmpty(); val need = LinkedHashMap<String, String>(); var upTo: String
            while (true) {
                val r = api.get("/app/e2ee/unread?device=$id" + if (after.isEmpty()) "" else "&after=" + java.net.URLEncoder.encode(after, "UTF-8"))
                for (x in r.list("items")) if (cached(x.text("id")) == null) need[x.text("id")] = x.text("at")
                val last = r.list("items").lastOrNull()?.str("at")
                if (!r.bool("more") || last == null || last == after) { upTo = r.text("now"); break }
                after = last
            }
            var bad: String? = null; var failed = 0; val stop = System.currentTimeMillis() + 120_000
            fun missed(m: String) { failed++; val t = need[m] ?: return; if (bad == null || t < bad!!) bad = t }
            for (part in need.keys.chunked(40)) {
                val got = if (System.currentTimeMillis() > stop) null else withTimeoutOrNull(20_000) { runCatching { api.post("/app/e2ee/unread", obj("ids" to part)).items() }.getOrNull() }
                if (got == null) { part.forEach { missed(it) }; continue }
                for (m in got) try { open(m.text("chat"), m.text("enc"), m.text("peer"), m.text("id")) }
                catch (e: HkError) { if (e.code == "peer_key_pending" || e.net || e.status == 401 || e.status == 429 || e.status >= 500) missed(m.text("id")) }
                catch (e: CancellationException) { throw e } catch (_: Exception) {}   // это здесь не откроется никогда
            }
            val mark = bad?.takeIf { it < upTo } ?: upTo
            sessions.withLock { dev?.let { if (it.id == id && it.swept != mark) devSave(it.copy(swept = mark)) } }
            failed
        }
    }

    /* ---------- резервная копия истории ---------- */

    private val queue = LinkedHashSet<String>()
    private var flushing: Job? = null

    private fun histQueue(id: String) {
        if (server?.hasBackup != true || key?.hk == null) return
        synchronized(queue) { queue += id; if (flushing?.isActive == true) return; flushing = scope.launch(Dispatchers.Default) { delay(2500); histFlush() } }
    }

    private suspend fun histFlush() {
        while (true) {
            val part = synchronized(queue) { queue.take(100).also { queue.removeAll(it.toSet()) } }
            if (part.isEmpty()) return
            try {
                val hk = unb64(key?.hk ?: return)
                val items = part.mapNotNull { id -> load<Kept>("msgs", box(id))?.let { obj("m" to id, "b" to b64(Crypto.sealIv(hk, J.encodeToString(it).encodeToByteArray(), id))) } }
                api.put("/app/e2ee/history", obj("items" to items)); delay(300)
            } catch (e: HkError) { if (me == null) return; synchronized(queue) { queue += part }; delay(30_000) }
        }
    }

    /** Подтянуть историю переписки из резервной копии. Возвращает, сколько сообщений появилось. */
    suspend fun history(chat: String): Int = withContext(Dispatchers.Default) {
        val mine = key; val own = me
        if (mine?.hk == null) return@withContext 0
        val rows = runCatching { api.get("/app/e2ee/history?chat=$chat").items() }.getOrElse { return@withContext 0 }
        if (me != own) return@withContext 0
        val keys = (listOf(mine.hk) + mine.hks.orEmpty()).map(::unb64)
        rows.count { r ->
            val id = r.text("m"); if (cached(id) != null) return@count false
            keys.any { hk -> runCatching { val m = J.decodeFromString<Kept>(Crypto.openIv(hk, unb64(r.text("b")), id).decodeToString()); keep(id, m.s, Opened(m.p, m.f), false) }.isSuccess }
        }
    }

    private companion object { const val ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789" }
}
