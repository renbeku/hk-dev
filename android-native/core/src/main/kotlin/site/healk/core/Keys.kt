package site.healk.core

import kotlinx.serialization.Serializable

/** Записи шифрования. Имена полей те же, что в `e2ee.js`: ключ аккаунта переезжает между телефоном и сайтом как JSON. */
@Serializable data class PrevKey(val p: String, val d: String, val s: String)

@Serializable data class AccountKey(
    val encPriv: Jwk, val encPub: String, val sigPriv: Jwk, val sigPub: String,
    val prev: List<PrevKey>? = null, val hk: String? = null, val hks: List<String>? = null,
)

@Serializable data class OldKey(val encPriv: Jwk, val encPub: String, val sigPub: String)

/** [next]: новый ключ уже создан, но ответа сервера о нём ещё не было. */
@Serializable data class KeyRing(val cur: AccountKey? = null, val olds: List<OldKey> = emptyList(), val next: AccountKey? = null)

@Serializable data class PubKey(val encPub: String, val sigPub: String)
@Serializable data class ServerKey(val encPub: String, val sigPub: String, val hasBackup: Boolean = false, val due: Boolean = false, val confirm: Boolean = false) {
    val pub get() = PubKey(encPub, sigPub)
}

@Serializable data class Hop(val oldEnc: String, val oldSig: String, val newEnc: String, val newSig: String, val proof: String)

/** Запомненный ключ собеседника. [rot]: ключи, снятые подписанной сменой, [v2]: у собеседника уже были устройства. */
@Serializable data class Pin(
    val encPub: String, val sigPub: String, val olds: List<String> = emptyList(),
    val rot: List<String> = emptyList(), val rotAt: Long? = null, val v2: Boolean = false,
)

@Serializable data class Spk(val id: Int, val priv: Jwk, val pub: String, val at: Long, val sig: String)
@Serializable data class Device(
    val id: String, val ik: Pair256, val acctPub: String, val cert: String, val spk: Spk,
    val spkOld: List<Spk> = emptyList(), val opks: Map<Int, Pair256> = emptyMap(), val nextOpk: Int = 1, val swept: String? = null,
)

@Serializable data class SpkPub(val id: Int, val pub: String, val sig: String)
@Serializable data class OpkPub(val id: Int, val pub: String)
@Serializable data class PeerDevice(val id: String, val ik: String, val cert: String, val spk: SpkPub? = null, val opk: OpkPub? = null, val opks: Int? = null, val mark: Boolean = false, val keep: Boolean = false)

/** Служебный заголовок первого сообщения сессии (X3DH). */
@Serializable data class Intro(val ik: String, val ek: String, val spk: Int, val opk: Int? = null, val cert: String)
@Serializable data class Ratcheted(val h: String, val c: String, val x: Intro? = null)

@Serializable data class Session(
    val ad: String, val rk: String, val dhs: Pair256, val dhr: String? = null, val cks: String? = null, val ckr: String? = null,
    val ns: Int = 0, val nr: Int = 0, val pn: Int = 0, val mk: Map<String, String> = emptyMap(),
    val ek: String, val x: Intro? = null, val peerIk: String = "",
)

/** Сообщение, как оно лежит на сервере. v1: для старых приложений по ключу аккаунта, v2: для каждого устройства отдельно. */
@Serializable data class Envelope(
    val v: Int, val s: String, val iv: String, val ct: String,
    val e: String? = null, val w: Map<String, String>? = null, val g: String? = null,
    val sd: String? = null, val d: Map<String, Ratcheted>? = null,
)

@Serializable data class DocEnvelope(val v: Int = 1, val e: String, val w: String, val iv: String, val miv: String, val m: String)
@Serializable data class RekeyBox(val e: String, val iv: String, val ct: String, val g: String? = null)
@Serializable data class LinkBox(val e: String, val iv: String, val ct: String)
@Serializable data class Backup(val v: Int, val s: String, val i: Int, val iv: String, val ct: String)
@Serializable data class LinkState(val id: String, val pub: String, val priv: Jwk, val at: Long, val n: Int = 0, val all: Int? = null)
