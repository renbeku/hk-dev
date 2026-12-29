package site.healk.app

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.setValue
import kotlinx.serialization.json.JsonElement
import site.healk.core.str

sealed interface Route {
    data class Person(val id: String) : Route
    data class Post(val id: String) : Route
    data class Room(val id: String) : Route
    data class PeerInfo(val id: String) : Route
    data class Product(val id: String) : Route
    data class Legal(val kind: String) : Route
    data class Review(val type: String, val id: String, val name: String) : Route
    data class Photo(val url: String?, val bytes: ByteArray? = null) : Route
    data class Results(val appt: String? = null) : Route
    data class PostForm(val post: JsonElement? = null) : Route
    data object Hk : Route
    data object MyPage : Route
    data object Schedule : Route
    data object Diplomas : Route
    data object MyPosts : Route
    data object Sales : Route
    data object Subscription : Route
    data object Notes : Route
    data object Appts : Route
    data object Docs : Route
    data object Favs : Route
    data object Orders : Route
    data object HealPay : Route
    data object Cart : Route
    data object Edit : Route
    data object DoctorForm : Route
    data object Security : Route
    data object Encryption : Route
    data object Privacy : Route
    data object Devices : Route
    data object PushPrefs : Route
    data object Language : Route
}

/** Страницы без нижней панели: переписка, просмотр фото, экраны со своей кнопкой или строкой ввода внизу. */
fun Route.withBar() = when (this) { is Route.Room, is Route.PeerInfo, is Route.Photo, is Route.Product, is Route.Review, is Route.Post, is Route.PostForm, is Route.Legal, Route.Hk, Route.Cart -> false; else -> true }

/** Пять вкладок снизу и стопка страниц поверх них. У каждой страницы есть выход назад: кнопка сверху, жест или кнопка телефона. */
object Nav {
    var tab by mutableIntStateOf(0)
    val stack = mutableStateListOf<Route>()
    fun go(r: Route) { if (stack.lastOrNull() != r) stack.add(r) }
    fun back() { stack.removeLastOrNull() }
    fun tab(i: Int) { stack.clear(); tab = i }
    fun reset() { stack.clear(); tab = 0 }

    private fun page(r: Route) { tab(4); if (Hk.pro) go(r) }

    /** Куда ведёт уведомление (поле open). */
    fun open(to: String) {
        val id = to.substringAfter(':', "")
        when (to.substringBefore(':')) {
            "chat" -> { tab(3); if (id.isNotEmpty()) go(Route.Room(id)) }
            "appointments", "appointment" -> { tab(4); go(Route.Appts) }
            "orders", "order" -> { tab(4); go(Route.Orders) }
            "coins" -> { tab(4); go(Route.HealPay) }
            "post" -> { tab(0); go(Route.Post(id.substringBefore(':'))) }
            "feed" -> tab(0)
            "hk" -> { tab(3); go(Route.Hk) }
            "schedule" -> page(Route.Schedule)
            "myproducts" -> page(Route.Sales)   // «Мои товары» у врача больше нет, остались прежние заказы
            "myposts" -> page(Route.MyPosts)
            "sales" -> page(Route.Sales)
            "mypage" -> page(Route.MyPage)
            "diplomas" -> page(Route.Diplomas)
            "subscription" -> page(Route.Subscription)
            "personal" -> { tab(4); go(Route.Edit) }
            "profile" -> { tab(4); if (Hk.pro) Hk.me.str("id")?.let { go(Route.Person(it)) } }
            "settings" -> tab(4)
            "market", "product" -> { tab(2); if (id.isNotEmpty()) go(Route.Product(id)) }
        }
    }
}
