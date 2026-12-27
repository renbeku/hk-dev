package site.healk.app

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import site.healk.core.Crypto
import site.healk.core.Store

/**
 * Хранилище на телефоне. Каждое значение зашифровано AES-256-GCM. Ключ данных случайный и сам лежит зашифрованным ключом
 * из Android Keystore, который телефон наружу не отдаёт: скопированная база без этого телефона бесполезна.
 */
class Vault(ctx: Context, name: String = "vault") : Store {
    private val file = File(ctx.filesDir, "$name.key")
    private val db: SQLiteDatabase
    private val key: ByteArray

    init {
        val known = if (file.exists()) runCatching { unwrap(file.readBytes()) }.getOrNull() else null
        // Ключ Keystore пропал (сброс защиты телефона): прежние данные уже не открыть, начинаем с чистого листа.
        if (known == null) ctx.deleteDatabase("$name.db")
        key = known ?: Crypto.rnd(32).also { file.writeBytes(wrap(it)) }
        db = object : SQLiteOpenHelper(ctx, "$name.db", null, 1) {
            override fun onConfigure(db: SQLiteDatabase) { db.enableWriteAheadLogging() }
            override fun onCreate(db: SQLiteDatabase) = db.execSQL("CREATE TABLE kv(t TEXT NOT NULL, k TEXT NOT NULL, v BLOB NOT NULL, PRIMARY KEY(t, k)) WITHOUT ROWID")
            override fun onUpgrade(db: SQLiteDatabase, from: Int, to: Int) = Unit
        }.writableDatabase
    }

    private fun open(t: String, k: String, v: ByteArray) = Crypto.openIv(key, v, "$t|$k").decodeToString()

    override fun get(table: String, key: String): String? =
        db.rawQuery("SELECT v FROM kv WHERE t = ? AND k = ?", arrayOf(table, key)).use { if (it.moveToFirst()) open(table, key, it.getBlob(0)) else null }

    override fun rows(table: String, prefix: String): List<Pair<String, String>> =
        db.rawQuery("SELECT k, v FROM kv WHERE t = ? AND k >= ? AND k < ? ORDER BY k", arrayOf(table, prefix, prefix + '\uFFFF')).use { c ->
            buildList { while (c.moveToNext()) { val k = c.getString(0); add(k to open(table, k, c.getBlob(1))) } }
        }

    override fun write(ops: List<Store.Op>) {
        db.beginTransactionNonExclusive()
        try {
            for (o in ops) {
                val v = o.value
                if (v == null) db.execSQL("DELETE FROM kv WHERE t = ? AND k = ?", arrayOf(o.table, o.key))
                else db.execSQL("INSERT OR REPLACE INTO kv(t, k, v) VALUES(?, ?, ?)", arrayOf(o.table, o.key, Crypto.sealIv(key, v.encodeToByteArray(), "${o.table}|${o.key}")))
            }
            db.setTransactionSuccessful()
        } finally { db.endTransaction() }
    }

    private fun master(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
            init(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build())
            generateKey()
        }
    }

    private fun wrap(k: ByteArray) = Cipher.getInstance(GCM).run { init(Cipher.ENCRYPT_MODE, master()); iv + doFinal(k) }
    private fun unwrap(b: ByteArray) = Cipher.getInstance(GCM).run { init(Cipher.DECRYPT_MODE, master(), GCMParameterSpec(128, b, 0, 12)); doFinal(b, 12, b.size - 12) }

    private companion object { const val ALIAS = "healkap"; const val GCM = "AES/GCM/NoPadding" }
}
