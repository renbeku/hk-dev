package site.healk.core

import java.io.IOException
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response

/** Ошибка сервера ([code] из ответа) или связи ([net]). */
class HkError(val code: String, val status: Int = 0, val data: JsonElement = EMPTY, val net: Boolean = false, cause: Throwable? = null) :
    Exception(code, cause)

/** Cookie сеанса лежит в [Store] и отправляется только серверу HealKap. */
class SessionCookies(private val store: Store) : CookieJar {
    override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) = cookies.forEach {
        if (it.expiresAt <= System.currentTimeMillis()) store.del("cookies", it.name) else store.put("cookies", it.name, it.toString())
    }

    override fun loadForRequest(url: HttpUrl): List<Cookie> = store.rows("cookies", "").mapNotNull { Cookie.parse(url.resolve("/api/")!!, it.second) }
        .filter { it.expiresAt > System.currentTimeMillis() && it.matches(url) }

    fun clear() = store.write(store.rows("cookies", "").map { Store.Op("cookies", it.first, null) })
}

class Api(base: String, client: OkHttpClient, val cookies: SessionCookies) {
    val origin: HttpUrl = base.toHttpUrl()
    val http: OkHttpClient = client.newBuilder().cookieJar(cookies).followRedirects(false).build()

    /** Сеанс закончился: сервер ответил 401. */
    var onSignedOut: () -> Unit = {}

    fun url(path: String): String = origin.resolve("/api$path").toString()

    suspend fun get(path: String): JsonElement = call("GET", path, null)
    suspend fun post(path: String, body: JsonObject = EMPTY): JsonElement = call("POST", path, body)
    suspend fun put(path: String, body: JsonObject): JsonElement = call("PUT", path, body)
    suspend fun del(path: String): JsonElement = call("DELETE", path, null)

    private suspend fun call(method: String, path: String, body: JsonObject?): JsonElement =
        parse(send(method, path, body?.toString()?.toRequestBody(JSON)))

    /** Отправить файл как есть. */
    suspend fun upload(path: String, bytes: ByteArray, headers: Map<String, String> = emptyMap()): JsonElement =
        parse(send("POST", path, bytes.toRequestBody(BIN), headers))

    suspend fun download(path: String): ByteArray = send("GET", path, null)

    private fun parse(bytes: ByteArray): JsonElement =
        if (bytes.isEmpty()) JsonNull else runCatching { J.parseToJsonElement(bytes.decodeToString()) }.getOrElse { throw HkError("bad_answer", cause = it) }

    private suspend fun send(method: String, path: String, body: RequestBody?, headers: Map<String, String> = emptyMap()): ByteArray {
        val req = Request.Builder().url(url(path)).header("x-hk-csrf", "1").apply { headers.forEach { (k, v) -> header(k, v) } }
            .method(method, body ?: if (method == "POST" || method == "PUT") ByteArray(0).toRequestBody(null) else null).build()
        val (status, bytes) = http.newCall(req).await()
        if (status in 200..299) return bytes
        val data = runCatching { J.parseToJsonElement(bytes.decodeToString()) }.getOrDefault(EMPTY)
        val code = data.str("error") ?: "http_$status"
        if (status == 401 && code in listOf("unauthorized", "no_session", "auth_required")) onSignedOut()
        throw HkError(code, status, data)
    }

    private companion object {
        val JSON = "application/json".toMediaType()
        val BIN = "application/octet-stream".toMediaType()
    }
}

private suspend fun Call.await(): Pair<Int, ByteArray> = suspendCancellableCoroutine { c ->
    c.invokeOnCancellation { cancel() }
    enqueue(object : Callback {
        override fun onFailure(call: Call, e: IOException) { if (!c.isCancelled) c.resumeWithException(HkError("network", net = true, cause = e)) }
        override fun onResponse(call: Call, response: Response) {
            val r = runCatching { response.use { it.code to it.body.bytes() } }
            if (!c.isCancelled) r.fold({ c.resume(it) }, { c.resumeWithException(HkError("network", net = true, cause = it)) })
        }
    })
}
