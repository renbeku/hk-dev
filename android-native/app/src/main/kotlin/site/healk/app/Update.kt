package site.healk.app

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build
import android.os.SystemClock
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.IntentCompat
import androidx.core.content.pm.PackageInfoCompat
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import site.healk.core.Release

/**
 * Новая версия приложения: проверка, скачивание и установка, как в программе для Windows (desktop/update.cjs).
 * Адрес один, наш выпуск android-native в GitHub Releases. Скачивается и ставится только по кнопке. Файл проверяется суммой из latest.json,
 * а Android ставит его поверх, только если он подписан тем же ключом.
 */
object Update {
    enum class Status { OFF, IDLE, CHECKING, LATEST, AVAILABLE, LOADING, READY, INSTALLING }
    enum class Fail { CHECK, DOWNLOAD, INSTALL }

    private const val HOUR = 3600_000L; const val EVERY = 4 * HOUR
    internal var feed = BuildConfig.UPDATES
    var status by mutableStateOf(if (feed.isEmpty()) Status.OFF else Status.IDLE); internal set
    var next by mutableStateOf<Release?>(null); internal set
    var percent by mutableIntStateOf(0); private set
    var fail by mutableStateOf<Fail?>(null); private set
    private var checked = -EVERY
    private val http by lazy { OkHttpClient.Builder().connectTimeout(15, TimeUnit.SECONDS).readTimeout(60, TimeUnit.SECONDS).build() }   // отдельный: без входа и заголовков HealKap
    private val file get() = File(Hk.ctx.cacheDir, "update/HK.apk")

    /** Проверка по времени: раз в четыре часа, пока приложение на экране. */
    suspend fun tick() { if (SystemClock.elapsedRealtime() - checked >= EVERY) check(false) }

    /** Есть ли новая версия. Сама по себе проверка при ошибке молчит, ошибку видит только тот, кто нажал кнопку. */
    suspend fun check(loud: Boolean) {
        val before = status; if (before !in listOf(Status.IDLE, Status.LATEST, Status.AVAILABLE)) return
        if (before != Status.AVAILABLE) { status = Status.CHECKING; fail = null }   // уже найденная версия с экрана не пропадает
        try {
            val r = find(); checked = SystemClock.elapsedRealtime(); val have = r != null && withContext(Dispatchers.IO) { good(r) }
            if (before == Status.AVAILABLE && status != before) return   // пока проверяли, человек начал скачивать
            next = r; status = if (r == null) Status.LATEST else if (have) Status.READY else Status.AVAILABLE
            if (r == null) withContext(Dispatchers.IO) { file.delete() }
        } catch (e: Exception) { if (status == Status.CHECKING) { status = before; fail = if (loud) Fail.CHECK else null }; if (e is CancellationException) throw e }
    }

    private suspend fun find(): Release? = withContext(Dispatchers.IO) {
        http.newCall(Request.Builder().url(feed + "latest.json").build()).execute().use { check(it.isSuccessful); Release.parse(it.peekBody(4096).string()) }.takeIf { Release.newer(it.version, BuildConfig.VERSION_NAME) }
    }

    suspend fun download() {
        if (status != Status.AVAILABLE) return
        status = Status.LOADING; percent = 0; fail = null
        try {
            // После проверки могла выйти ещё одна версия, прежняя сумма к файлу не подойдёт, поэтому перед скачиванием спрашиваем заново.
            val r = find(); next = r; if (r == null) { status = Status.LATEST; return }
            withContext(Dispatchers.IO) { fetch(r); check(good(r)) { "file" } }
            percent = 100; status = Status.READY
        } catch (e: Exception) { status = Status.AVAILABLE; fail = Fail.DOWNLOAD; if (e is CancellationException) throw e }
    }

    private suspend fun fetch(r: Release) {
        file.parentFile!!.mkdirs()
        http.newCall(Request.Builder().url(feed + "HK.apk").build()).execute().use { a ->
            check(a.isSuccessful); val from = a.body.byteStream(); val buf = ByteArray(64 * 1024); var done = 0L
            file.outputStream().use { to ->
                while (true) {
                    val n = from.read(buf); if (n < 0) break
                    done += n; check(done <= r.size) { "size" }; to.write(buf, 0, n)
                    val p = (done * 100 / r.size).toInt(); if (p != percent) withContext(Dispatchers.Main) { percent = p }
                }
            }
        }
    }

