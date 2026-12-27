package site.healk.app

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlinx.serialization.json.Json

/** Строки приложения: русский текст сам себе ключ, переводы собирает tools/assets.mjs. */
object I18n {
    val LANGS = listOf("ru" to "Русский", "en" to "English", "hy" to "Հայերեն")
    var lang by mutableStateOf("ru"); private set
    private var words: Map<String, String> = emptyMap()

    fun start(saved: String?) = set(saved ?: Locale.getDefault().language.let { l -> if (l in listOf("ru", "be", "kk", "uk", "uz", "az")) "ru" else if (l == "hy") "hy" else "en" })

    fun set(l: String) {
        words = if (l == "ru") emptyMap() else Hk.ctx.assets.open("i18n/$l.json").use { Json.decodeFromString(it.readBytes().decodeToString()) }
        lang = l
    }

    operator fun get(s: String): String { lang; return words[s] ?: s }
    val locale: Locale get() = Locale.forLanguageTag(lang)
}

fun tr(s: String, vararg a: Any?): String { var t = I18n[s]; a.forEachIndexed { i, v -> t = t.replace("{${i + 1}}", v.toString()) }; return t }

/** Слово при числе: по русским правилам три формы, в остальных языках хватает общей строки. */
fun plural(n: Int, one: String, few: String, many: String): String = tr(if (n % 100 in 11..14) many else when (n % 10) { 1 -> one; in 2..4 -> few; else -> many }, n)

private fun fmt(p: String) = DateTimeFormatter.ofPattern(p, I18n.locale).withZone(ZoneId.systemDefault())
fun clock(t: Instant): String = fmt("HH:mm").format(t)
fun dayName(d: LocalDate): String {
    val now = LocalDate.now()
    return when (d) { now -> tr("Сегодня"); now.minusDays(1) -> tr("Вчера"); now.plusDays(1) -> tr("Завтра"); else -> fmt(if (d.year == now.year) "d MMMM" else "d MMMM yyyy").format(d) }
}
fun Instant.day(): LocalDate = atZone(ZoneId.systemDefault()).toLocalDate()
fun shortDay(t: Instant): String { val d = t.day(); val now = LocalDate.now(); return if (d == now) clock(t) else if (d == now.minusDays(1)) tr("Вчера") else fmt(if (d.year == now.year) "d MMM" else "dd.MM.yy").format(t) }
fun weekday(d: LocalDate): String = fmt("EEE").format(d).replaceFirstChar { it.uppercase() }
fun ago(t: Instant): String { val m = (System.currentTimeMillis() - t.toEpochMilli()) / 60_000; return if (m < 1) tr("только что") else if (m < 60) tr("{1} мин назад", m) else shortDay(t) }
fun mmss(s: Int) = "%d:%02d".format(s / 60, s % 60)
fun fileSize(b: Long): String = if (b < 1024 * 1024) tr("{1} КБ", maxOf(1, b / 1024)) else tr("{1} МБ", String.format(I18n.locale, "%.1f", b / 1048576.0))
fun money(v: Double, cur: String): String {
    val s = (if (v % 1.0 == 0.0) "%,.0f" else "%,.2f").format(Locale.US, v).replace(',', ' ')
    return s + " " + (mapOf("USD" to "$", "EUR" to "€", "RUB" to "₽", "AMD" to "֏", "GEL" to "₾", "KZT" to "₸")[cur] ?: cur)
}
