package site.healk.core

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Переписка между этим приложением и настоящим `e2ee.js` через настоящий сервер. */
class E2eeTest {
    private val anna = Person("patient"); private val doc = Person("doctor")
    private val chat = tool("chat", "a" to doc.login, "b" to anna.login).text("id")
    init { tool("api", "login" to anna.login, "method" to "POST", "url" to "/api/app/chats/$chat/accept", "body" to EMPTY) }   // заявка на переписку принята
    private fun web(from: Person, to: Person, body: String, slot: String = "1") = tool("send", "from" to from.login, "to" to to.login, "body" to body, "slot" to slot)
    private fun webRead(who: Person, peer: Person, slot: String = "1") = tool("read", "login" to who.login, "peer" to peer.login, "slot" to slot).items().map { it.body() }

    /** Переписка в обе стороны, одноразовые ключи и повторное открытие. */
    @Test fun bothWaysAndReopen() = runBlocking {
        val a = anna.phone(); assertEquals(E2ee.State.READY, a.e2ee.init())
        assertNull(a.e2ee.encrypt(chat, obj("body" to "рано"), doc.id), "без ключа собеседника ничего не шифруется и не уходит")
        tool("state", "login" to doc.login)
        assertEquals(2, web(doc, anna, "Здравствуйте").int("v"))
        assertEquals(listOf("Здравствуйте"), a.read(chat, doc))
        val said = (1..5).map { "Ответ $it" }; said.forEach { a.send(chat, doc, it) }
        web(doc, anna, "Хорошо"); a.send(chat, doc, "Спасибо 🙂")
        val all = listOf("Здравствуйте") + said + "Хорошо" + "Спасибо 🙂"
        assertEquals(all, webRead(doc, anna)); assertEquals(all, a.read(chat, doc))
        // Приложение закрыли и открыли: ключи и переписка берутся с устройства.
        val again = Phone(a.api, a.store); assertEquals(E2ee.State.READY, again.e2ee.init()); assertEquals(all, again.read(chat, doc))
        web(doc, anna, "Ещё одно"); assertEquals(all + "Ещё одно", again.read(chat, doc))
        assertEquals(tool("safety", "login" to doc.login, "peer" to anna.login).list("code").map { it.toString().trim('"') }, again.e2ee.safetyCode(doc.id))
    }

    /** Пропущенные и переставленные сообщения. */
    @Test fun skippedAndReordered() = runBlocking {
        val a = anna.phone(); a.e2ee.init(); tool("state", "login" to doc.login)
        repeat(6) { web(doc, anna, "п$it") }
        val m = a.messages(chat)
        for (i in listOf(4, 0, 5, 2, 1, 3)) assertEquals("п$i", a.e2ee.open(chat, m[i].text("enc"), doc.id, m[i].text("id")).p.text("body"))
        a.send(chat, doc, "все на месте"); assertEquals("все на месте", webRead(doc, anna).last())
        // То же содержимое под другим номером или с испорченным шифротекстом не открывается.
        val env = J.decodeFromString<Envelope>(m[2].text("enc"))
        assertFailsWith<Exception> { a.e2ee.open(chat, m[2].text("enc"), doc.id, "другой") }
        assertFailsWith<Exception> { a.e2ee.open(chat, J.encodeToString(env.copy(s = anna.id)), doc.id, "чужой") }
        Unit
    }

    /** Файл туда и обратно. */
    @Test fun files() = runBlocking {
        val a = anna.phone(); a.e2ee.init(); tool("state", "login" to doc.login)
        val bytes = java.util.Base64.getDecoder().decode("/9j/4AAQSkZJRgABAQAAAQABAAD/2Q==")
        tool("send", "from" to doc.login, "to" to anna.login, "type" to "photo", "kind" to "image", "mime" to "image/jpeg", "name" to "снимок.jpg", "file" to Crypto.b64(bytes))
        val m = a.messages(chat).single(); val o = a.e2ee.open(chat, m.text("enc"), doc.id, m.text("id"))
        assertContentEquals(bytes, a.e2ee.openFile(a.api.download("/app/chats/media/" + m.at("media").text("id")), o.p.at("media")!!))
        val (ct, info) = a.e2ee.sealFile(bytes, "image/jpeg"); val up = a.api.upload("/app/chats/$chat/media?enc=1&kind=image", ct).text("id")
        val enc = a.e2ee.encrypt(chat, obj("body" to "", "media" to info), doc.id)
        a.api.post("/app/chats/$chat/messages", obj("type" to "photo", "mediaId" to up, "enc" to enc))
        assertEquals(Crypto.b64(bytes), tool("read", "login" to doc.login, "peer" to anna.login).items().last().text("file"))
    }

