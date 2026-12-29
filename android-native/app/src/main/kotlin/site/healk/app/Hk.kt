package site.healk.app

import android.annotation.SuppressLint
import android.app.Application
import android.content.Context
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import coil3.ImageLoader
import coil3.PlatformContext
import coil3.SingletonImageLoader
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import okhttp3.OkHttpClient
import site.healk.core.Api
import site.healk.core.Chats
import site.healk.core.E2ee
import site.healk.core.EMPTY
import site.healk.core.HkError
import site.healk.core.J
import site.healk.core.SessionCookies
import site.healk.core.Store
import site.healk.core.obj
import site.healk.core.str
import site.healk.core.text

open class HkApp : Application(), SingletonImageLoader.Factory {
    override fun onCreate() { super.onCreate(); start() }
    protected open fun start() = Hk.start(this, Vault(this))
    override fun newImageLoader(context: PlatformContext): ImageLoader =
        ImageLoader.Builder(context).components { add(OkHttpNetworkFetcherFactory(callFactory = { Hk.api.http })) }.build()
}

/** Всё, что живёт столько же, сколько само приложение. */
@SuppressLint("StaticFieldLeak")   // здесь только applicationContext
object Hk {
    enum class Stage { AUTH, NEW_PASS, LOCKED, OPEN }

    lateinit var ctx: Context; private set
    lateinit var store: Store; private set
    lateinit var api: Api; private set
    lateinit var e2ee: E2ee; private set
    lateinit var chats: Chats; private set
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    var stage by mutableStateOf(Stage.AUTH)
    private var who by mutableStateOf<JsonElement>(EMPTY)
    var me: JsonElement get() = who; private set(v) { val was = who; who = v; Access.changed(was, v) }
    /** Врач: свой кабинет вместо записей и избранного пациента. */
    val pro: Boolean get() = me.str("role") == "doctor" || me.str("role") == "clinic"
    var toast by mutableStateOf<Pair<String, Long>?>(null)
    var unreadNotes by mutableStateOf(0)
    var haptics by mutableStateOf(true)

    fun start(app: Context, vault: Store, server: String = BuildConfig.SERVER) {
        ctx = app.applicationContext; store = vault
        val http = OkHttpClient.Builder().connectTimeout(15, TimeUnit.SECONDS).readTimeout(40, TimeUnit.SECONDS).writeTimeout(120, TimeUnit.SECONDS)
            .addNetworkInterceptor { it.proceed(it.request().newBuilder().header("User-Agent", "HealKap-Android/${BuildConfig.VERSION_NAME} (Android ${Build.VERSION.RELEASE}; ${Build.MODEL})").build()) }.build()
        api = Api(server, http, SessionCookies(store)); e2ee = E2ee(api, store, scope); chats = Chats(api, store, e2ee)
        api.onSignedOut = { scope.launch { if (stage != Stage.AUTH) { forget(); say(tr("Войдите в аккаунт заново")) } } }
        I18n.start(pref("lang")); Favs.start(); haptics = pref("haptics") != "off"; paceRows(pref("row_speed")?.toIntOrNull())
        me = pref("me")?.let { J.parseToJsonElement(it) } ?: EMPTY
        stage = when { me.str("id") == null -> Stage.AUTH; Lock.isSet -> Stage.LOCKED; else -> Stage.NEW_PASS }
        if (stage != Stage.AUTH) signedIn()
    }

    fun pref(k: String): String? = store.get("app", k)
    fun pref(k: String, v: String?) = store.write(listOf(Store.Op("app", k, v)))

    fun enter(who: JsonElement) {
        me = who; pref("me", who.toString()); Cache.clear()
        stage = if (Lock.isSet) Stage.OPEN else Stage.NEW_PASS
        signedIn()
        go { api.post("/app/me/lang", obj("lang" to I18n.lang)) }
    }

    /** Свежие данные аккаунта: по ним видно, открыт ли он. */
    suspend fun refresh() { val id = me.str("id"); val r = api.get("/app/me"); if (me.str("id") == id) { me = r; pref("me", r.toString()); Cache.put("me", r) } }

