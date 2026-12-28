package site.healk.core

/** Описание выпуска latest.json: номер версии, размер и сумма SHA-256 файла HK.apk. */
data class Release(val version: String, val size: Long, val sha256: String) {
    companion object {
        private val NUM = Regex("\\d{1,4}\\.\\d{1,2}\\.\\d{1,2}"); private val SUM = Regex("[0-9a-f]{64}")
        const val MAX = 300L shl 20

        fun parse(text: String): Release {
            val j = J.parseToJsonElement(text); val r = Release(j.text("version"), j.text("size").toLongOrNull() ?: 0, j.text("sha256"))
            require(NUM.matches(r.version) && SUM.matches(r.sha256) && r.size in 1..MAX) { "feed" }
            return r
        }

        /** Новее ли [a], чем [b]. Прежняя версия никогда не предлагается. */
        fun newer(a: String, b: String): Boolean {
            val x = a.split('.').map(String::toInt); val y = b.split('.').map(String::toInt)
            return x.zip(y).firstOrNull { it.first != it.second }?.let { it.first > it.second } ?: false
        }
    }
}
