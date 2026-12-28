package site.healk.core

import site.healk.core.Crypto.b64
import site.healk.core.Crypto.unb64

/** Двойной храповик, как в `e2ee.js`: каждое сообщение шифруется своим ключом. Состояние неизменяемое, поэтому неудачная попытка ничего не портит. */
internal object Ratchet {
    private const val MAX_SKIP = 500
    val ZERO = ByteArray(32)

    fun rootKey(rk: String, out: ByteArray): Pair<String, String> = Crypto.hkdf(out, unb64(rk), "hk-dr-rk", 64).let { b64(it.copyOf(32)) to b64(it.copyOfRange(32, 64)) }
    private fun chainKey(ck: String): Pair<String, ByteArray> = unb64(ck).let { b64(Crypto.hmac(it, byteArrayOf(2))) to Crypto.hmac(it, byteArrayOf(1)) }

    private fun crypt(mk: ByteArray, data: ByteArray, ad: String, enc: Boolean): ByteArray {
        val x = Crypto.hkdf(mk, ZERO, "hk-dr-mk", 44); val key = x.copyOf(32); val iv = x.copyOfRange(32, 44)
        return if (enc) Crypto.enc(key, iv, data, ad) else Crypto.dec(key, iv, data, ad)
    }

    fun encrypt(st: Session, text: ByteArray): Pair<Session, Ratcheted> {
        val (ck, mk) = chainKey(st.cks ?: throw HkError("no_session"))
        val h = "${st.dhs.pub}.${st.pn}.${st.ns}"
        return st.copy(cks = ck, ns = st.ns + 1) to Ratcheted(h, b64(crypt(mk, text, st.ad + "|" + h, true)), st.x)
    }

    fun decrypt(from: Session, m: Ratcheted): Pair<Session, ByteArray> {
        val (dhp, pn, n) = m.h.split('.').let { Triple(it[0], it[1].toInt(), it[2].toInt()) }
        val ad = from.ad + "|" + m.h; val c = unb64(m.c); var st = from
        st.mk["$dhp.$n"]?.let { return st.copy(mk = st.mk - "$dhp.$n") to crypt(unb64(it), c, ad, false) }
        if (dhp != st.dhr) {
            st = skip(st, pn)
            val (rk1, ckr) = rootKey(st.rk, Crypto.dh(st.dhs.priv, dhp)); val dhs = Crypto.genDh()
            val (rk2, cks) = rootKey(rk1, Crypto.dh(dhs.priv, dhp))
            st = st.copy(pn = st.ns, ns = 0, nr = 0, dhr = dhp, rk = rk2, ckr = ckr, dhs = dhs, cks = cks)
        }
        st = skip(st, n)
        val (ck, mk) = chainKey(st.ckr!!)
        return st.copy(ckr = ck, nr = st.nr + 1, x = null) to crypt(mk, c, ad, false)
    }

    private fun skip(st: Session, until: Int): Session {
        if (st.ckr == null || st.nr >= until) return st
        if (until - st.nr > MAX_SKIP) throw HkError("too_many_skipped")
        val mk = LinkedHashMap(st.mk); var ckr: String = st.ckr
        for (n in st.nr until until) { val (ck, k) = chainKey(ckr); ckr = ck; mk[st.dhr + "." + n] = b64(k) }
        while (mk.size > 2000) mk.remove(mk.keys.first())
        return st.copy(mk = mk, ckr = ckr, nr = until)
    }
}