    private fun signedIn() {
        Pushes.enable()
        go { refresh() }
        go { e2ee.init(); e2ee.resumeLink { }; chats.refresh(); chats.flush(); e2ee.gather() }
    }

    /** Выход: сеанс закрывается на сервере, данные экрана и код пароль стираются. Ключи переписки остаются, зашифрованные этим телефоном, как и на сайте. */
    suspend fun signOut() {
        val push = pref("push")
        api.post("/app/auth/logout", obj("push" to push)); forget()
    }

    private fun forget() {
        Calls.hangup(); Pushes.disable(); api.cookies.clear(); chats.reset(); e2ee.reset(); Cache.clear(); Cart.clear(); Lock.clear(); Nav.reset()
        listOf("me", "push", "pushkey").forEach { pref(it, null) }
        me = EMPTY; unreadNotes = 0; stage = Stage.AUTH
    }

    fun say(text: String) { toast = text to System.nanoTime() }

    /** Действие без показа ошибки: фоновое обновление. */
    fun go(f: suspend () -> Unit) = scope.launch { try { f() } catch (e: CancellationException) { throw e } catch (_: Exception) {} }

    /** Действие человека: ошибка показывается словами. [words]: что значат ответы сервера именно на этом экране. */
    fun act(done: () -> Unit = {}, words: Map<String, String> = emptyMap(), f: suspend () -> Unit) = scope.launch {
        try { f() } catch (e: CancellationException) { throw e } catch (e: Exception) { if (!Access.refused(e)) say(errText(e, words)) } finally { done() }
    }

    fun tick(strong: Boolean = false) {
        if (!haptics) return
        val v = ctx.getSystemService(Vibrator::class.java) ?: return
        runCatching { v.vibrate(if (Build.VERSION.SDK_INT >= 29) VibrationEffect.createPredefined(if (strong) VibrationEffect.EFFECT_CLICK else VibrationEffect.EFFECT_TICK) else VibrationEffect.createOneShot(if (strong) 18 else 8, 60)) }
    }

    fun url(path: String?): String? = path?.takeIf { it.isNotEmpty() }?.let { if (it.startsWith("/")) api.origin.resolve(it).toString() else null }
}

/** Последние ответы сервера: экран открывается сразу с прежними данными и тут же обновляется. */
object Cache {
    private val map = java.util.concurrent.ConcurrentHashMap<String, Any>()
    @Suppress("UNCHECKED_CAST") fun <T> get(k: String): T? = map[k] as T?
    fun put(k: String, v: Any) { map[k] = v }
    fun drop(k: String) { map.remove(k) }
    fun clear() = map.clear()
}

