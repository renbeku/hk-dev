package site.healk.core

/**
 * Хранилище на устройстве: таблица, ключ, значение. На телефоне значения зашифрованы ключом из Android Keystore,
 * в тестах это просто память. Запись нескольких значений через [write] проходит целиком или не проходит совсем.
 */
interface Store {
    fun get(table: String, key: String): String?
    fun rows(table: String, prefix: String): List<Pair<String, String>>
    fun write(ops: List<Op>)

    /** value == null: удалить. */
    data class Op(val table: String, val key: String, val value: String?)

    fun put(table: String, key: String, value: String) = write(listOf(Op(table, key, value)))
    fun del(table: String, key: String) = write(listOf(Op(table, key, null)))
}

class MemoryStore : Store {
    private val map = java.util.concurrent.ConcurrentSkipListMap<String, String>()
    private fun k(t: String, k: String) = "$t\u0000$k"
    override fun get(table: String, key: String) = map[k(table, key)]
    override fun rows(table: String, prefix: String) =
        map.tailMap(k(table, prefix)).entries.takeWhile { it.key.startsWith(k(table, prefix)) }.map { it.key.substringAfter('\u0000') to it.value }
    @Synchronized override fun write(ops: List<Store.Op>) = ops.forEach { if (it.value == null) map.remove(k(it.table, it.key)) else map[k(it.table, it.key)] = it.value }
}
