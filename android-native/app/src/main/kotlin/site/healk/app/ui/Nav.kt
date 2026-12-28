package site.healk.app

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.setValue

sealed interface Route {
    data class Person(val id: String) : Route
    data class Post(val id: String) : Route
    data class Room(val id: String) : Route
    data class PeerInfo(val id: String) : Route
    data class Product(val id: String) : Route
    data class Legal(val kind: String) : Route
    data class Review(val type: String, val id: String, val name: String) : Route
    data class Photo(val url: String?, val bytes: ByteArray? = null) : Route
    data object Hk : Route
    data object Notes : Route
    data object Appts : Route
    data object Docs : Route
    data object Favs : Route
    data object Orders : Route
    data object Cart : Route
    data object Edit : Route
    data object Security : Route
    data object Encryption : Route
    data object Privacy : Route
    data object Devices : Route
    data object PushPrefs : Route
    data object Language : Route
}

/** Пять вкладок снизу и стопка страниц поверх них. У каждой страницы есть выход назад: кнопка сверху, жест или кнопка телефона. */
object Nav {
    var tab by mutableIntStateOf(0)
    val stack = mutableStateListOf<Route>()
    fun go(r: Route) { if (stack.lastOrNull() != r) stack.add(r) }
    fun back() { stack.removeLastOrNull() }
    fun tab(i: Int) { stack.clear(); tab = i }
    fun reset() { stack.clear(); tab = 0 }

    /** Куда ведёт уведомление (поле open). */
    fun open(to: String) {
        val id = to.substringAfter(':', "")
        when (to.substringBefore(':')) {
            "chat" -> { tab(3); if (id.isNotEmpty()) go(Route.Room(id)) }
            "appointments", "appointment" -> { tab(4); go(Route.Appts) }
            "orders", "order" -> { tab(4); go(Route.Orders) }
            "post" -> { tab(0); go(Route.Post(id)) }
            "feed" -> tab(0)
            "hk" -> { tab(3); go(Route.Hk) }
            "settings", "profile" -> tab(4)
            "market", "product" -> { tab(2); if (id.isNotEmpty()) go(Route.Product(id)) }
        }
    }
}
