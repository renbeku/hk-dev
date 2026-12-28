package site.healk.core

import kotlinx.coroutines.runBlocking
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull
import kotlin.test.assertTrue

class ChatsTest {
    private val anna = Person("patient"); private val doc = Person("doctor"); private val phone = anna.phone()
    private val chats = Chats(phone.api, phone.store, phone.e2ee)
    private val texts get() = chats.room.value!!.msgs.map { it.text }

    /** Сообщение ждёт на телефоне, пока у врача нет ключа, переживает перезапуск и уходит само. */
    @Test fun waitsForPeerKey() = runBlocking {
        val id = chats.start(doc.id); chats.open(id); chats.send("text", "Здравствуйте", Reply("Врач", "…")); chats.send("photo", bytes = byteArrayOf(1, 2, 3), mime = "image/jpeg", name = "a.jpg")
        assertEquals(listOf(Msg.Status.WAITING, Msg.Status.WAITING), chats.room.value!!.msgs.map { it.status })
        assertEquals(0, phone.messages(id).size)
        tool("state", "login" to doc.login)
        val again = Chats(phone.api, phone.store, E2ee(phone.api, phone.store, this)); again.refresh(); again.open(id)
        assertEquals(listOf("Здравствуйте", ""), again.room.value!!.msgs.map { it.text }); assertTrue(again.room.value!!.msgs.all { it.status == Msg.Status.SENT })
        val seen = tool("read", "login" to doc.login, "peer" to anna.login).items(); assertEquals("Здравствуйте", seen[0].body()); assertEquals("AQID", seen[1].text("file"))
        assertEquals("Врач", seen[0].at("p").at("reply").text("who"))
        assertTrue(phone.store.rows("outbox", "").isEmpty() && phone.store.rows("outfile", "").isEmpty())
    }

    /** Быстро написанные подряд сообщения ждут и уходят в том же порядке. */
    @Test fun waitingKeepsOrder() = runBlocking {
        val id = chats.start(doc.id); chats.open(id); val words = List(30) { "Строка $it" }; words.forEach { chats.send("text", it) }
        val again = Chats(phone.api, phone.store, E2ee(phone.api, phone.store, this)); again.open(id); assertEquals(words, again.room.value!!.msgs.map { it.text })
    }

    @Test fun talk() = runBlocking {
        tool("state", "login" to doc.login); val id = chats.start(doc.id); chats.open(id); chats.send("text", "Вопрос")
        tool("send", "from" to doc.login, "to" to anna.login, "body" to "Ответ"); chats.poll()
        assertEquals(listOf("Вопрос", "Ответ"), texts)
        chats.heart(chats.room.value!!.msgs[1]); chats.poll(true); assertTrue(chats.room.value!!.msgs[1].heart)
        val sound = ByteArray(5000) { it.toByte() }; chats.send("voice", bytes = sound, mime = "audio/mp4", name = "voice.m4a", seconds = 3)
        chats.send("geo", place = obj("lat" to 40.1, "lng" to 44.5, "label" to "Ереван")); chats.poll(true)
        val m = chats.room.value!!.msgs; assertEquals(listOf("text", "text", "voice", "geo"), m.map { it.type }); assertEquals(3, m[2].seconds); assertEquals("Ереван", m[3].place.text("label"))
        // Приложение перезапустили: файл скачивается и расшифровывается.
        val again = Chats(phone.api, phone.store, E2ee(phone.api, phone.store, this)); again.open(id); assertContentEquals(sound, again.file(again.room.value!!.msgs[2]))
        val other = Person("doctor"); val to = again.start(other.id); tool("send", "from" to other.login, "to" to anna.login, "body" to "Слушаю"); again.refresh()
        assertEquals(1, again.forward(again.room.value!!.msgs[2], again.list.value!!.filter { it.id == to }))
        assertEquals(Crypto.b64(sound), tool("read", "login" to other.login, "peer" to anna.login).items().last().text("file"))
        assertNull(again.room.value!!.msgs[0].locked)
    }

    @Test fun patientRequestAndBlock() = runBlocking {
        val lilit = Person("patient"); val other = lilit.phone(); val theirs = Chats(other.api, other.store, other.e2ee); other.e2ee.init()
        val id = chats.start(lilit.id); chats.open(id); assertTrue(chats.room.value!!.pending)
        chats.send("text", "Привет"); chats.poll(true); assertTrue(chats.room.value!!.oneSent)
        assertEquals("request_pending", assertFailsWith<HkError> { chats.send("text", "Ещё") }.code); assertEquals(listOf("Привет"), texts)
        theirs.refresh(); assertTrue(theirs.list.value!!.single().request); theirs.open(id); theirs.accept(id); theirs.send("text", "Здравствуй"); chats.poll(true); assertEquals(listOf("Привет", "Здравствуй"), texts)
        theirs.block(anna.id, true); assertTrue(theirs.room.value!!.blocked); assertEquals("blocked", assertFailsWith<HkError> { chats.send("text", "?") }.code)
        theirs.block(anna.id, false); chats.send("text", "Снова"); assertEquals("Снова", texts.last())
    }
}