    /** Целый ли файл и наше ли это приложение нужной версии. */
    private fun good(r: Release): Boolean {
        if (file.length() != r.size) return false
        val md = MessageDigest.getInstance("SHA-256"); file.inputStream().use { s -> val b = ByteArray(64 * 1024); while (true) { val n = s.read(b); if (n < 0) break; md.update(b, 0, n) } }
        return md.digest().joinToString("") { "%02x".format(it) } == r.sha256 && ours(file, r)
    }
    internal var ours: (File, Release) -> Boolean = { f, r ->
        val me = Hk.ctx.packageManager.getPackageInfo(Hk.ctx.packageName, 0)
        Hk.ctx.packageManager.getPackageArchiveInfo(f.path, 0)?.let { it.packageName == me.packageName && it.versionName == r.version && PackageInfoCompat.getLongVersionCode(it) > PackageInfoCompat.getLongVersionCode(me) } ?: false
    }

    /** Отдать файл Android. В первый раз он спросит разрешение, дальше начиная с Android 12 обновляет сразу. */
    suspend fun install() {
        if (status != Status.READY) return
        status = Status.INSTALLING; fail = null
        try { withContext(Dispatchers.IO) {
            val pi = Hk.ctx.packageManager.packageInstaller; pi.mySessions.forEach { s -> runCatching { pi.abandonSession(s.sessionId) } }
            val id = pi.createSession(PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply { setAppPackageName(Hk.ctx.packageName); setSize(file.length()); if (Build.VERSION.SDK_INT >= 31) setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED) })
            pi.openSession(id).use { s ->
                s.openWrite("HK.apk", 0, file.length()).use { to -> file.inputStream().use { it.copyTo(to) }; s.fsync(to) }
                val flags = PendingIntent.FLAG_UPDATE_CURRENT or if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0   // Android дописывает сюда ответ
                s.commit(PendingIntent.getBroadcast(Hk.ctx, id, Intent(Hk.ctx, UpdateAnswer::class.java), flags).intentSender)
            }
        } } catch (e: Exception) { failed(false); if (e is CancellationException) throw e }
    }

    /** Установка не состоялась. Человек сам отказался: это не ошибка. */
    internal fun failed(byPerson: Boolean) { if (status == Status.INSTALLING) { status = Status.READY; fail = if (byPerson) null else Fail.INSTALL } }

    /** Окно после «Позже» вернётся: завтра, а если версия уже скачана, через час. Полоса вверху видна всё время. */
    fun quiet(): Boolean { val (v, st, at) = (Hk.pref("updlater") ?: return false).split(' '); return v == next?.version && st == status.name && System.currentTimeMillis() - at.toLong() < if (status == Status.READY) HOUR else 24 * HOUR }
    fun later() { next?.let { Hk.pref("updlater", "${it.version} ${status.name} ${System.currentTimeMillis()}") } }

    /** Номер, до которого только что обновились, или null. */
    fun updated(): String? { val was = Hk.pref("version"); val now = BuildConfig.VERSION_NAME; if (was == now) return null; Hk.pref("version", now); return now.takeIf { was != null } }

    val busy get() = status == Status.LOADING || status == Status.INSTALLING
}

/** Ответ Android на установку. */
class UpdateAnswer : BroadcastReceiver() {
    @SuppressLint("UnsafeIntentLaunch")   // получатель закрыт для других приложений, окно подтверждения присылает сам Android
    override fun onReceive(c: Context, i: Intent) {
        when (i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> runCatching { c.startActivity(IntentCompat.getParcelableExtra(i, Intent.EXTRA_INTENT, Intent::class.java)!!.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }.onFailure { Update.failed(false) }
            PackageInstaller.STATUS_SUCCESS -> {}
            PackageInstaller.STATUS_FAILURE_ABORTED -> Update.failed(true)
            else -> Update.failed(false)
        }
    }
}

/** Android закрывает приложение на время обновления и сам его не открывает: зовём уведомлением. */
class UpdateDone : BroadcastReceiver() { override fun onReceive(c: Context, i: Intent) { if (i.action == Intent.ACTION_MY_PACKAGE_REPLACED) updatedNote() } }
