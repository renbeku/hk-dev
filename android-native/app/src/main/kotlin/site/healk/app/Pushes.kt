package site.healk.app

import android.Manifest
import android.app.ActivityManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import org.unifiedpush.android.connector.FailedReason
import org.unifiedpush.android.connector.PushService
import org.unifiedpush.android.connector.UnifiedPush
import org.unifiedpush.android.connector.data.PushEndpoint
import org.unifiedpush.android.connector.data.PushMessage
import site.healk.core.J
import site.healk.core.obj
import site.healk.core.str
import site.healk.core.text

private val notes get() = Hk.ctx.getSystemService(NotificationManager::class.java)
private fun channel(id: String, name: String, level: Int, quiet: Boolean = false) = notes.createNotificationChannel(NotificationChannel(id, name, level).apply { if (quiet) { setSound(null, null); enableVibration(false) } })
private fun open(to: String, more: Intent.() -> Unit = {}): PendingIntent = PendingIntent.getActivity(Hk.ctx, to.hashCode(), Intent(Hk.ctx, MainActivity::class.java).setAction(to).putExtra("open", to).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP).apply(more), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
private fun front() = ActivityManager.RunningAppProcessInfo().also { ActivityManager.getMyMemoryState(it) }.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND

/** Приложение обновилось: нажатие открывает его снова. */
internal fun updatedNote() {
    if (Build.VERSION.SDK_INT >= 33 && !allowed(Manifest.permission.POST_NOTIFICATIONS)) return
    channel("hk", tr("Уведомления"), NotificationManager.IMPORTANCE_HIGH)
    notes.notify("updated", 1, NotificationCompat.Builder(Hk.ctx, "hk").setSmallIcon(R.drawable.ic_notify).setColor(0xFF0D8AF7.toInt()).setContentTitle(tr("Приложение обновлено до версии {1}", BuildConfig.VERSION_NAME)).setContentText(tr("Нажмите, чтобы открыть")).setAutoCancel(true).setContentIntent(open("")).build())
}

/** Уведомления: тот же Web Push, что у сайта. Сообщение расшифровывается на телефоне, доставляют его службы Google Play. Текста переписки в нём нет. */
class Pushes : PushService() {
    override fun onNewEndpoint(endpoint: PushEndpoint, instance: String) {
        val k = endpoint.pubKeySet ?: return
        Hk.go { val was = Hk.pref("push"); Hk.api.post("/app/push/subscribe", obj("endpoint" to endpoint.url, "keys" to obj("p256dh" to k.pubKey, "auth" to k.auth))); Hk.pref("push", endpoint.url)
            if (was != null && was != endpoint.url) runCatching { Hk.api.post("/app/push/unsubscribe", obj("endpoint" to was)) } }
    }
    override fun onRegistrationFailed(reason: FailedReason, instance: String) {}
    override fun onUnregistered(instance: String) { Hk.pref("push", null) }

    override fun onMessage(message: PushMessage, instance: String) {
        if (!message.decrypted || Hk.stage == Hk.Stage.AUTH) return
        val m = runCatching { J.parseToJsonElement(message.content.decodeToString()) }.getOrNull() ?: return; val to = m.text("open")
        if (to == "call") { Hk.go { Calls.check() }; return }
        // Открытый чат обновляется сам, уведомление о нём не нужно.
        if (front() && Hk.stage == Hk.Stage.OPEN && to == "chat:" + Hk.chats.room.value?.id) { Hk.go { Hk.chats.poll() }; return }
        if (Build.VERSION.SDK_INT >= 33 && !allowed(Manifest.permission.POST_NOTIFICATIONS)) return
        channel("hk", tr("Уведомления"), NotificationManager.IMPORTANCE_HIGH)
        notes.notify(tag(m.text("tag").ifEmpty { to }, to), 1, NotificationCompat.Builder(this, "hk").setSmallIcon(R.drawable.ic_notify).setColor(0xFF0D8AF7.toInt()).setContentTitle(m.text("title")).setContentText(m.text("body")).setStyle(NotificationCompat.BigTextStyle().bigText(m.text("body")))
            .setAutoCancel(true).setContentIntent(open(to)).setVisibility(NotificationCompat.VISIBILITY_PRIVATE).setCategory(if (to.startsWith("chat")) NotificationCompat.CATEGORY_MESSAGE else NotificationCompat.CATEGORY_STATUS).build())
        if (front()) Hk.go { Hk.chats.refresh() }
    }

