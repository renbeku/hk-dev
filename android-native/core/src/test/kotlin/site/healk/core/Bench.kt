package site.healk.core

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import okhttp3.Cookie
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.util.concurrent.TimeUnit

val BASE: String = System.getenv("HK_TEST_URL") ?: "http://127.0.0.1:8787"
val CLIENT: OkHttpClient = OkHttpClient.Builder().readTimeout(60, TimeUnit.SECONDS).build()

/** Служебные адреса test-server: письма и «телефон собеседника» с настоящим `e2ee.js`. */
fun tool(name: String, vararg a: Pair<String, Any?>): JsonElement =
    CLIENT.newCall(Request.Builder().url("$BASE/test/$name").post(obj(*a).toString().toRequestBody("application/json".toMediaType())).build()).execute().use {
        val text = it.body.string(); check(it.isSuccessful) { "$name: $text" }; J.parseToJsonElement(text)
    }

class Person(role: String) {
    private val made = tool("person", "role" to role)
    val login = made.text("login"); val id = made.text("id")

    /** Новый телефон этого человека. */
    fun phone(store: Store = MemoryStore()): Phone {
        val cookies = SessionCookies(store); val url = "$BASE/api/".toHttpUrl()
        cookies.saveFromResponse(url, listOf(Cookie.Builder().name("hk_app").value(tool("session", "login" to login).text("token")).domain(url.host).path("/api").expiresAt(System.currentTimeMillis() + 86_400_000).build()))
        return Phone(Api(BASE, CLIENT, cookies), store)
    }
}

class Phone(val api: Api, val store: Store) {
    val e2ee = E2ee(api, store, CoroutineScope(SupervisorJob() + Dispatchers.Default))

    suspend fun send(chat: String, peer: Person, body: String): String {
        val p = obj("body" to body); val enc = checkNotNull(e2ee.encrypt(chat, p, peer.id, true))
        val id = api.post("/app/chats/$chat/messages", obj("type" to "text", "enc" to enc)).text("id")
        e2ee.keepMine(id, chat, p); return id
    }

    suspend fun messages(chat: String) = api.get("/app/chats/$chat/messages").list("messages")

    suspend fun read(chat: String, peer: Person): List<String> = messages(chat).mapNotNull { m ->
        try { e2ee.open(chat, m.str("enc") ?: return@mapNotNull null, peer.id, m.text("id")).p.text("body") } catch (e: HkError) { "!" + e.code }
    }
}

fun JsonElement.body(): String = (at("p") as? JsonObject).text("body").ifEmpty { "!" + text("error") }