    /** Код восстановления и история, созданные здесь и на сайте. */
    @Test fun recoveryCodeAndHistory() = runBlocking {
        val a = anna.phone(); a.e2ee.init(); tool("state", "login" to doc.login); web(doc, anna, "раз"); a.read(chat, doc); a.send(chat, doc, "два")
        val code = a.e2ee.makeBackup(); kotlinx.coroutines.delay(4000)
        assertEquals("restore", tool("state", "login" to anna.login, "slot" to "9").text("state"))
        assertTrue(tool("restore", "login" to anna.login, "slot" to "9", "code" to code).bool("ok"))
        assertEquals(2, tool("history", "login" to anna.login, "peer" to doc.login, "slot" to "9").int("n"))
        assertEquals(listOf("раз", "два"), webRead(anna, doc, "9"))
        val code2 = tool("backup", "login" to anna.login, "slot" to "9").text("code")
        val b = anna.phone(); assertEquals(E2ee.State.RESTORE, b.e2ee.init())
        assertEquals("bad_code", assertFailsWith<HkError> { b.e2ee.restoreWithCode(code) }.code)
        b.e2ee.restoreWithCode(code2.lowercase()); assertEquals(E2ee.State.READY, b.e2ee.state.value)
        assertTrue(b.e2ee.history(chat) >= 2); assertEquals(listOf("раз", "два"), b.read(chat, doc))
        // Теперь у пациента три устройства, новое сообщение читают все.
        web(doc, anna, "три"); assertEquals("три", a.read(chat, doc).last()); assertEquals("три", b.read(chat, doc).last()); assertEquals("три", webRead(anna, doc, "9").last())
        b.send(chat, doc, "четыре"); assertEquals("четыре", a.read(chat, doc).last()); assertEquals("четыре", webRead(doc, anna).last())
    }

    /** Подключение телефона с сайта и сайта с телефона. */
    @Test fun linkBothDirections() = runBlocking {
        tool("state", "login" to anna.login); tool("state", "login" to doc.login); web(doc, anna, "до телефона"); webRead(anna, doc)
        val a = anna.phone(); assertEquals(E2ee.State.RESTORE, a.e2ee.init())
        val end = CompletableDeferred<HkError?>(); a.e2ee.requestLink { end.complete(it) }
        val code = assertNotNull(a.e2ee.moving.value).code
        assertEquals(code, tool("approve", "login" to anna.login).text("code"))
        assertNull(withTimeout(20_000) { end.await() }); assertEquals(E2ee.State.READY, a.e2ee.state.value)
        assertEquals(listOf("до телефона"), a.read(chat, doc))
        val shown = tool("link", "login" to anna.login, "slot" to "2").text("code"); val l = a.e2ee.pendingLinks().single()
        assertEquals(shown, l.code); a.e2ee.approveLink(l)
        assertTrue(tool("linkDone", "login" to anna.login, "slot" to "2").bool("ok")); assertEquals(listOf("до телефона"), webRead(anna, doc, "2"))
    }

