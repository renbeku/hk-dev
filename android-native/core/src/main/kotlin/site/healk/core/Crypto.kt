package site.healk.core

import java.math.BigInteger
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.Signature
import java.security.interfaces.ECPrivateKey
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECFieldFp
import java.security.spec.ECPoint
import java.security.spec.ECPrivateKeySpec
import java.security.spec.ECPublicKeySpec
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import kotlinx.serialization.Serializable

/** Закрытый ключ в том же виде, в каком его хранит веб приложение (JWK): ключи переезжают между ними. */
@Serializable
data class Jwk(val kty: String, val crv: String, val x: String, val y: String, val d: String, val ext: Boolean? = null, val key_ops: List<String>? = null)

@Serializable
data class Pair256(val priv: Jwk, val pub: String)

/** Те же операции, что WebCrypto в `e2ee.js`: P-256, AES-256-GCM, HKDF, HMAC и PBKDF2 на SHA-256. */
object Crypto {
    private val random = SecureRandom()
    private val params: ECParameterSpec = AlgorithmParameters.getInstance("EC").run {
        init(ECGenParameterSpec("secp256r1")); getParameterSpec(ECParameterSpec::class.java)
    }
    private val factory = KeyFactory.getInstance("EC")

    fun rnd(n: Int) = ByteArray(n).also(random::nextBytes)
    fun b64(b: ByteArray): String = Base64.getEncoder().encodeToString(b)
    fun unb64(s: String): ByteArray = Base64.getDecoder().decode(s)
    private fun b64u(b: ByteArray) = Base64.getUrlEncoder().withoutPadding().encodeToString(b)
    private fun unb64u(s: String) = Base64.getUrlDecoder().decode(s)

    private fun BigInteger.fixed(n: Int = 32): ByteArray {
        val a = toByteArray(); val out = ByteArray(n)
        val len = minOf(a.size, n)
        a.copyInto(out, n - len, a.size - len, a.size); return out
    }

    fun genPair(use: String): Pair256 {
        val k = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1"), random) }.generateKeyPair()
        val w = (k.public as ECPublicKey).w; val x = w.affineX.fixed(); val y = w.affineY.fixed()
        return Pair256(Jwk("EC", "P-256", b64u(x), b64u(y), b64u((k.private as ECPrivateKey).s.fixed()), true, listOf(use)), b64(byteArrayOf(4) + x + y))
    }

    fun genDh() = genPair("deriveBits")

    /** Прежний ключ после смены едет в коротком виде: открытая часть и d. */
    fun jwkOf(pub: String, d: String): Jwk = unb64(pub).let { Jwk("EC", "P-256", b64u(it.copyOfRange(1, 33)), b64u(it.copyOfRange(33, 65)), d, true, listOf("deriveBits")) }

    private fun priv(k: Jwk) = factory.generatePrivate(ECPrivateKeySpec(BigInteger(1, unb64u(k.d)), params))

    private fun pub(raw: ByteArray): ECPublicKey {
        require(raw.size == 65 && raw[0] == 4.toByte()) { "bad_key" }
        val x = BigInteger(1, raw.copyOfRange(1, 33)); val y = BigInteger(1, raw.copyOfRange(33, 65))
        val p = (params.curve.field as ECFieldFp).p
        // Точка обязана лежать на кривой, иначе по ответам можно подбирать закрытый ключ.
        require(x < p && y < p && (y * y - (x * x * x + params.curve.a * x + params.curve.b)).mod(p).signum() == 0) { "bad_key" }
        return factory.generatePublic(ECPublicKeySpec(ECPoint(x, y), params)) as ECPublicKey
    }

    fun dh(k: Jwk, pubB64: String): ByteArray =
        KeyAgreement.getInstance("ECDH").run { init(priv(k)); doPhase(pub(unb64(pubB64)), true); generateSecret() }

