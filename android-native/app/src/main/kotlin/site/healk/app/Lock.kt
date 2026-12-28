package site.healk.app

import java.security.MessageDigest
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec
import site.healk.core.Crypto

/** Код пароль: 6 цифр при запуске и после 5 минут без действий. Это блокировка экрана, а не замена входа. */
object Lock {
    const val IDLE = 5 * 60_000L
    @Volatile private var last = System.currentTimeMillis()

    val isSet get() = Hk.pref("pass") != null
    var bio: Boolean
        get() = Hk.pref("bio") == "on"
        set(v) = Hk.pref("bio", if (v) "on" else null)

    private fun hash(code: String, salt: ByteArray) =
        SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(PBEKeySpec(code.toCharArray(), salt, 120_000, 256)).encoded

    fun set(code: String) { val salt = Crypto.rnd(16); Hk.pref("pass", Crypto.b64(salt) + "|" + Crypto.b64(hash(code, salt))); fails(0) }

    fun check(code: String): Boolean {
        val (salt, want) = Hk.pref("pass")!!.split('|').map(Crypto::unb64)
        val ok = MessageDigest.isEqual(hash(code, salt), want)
        fails(if (ok) 0 else fails() + 1); return ok
    }

    /** Сколько ещё ждать после неверных попыток: каждые пять ошибок пауза дольше. Счёт переживает перезапуск. */
    fun wait(): Long = (Hk.pref("pass_until")?.toLong() ?: 0) - System.currentTimeMillis()
    private fun fails() = Hk.pref("pass_fails")?.toInt() ?: 0
    private fun fails(n: Int) {
        Hk.pref("pass_fails", n.toString())
        if (n > 0 && n % 5 == 0) Hk.pref("pass_until", (System.currentTimeMillis() + 30_000L * (1 shl minOf(n / 5 - 1, 6))).toString())
    }

    fun clear() = listOf("pass", "bio", "pass_fails", "pass_until").forEach { Hk.pref(it, null) }

    fun touch() { last = System.currentTimeMillis() }
    fun tick() { if (Hk.stage == Hk.Stage.OPEN && isSet && !Calls.busy && System.currentTimeMillis() - last > IDLE) Hk.stage = Hk.Stage.LOCKED }
    fun open() { touch(); Hk.stage = Hk.Stage.OPEN }

    fun simple(c: String) = c.toSet().size == 1 || c in "01234567890" || c in "09876543210"
}