fun errText(e: Throwable, words: Map<String, String> = emptyMap()): String {
    words[(e as? HkError)?.code]?.let { return tr(it) }
    val c = (e as? HkError) ?: return tr("Не получилось. Попробуйте ещё раз")
    if (c.net) return tr("Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.")
    return when (c.code) {
        "bad_credentials" -> tr("Неверный логин или пароль")
        "captcha_failed" -> tr("Неверные символы с картинки. Введите символы с новой картинки")
        "captcha_required" -> tr("Введите символы с картинки")
        "bad_email", "bad_login" -> tr("Проверьте почту или логин")
        "code_limit" -> tr("Слишком много писем с кодами. Попробуйте через час.")
        "code_wait" -> tr("Код уже отправлен. Новый можно запросить через минуту.")
        "mail_off" -> tr("Письма сейчас не отправляются. Войдите по паролю.")
        "bad_code" -> c.data.str("left")?.let { tr("Неверный код. Осталось попыток: {1}", it) } ?: tr("Неверный код")
        "ticket_expired" -> tr("Код больше не действует. Запросите новый.")
        "pending_review" -> tr("Заявка ещё на проверке у HealKap. Войти можно будет после одобрения.")
        "account_blocked" -> tr("Аккаунт заблокирован. Обратитесь в поддержку.")
        "login_taken" -> tr("Этот логин уже занят")
        "email_taken" -> tr("Эта почта уже зарегистрирована")
        "bad_age" -> tr("Регистрация доступна с 16 лет")
        "bad_birth" -> tr("Проверьте дату рождения")
        "login_reserved" -> tr("Этот логин нельзя занять")
        "signup_expired" -> tr("Время вышло. Подтвердите почту ещё раз, анкета сохранится.")
        "registration_disabled" -> tr("Регистрация временно закрыта")
        "registration_rejected" -> tr("Заявка на регистрацию отклонена")
        "login_locked" -> tr("Слишком много попыток. Попробуйте через 15 минут.")
        "nothing_to_change" -> tr("Вы ничего не изменили")
        "same_password" -> tr("Новый пароль должен отличаться")
        "no_password" -> tr("У аккаунта нет пароля")
        "deletion_already_requested" -> tr("Заявка на удаление уже принята")
        "last_key" -> tr("Это единственный способ войти, удалить его нельзя")
        "bad_password" -> tr("Неверный пароль")
        "e2ee_restore" -> tr("Сначала откройте ключ переписки на этом устройстве")
        "peer_key_changed" -> tr("Ключ собеседника сменился. Откройте чат и подтвердите новый ключ")
        "peer_no_key" -> tr("Собеседник ещё не включил шифрование")
        "e2ee_error", "no_key" -> tr("Не удалось зашифровать. Проверьте интернет")
        "blocked" -> tr("Переписка недоступна: один из вас заблокировал другого")
        "request_pending" -> tr("Пока собеседник не принял запрос, можно отправить одно текстовое сообщение")
        "calls_off" -> tr("Собеседник ограничил входящие звонки. Можно только писать")
        "busy" -> tr("Занято")
        "peer_unavailable", "recipient_not_found" -> tr("Этот собеседник сейчас недоступен для переписки")
        "user_not_found" -> tr("Никого не нашли")
        "bad_media", "http_413" -> tr("Такой файл отправить нельзя")
        "slot_unavailable" -> tr("Это время уже заняли. Выберите другое")
        "already_booked" -> tr("У вас уже есть запись к этому врачу. Сначала отмените её")
        "patient_busy" -> tr("На это время вы уже записаны к другому врачу")
        "booking_off", "not_connected", "patient_closed" -> tr("Запись онлайн сейчас недоступна")
        "already_started" -> tr("Приём уже начался, отменить его нельзя")
        "price_changed" -> tr("Цена изменилась. Проверьте корзину")
        "product_unavailable" -> tr("Часть товаров уже не продаётся, корзина обновлена")
        "demo_product" -> tr("Демо товар, купить нельзя")
        "demo_account" -> tr("Демо аккаунт. Запись, переписка и звонки отключены")
        "out_of_stock" -> tr("Товара нет в наличии")
        "no_delivery" -> tr("Этот товар нельзя доставить, выберите самовывоз")
        "place_closed" -> tr("Этот филиал закрыт, выберите другой")
        "no_pickup" -> tr("Этот товар только с доставкой, выберите доставку")
        "addr_required" -> tr("Укажите адрес доставки")
        "cannot_cancel" -> tr("Продавец уже принял заказ. Напишите ему в чат")
        "review_too_short" -> tr("Напишите хотя бы пару слов, от 10 символов")
        "already_reviewed" -> tr("Вы уже оставили отзыв об этом приёме. Он на проверке или опубликован")
        "too_many_documents" -> tr("Достигнут предел: удалите ненужные документы")
        "maintenance" -> tr("Идут технические работы")
        "link_lost" -> tr("Перенос прервался. Откройте HealKap на прежнем устройстве и запросите переписку ещё раз.")
        "declined" -> tr("Запрос отклонён на другом устройстве")
        "timeout" -> tr("Время ожидания истекло")
        "mic" -> tr("Нет доступа к микрофону")
        "camera" -> tr("Нет доступа к камере")
        else -> if (c.status == 429) tr("Слишком много попыток. Подождите минуту и попробуйте снова.") else if (c.status >= 500) tr("Сервис временно недоступен. Попробуйте позже.") else tr("Не получилось. Попробуйте ещё раз")
    }
}

/** Запустить и в любом случае выполнить [done]. */
fun CoroutineScope.launch0(done: () -> Unit, f: suspend () -> Unit) = launch { try { f() } catch (e: CancellationException) { throw e } catch (e: Exception) { if (!Access.refused(e)) Hk.say(errText(e)) } finally { done() } }