    companion object {
        private fun tag(tag: String, to: String) = "$to|$tag"

        /** Подписать телефон на уведомления. Без служб Google Play просто ничего не произойдёт. */
        fun enable() { Hk.go {
            val key = Hk.api.get("/public/push-key").str("key") ?: return@go
            UnifiedPush.saveDistributor(Hk.ctx, Hk.ctx.packageName); Hk.pref("pushkey", key); UnifiedPush.register(Hk.ctx, vapid = key)
        } }
        fun disable() { runCatching { UnifiedPush.unregister(Hk.ctx) }; runCatching { notes.cancelAll() } }
        fun clear(to: String) { runCatching { notes.activeNotifications.filter { it.tag?.startsWith("$to|") == true }.forEach { notes.cancel(it.tag, it.id) } } }
    }
}

/** Входящий звонок на заблокированном экране и поверх других приложений. */
object CallNotes {
    private const val ID = 77
    fun show(c: Call) {
        if (Build.VERSION.SDK_INT >= 33 && !allowed(Manifest.permission.POST_NOTIFICATIONS)) return
        channel("call", tr("Звонки"), NotificationManager.IMPORTANCE_HIGH, true)
        val full = open("call") { putExtra("ring", true) }; val answer = open("call:answer") { putExtra("open", "call"); putExtra("ring", true); putExtra("answer", true) }
        val no = PendingIntent.getBroadcast(Hk.ctx, 1, Intent(Hk.ctx, CallDecline::class.java), PendingIntent.FLAG_IMMUTABLE)
        runCatching { notes.notify(ID, NotificationCompat.Builder(Hk.ctx, "call").setSmallIcon(R.drawable.ic_phonef).setContentTitle(c.name).setContentText(tr(if (c.video) "Входящий видеозвонок" else "Входящий звонок")).setCategory(NotificationCompat.CATEGORY_CALL).setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_MAX).setFullScreenIntent(full, true).setContentIntent(full).setTimeoutAfter(65_000).setStyle(NotificationCompat.CallStyle.forIncomingCall(Person.Builder().setName(c.name.ifEmpty { "HealKap" }).build(), no, answer)).build()) }
    }
    fun clear() { runCatching { notes.cancel(ID) } }
}

class CallDecline : BroadcastReceiver() { override fun onReceive(c: Context, i: Intent) { Calls.hangup() } }

/** Пока идёт разговор, система не выключает микрофон и камеру, даже если приложение свернули. */
class CallService : Service() {
    override fun onBind(i: Intent?): IBinder? = null
    override fun onStartCommand(i: Intent?, flags: Int, id: Int): Int {
        channel("talk", tr("Идёт звонок"), NotificationManager.IMPORTANCE_LOW, true)
        val n = NotificationCompat.Builder(this, "talk").setSmallIcon(R.drawable.ic_phonef).setContentTitle(Calls.now?.name ?: "HealKap").setContentText(tr("Идёт звонок")).setOngoing(true).setCategory(NotificationCompat.CATEGORY_CALL).setContentIntent(open("call")).build()
        var type = 0
        if (Build.VERSION.SDK_INT >= 30) { if (allowed(Manifest.permission.RECORD_AUDIO)) type = ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE; if (allowed(Manifest.permission.CAMERA)) type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA }
        runCatching { ServiceCompat.startForeground(this, 78, n, type) }.onFailure { stopSelf() }
        if (!Calls.busy) stopSelf()
        return START_NOT_STICKY
    }
    companion object {
        fun start() { CallNotes.clear(); runCatching { ContextCompat.startForegroundService(Hk.ctx, Intent(Hk.ctx, CallService::class.java)) } }
        fun stop() { Hk.ctx.stopService(Intent(Hk.ctx, CallService::class.java)) }
    }
}