    fun sign(k: Jwk, text: String): String =
        b64(derToRaw(Signature.getInstance("SHA256withECDSA").run { initSign(priv(k)); update(text.encodeToByteArray()); sign() }))

    fun verify(pubB64: String?, text: String, sigB64: String?): Boolean = runCatching {
        val s = unb64(sigB64!!); s.size == 64 &&
            Signature.getInstance("SHA256withECDSA").run { initVerify(pub(unb64(pubB64!!))); update(text.encodeToByteArray()); verify(rawToDer(s)) }
    }.getOrDefault(false)

    private fun derToRaw(d: ByteArray): ByteArray {
        val rAt = 4; val rLen = d[3].toInt(); val sLen = d[rAt + rLen + 1].toInt(); val sAt = rAt + rLen + 2
        return BigInteger(1, d.copyOfRange(rAt, rAt + rLen)).fixed() + BigInteger(1, d.copyOfRange(sAt, sAt + sLen)).fixed()
    }

    private fun rawToDer(s: ByteArray): ByteArray {
        val r = BigInteger(1, s.copyOfRange(0, 32)).toByteArray(); val v = BigInteger(1, s.copyOfRange(32, 64)).toByteArray()
        return byteArrayOf(0x30, (4 + r.size + v.size).toByte(), 2, r.size.toByte()) + r + byteArrayOf(2, v.size.toByte()) + v
    }

    private fun gcm(mode: Int, key: ByteArray, iv: ByteArray, data: ByteArray, ad: String?): ByteArray =
        Cipher.getInstance("AES/GCM/NoPadding").run {
            init(mode, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv))
            if (ad != null) updateAAD(ad.encodeToByteArray())
            doFinal(data)
        }

    fun enc(key: ByteArray, iv: ByteArray, data: ByteArray, ad: String? = null) = gcm(Cipher.ENCRYPT_MODE, key, iv, data, ad)
    fun dec(key: ByteArray, iv: ByteArray, data: ByteArray, ad: String? = null) = gcm(Cipher.DECRYPT_MODE, key, iv, data, ad)

    /** Случайный iv впереди, за ним шифротекст. */
    fun sealIv(key: ByteArray, data: ByteArray, ad: String? = null) = rnd(12).let { it + enc(key, it, data, ad) }
    fun openIv(key: ByteArray, data: ByteArray, ad: String? = null) = dec(key, data.copyOf(12), data.copyOfRange(12, data.size), ad)

    fun hmac(key: ByteArray, data: ByteArray): ByteArray =
        Mac.getInstance("HmacSHA256").run { init(SecretKeySpec(if (key.isEmpty()) ByteArray(1) else key, "HmacSHA256")); doFinal(data) }

    fun hkdf(ikm: ByteArray, salt: ByteArray, info: String, len: Int = 32): ByteArray {
        val prk = hmac(salt, ikm); var t = ByteArray(0); var out = ByteArray(0); var i = 1
        while (out.size < len) { t = hmac(prk, t + info.encodeToByteArray() + byteArrayOf(i++.toByte())); out += t }
        return out.copyOf(len)
    }

    /** PBKDF2 на 32 байта. Стандартный класс принимает только текст, а здесь пароль бывает набором байтов. */
    fun pbkdf2(password: ByteArray, salt: ByteArray, rounds: Int): ByteArray {
        val mac = Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(password, "HmacSHA256")) }
        var u = mac.doFinal(salt + byteArrayOf(0, 0, 0, 1)); val out = u.copyOf()
        repeat(rounds - 1) { u = mac.doFinal(u); for (i in out.indices) out[i] = (out[i].toInt() xor u[i].toInt()).toByte() }
        return out
    }

    fun sha512(text: String): ByteArray = MessageDigest.getInstance("SHA-512").digest(text.encodeToByteArray())
    fun sha256(data: ByteArray): ByteArray = MessageDigest.getInstance("SHA-256").digest(data)
}