    /** Новый ключ собеседника останавливает отправку до подтверждения. */
    @Test fun peerKeyChangeStopsSending() = runBlocking {
        val a = anna.phone(); a.e2ee.init(); tool("state", "login" to doc.login); web(doc, anna, "раз"); a.read(chat, doc); a.send(chat, doc, "два")
        tool("reset", "login" to doc.login)
        assertEquals("peer_key_changed", assertFailsWith<HkError> { a.send(chat, doc, "нельзя") }.code)
        web(doc, anna, "с новым ключом"); assertEquals("!peer_key_pending", a.read(chat, doc).last())
        val seen = a.e2ee.peerKey(doc.id, true); assertTrue(seen.changed)
        assertFailsWith<HkError> { a.e2ee.trustPeer(doc.id, seen.key!!.copy(sigPub = seen.key.encPub)) }
        a.e2ee.trustPeer(doc.id, seen.key!!)
        assertEquals("с новым ключом", a.read(chat, doc).last()); a.send(chat, doc, "теперь можно"); assertEquals("теперь можно", webRead(doc, anna).last())
    }

    /** Отключение устройства сменяет ключ, остальные получают новый сами. */
    @Test fun revokeRotatesKey() = runBlocking {
        val a = anna.phone(); a.e2ee.init(); tool("state", "login" to doc.login); web(doc, anna, "раз"); a.read(chat, doc); val code = a.e2ee.makeBackup()
        val b = anna.phone(); b.e2ee.init(); b.e2ee.restoreWithCode(code)
        tool("restore", "login" to anna.login, "slot" to "5", "code" to code)
        assertEquals("stepup_required", assertFailsWith<HkError> { a.e2ee.revokeDevice(b.e2ee.deviceId!!) }.code)
        a.api.post("/app/me/confirm", obj("password" to "Secret12")); a.e2ee.revokeDevice(b.e2ee.deviceId!!); assertTrue(a.e2ee.lostBackup)
        assertEquals("ready", tool("state", "login" to anna.login, "slot" to "5", "force" to true).text("state"))
        web(doc, anna, "после смены"); assertEquals("после смены", a.read(chat, doc).last()); assertEquals("после смены", webRead(anna, doc, "5").last())
        a.send(chat, doc, "два"); assertEquals("два", webRead(doc, anna).last())
        // Обратно: ключ сменил сайт, телефон забирает новый.
        val c = anna.phone(); c.e2ee.init(); c.e2ee.restoreWithCode(a.e2ee.makeBackup())
        tool("revoke", "login" to anna.login, "slot" to "5", "device" to c.e2ee.deviceId)
        web(doc, anna, "ещё смена"); assertEquals(E2ee.State.READY, a.e2ee.init(true)); assertEquals("ещё смена", a.read(chat, doc).last())
    }

    /** Непрочитанное забирается заранее, документы читает только владелец. */
    @Test fun gatherAndDocuments() = runBlocking {
        val a = anna.phone(); a.e2ee.init(); tool("state", "login" to doc.login); repeat(3) { web(doc, anna, "н$it") }
        assertEquals(0, a.e2ee.gather()); val id = a.messages(chat).last().text("id"); assertEquals("н2", a.e2ee.cached(id)?.p?.text("body"))
        val bytes = "%PDF-1.4 анализ".encodeToByteArray(); val (ct, env) = a.e2ee.sealDoc(bytes, "Анализ.pdf", "application/pdf")
        a.api.upload("/app/me/documents?kind=file", ct, mapOf("X-HK-Doc-Enc" to env))
        val d = a.api.get("/app/me/documents").list("items").single()
        assertEquals("Анализ.pdf", a.e2ee.docMeta(d.text("enc")).name)
        assertContentEquals(bytes, a.e2ee.openDoc(d.text("enc"), a.api.download(d.text("url").removePrefix("/api"))))
        val web = tool("restore", "login" to anna.login, "slot" to "3", "code" to a.e2ee.makeBackup()); assertTrue(web.bool("ok"))
        val seen = tool("doc", "login" to anna.login, "slot" to "3").items().single(); assertEquals("Анализ.pdf", seen.text("name")); assertEquals(Crypto.b64(bytes), seen.text("data"))
    }

