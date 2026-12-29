package site.healk.core

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

val J = Json { ignoreUnknownKeys = true; explicitNulls = false; coerceInputValues = true }

val EMPTY = JsonObject(emptyMap())

/** Собрать объект для запроса. Поля со значением null не отправляются. */
fun obj(vararg fields: Pair<String, Any?>): JsonObject =
    JsonObject(fields.filter { it.second != null }.associate { it.first to toJson(it.second) })

fun toJson(v: Any?): JsonElement = when (v) {
    null -> JsonNull
    is JsonElement -> v
    is String -> JsonPrimitive(v)
    is Number -> JsonPrimitive(v)
    is Boolean -> JsonPrimitive(v)
    is Map<*, *> -> JsonObject(v.entries.associate { it.key.toString() to toJson(it.value) })
    is Iterable<*> -> JsonArray(v.map { toJson(it) })
    else -> error("json: ${v::class}")
}

fun JsonElement?.at(name: String): JsonElement? = (this as? JsonObject)?.get(name)?.takeIf { it !is JsonNull }
fun JsonElement?.str(name: String): String? = (at(name) as? JsonPrimitive)?.contentOrNull
fun JsonElement?.text(name: String): String = str(name).orEmpty()
fun JsonElement?.int(name: String): Int? = num(name)?.toInt()
fun JsonElement?.num(name: String): Double? = str(name)?.toDoubleOrNull()
fun JsonElement?.bool(name: String): Boolean = str(name) == "true"
fun JsonElement?.list(name: String): List<JsonElement> = (at(name) as? JsonArray).orEmpty()
fun JsonElement?.items(): List<JsonElement> = (this as? JsonArray).orEmpty()
fun JsonElement?.string(): String = (this as? JsonPrimitive)?.contentOrNull.orEmpty()