    /** Результаты анализов: файл лаборатории открывается, подмена, отзыв и смена ключа видны. */
    @Test fun labResults() = runBlocking {
        val lab = Person("clinic"); val a = anna.phone(); a.e2ee.init(); tool("state", "login" to lab.login)
        suspend fun all(p: Phone = a) = p.api.get("/app/me/results")
        suspend fun states(d: JsonElement, p: Phone = a) = p.e2ee.resultStates(d.list("items"), d.at("labs"))
        suspend fun read(id: String, p: Phone = a, change: (ByteArray) -> ByteArray = { it }): String { val d = all(p); val r = d.list("items").first { it.str("id") == id }; val (m, b) = p.e2ee.openResult(r, d.at("labs"), change(p.api.download("/app/me/results/$id/file"))); return m.name + "|" + m.mime + "|" + b.decodeToString() }
        fun code(f: suspend () -> Unit) = assertFailsWith<HkError> { runBlocking { f() } }.code
        val one = tool("result", "to" to anna.login, "lab" to lab.login, "text" to "Глюкоза 5,1", "tests" to listOf(listOf("1", "Глюкоза \"крови\"/натощак"), listOf("2", "ТТГ | гормон"))).text("id")
        assertEquals("Анализ.pdf|application/pdf|Глюкоза 5,1", read(one)); assertEquals("Анализ.pdf", a.e2ee.resultMeta(all().list("items").single()).name)
        // Код тот же, что на сайте. Страница вместо файла открыться не может.
        val html = tool("result", "to" to anna.login, "lab" to lab.login, "mime" to "text/html", "name" to "x.html").text("id"); assertTrue("|application/octet-stream|" in read(html))
        // Подменили файл, строку или лабораторию.
        assertEquals("res_forged", code { read(one) { it.copyOf().also { b -> b[0] = (b[0] + 1).toByte() } } })
        val d = all(); val r = d.list("items").first { it.str("id") == one } as JsonObject
        for (x in listOf("tests" to listOf(listOf("1", "Другой")), "at" to "2020-01-01T00:00:00.000Z", "hash" to "AA", "appt" to anna.id)) assertEquals("res_forged", a.e2ee.resultStates(listOf(JsonObject(r + (x.first to toJson(x.second)))), d.at("labs"))[one]?.code, x.first)
        // Исправленный файл заменяет прежний, отзыв действует только с верной подписью.
        val fixed = tool("result", "to" to anna.login, "lab" to lab.login, "prev" to one, "text" to "Глюкоза 6,2").text("id")
        states(all()).let { assertEquals(E2ee.ResultState.Kind.NEXT, it[one]?.kind); assertEquals(E2ee.ResultState.Kind.OK, it[fixed]?.kind) }
        tool("stopResult", "lab" to lab.login, "id" to fixed); assertEquals(E2ee.ResultState.Kind.STOP, states(all())[fixed]?.kind)
        tool("stopResult", "lab" to lab.login, "id" to html, "bad" to true); assertEquals("res_forged", states(all())[html]?.code)
        // Лаборатория начала список заново: этот телефон прежний ключ помнит, новый телефон говорит, что подпись уже не проверить.
        val b = anna.phone(); b.e2ee.init(); b.e2ee.restoreWithCode(a.e2ee.makeBackup())
        val next = tool("result", "to" to anna.login, "lab" to lab.login, "by" to "fresh", "text" to "новый").text("id")
        assertTrue(read(next).endsWith("|новый")); assertTrue(read(one).endsWith("|Глюкоза 5,1")); assertTrue(read(next, b).endsWith("|новый")); assertEquals("res_key_gone", code { read(one, b) })
        assertEquals(tool("resultCode", "login" to anna.login, "slot" to "7", "backup" to a.e2ee.makeBackup()).text("code"), a.e2ee.resultCode())
        // Ключ HKS лаборатории сменился без подписи прежним: файл ждёт, пока человек сверит код.
        tool("reset", "login" to lab.login); tool("result", "to" to anna.login, "lab" to lab.login)
        assertEquals("res_key_changed", states(all())[one]?.code)
        a.e2ee.trustPeer(lab.id, a.e2ee.peerKey(lab.id, true).key!!); assertTrue(read(one).endsWith("|Глюкоза 5,1"))
    }
}
