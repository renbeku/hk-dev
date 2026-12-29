package site.healk.app

import android.Manifest
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.media.ToneGenerator
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import java.nio.ByteBuffer
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import org.webrtc.AudioSource
import org.webrtc.Camera2Enumerator
import org.webrtc.CameraVideoCapturer
import org.webrtc.DataChannel
import org.webrtc.DefaultVideoDecoderFactory
import org.webrtc.DefaultVideoEncoderFactory
import org.webrtc.EglBase
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.MediaStreamTrack
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpReceiver
import org.webrtc.RtpTransceiver
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.SurfaceTextureHelper
import org.webrtc.VideoSource
import org.webrtc.VideoTrack
import org.webrtc.audio.JavaAudioDeviceModule
import site.healk.core.HkError
import site.healk.core.J
import site.healk.core.at
import site.healk.core.bool
import site.healk.core.int
import site.healk.core.list
import site.healk.core.obj
import site.healk.core.str
import site.healk.core.text

/** Звонок на экране. Голос и видео идут напрямую между телефонами (WebRTC, DTLS SRTP), сервер передаёт только описание соединения. */
data class Call(val name: String, val avatar: String?, val video: Boolean, val incoming: Boolean, val hk: Boolean = false, val chat: String = "")

object Calls {
    enum class Phase { RING, DIAL, LINK, TALK, OVER }

    var now by mutableStateOf<Call?>(null); private set
    var phase by mutableStateOf(Phase.OVER); private set
    var note by mutableStateOf(""); private set
    /** Учреждение не ответило: его телефоны (название филиала и номер). Экран остаётся, пока его не закроют. */
    var phones by mutableStateOf(listOf<Pair<String, String>>()); private set
    var seconds by mutableIntStateOf(0); private set
    var muted by mutableStateOf(false); private set
    var camera by mutableStateOf(false); private set
    var front by mutableStateOf(true); private set
    var speaker by mutableStateOf(false); private set
    var local by mutableStateOf<VideoTrack?>(null); private set
    var remote by mutableStateOf<VideoTrack?>(null); private set
    var remoteOn by mutableStateOf(false); private set
    val busy get() = now != null

    /** Нажали «Ответить» в уведомлении: ответим, как только звонок загрузится. */
    var answerSoon by mutableStateOf(false)

    val egl: EglBase by lazy { EglBase.create() }
    private var id: String? = null; private var offer = ""; private var ice: JsonElement? = null; private var pc: PeerConnection? = null; private var channel: DataChannel? = null
    private var factory: PeerConnectionFactory? = null; private var audio: AudioSource? = null; private var source: VideoSource? = null; private var capturer: CameraVideoCapturer? = null; private var helper: SurfaceTextureHelper? = null
    private var poll: Job? = null; private var clock: Job? = null; private var taken = false; private var answered = false; private var gathered = CompletableDeferred<Unit>()
    private val am get() = Hk.ctx.getSystemService(AudioManager::class.java)
    private fun url(tail: String = "") = (if (now?.hk == true) "/app/hk/call/" else "/app/calls/") + id + tail

    private val ENDS = mapOf("declined" to "Собеседник отклонил ваш вызов", "missed" to "Нет ответа", "busy" to "Занято", "lost" to "Связь прервалась", "failed" to "Не удалось соединиться", "hangup" to "Звонок завершён", "cancelled" to "Звонок отменён", "limit" to "Прошёл 1 час, перезвоните")

    /* ---------- исходящий ---------- */

    fun start(chat: String, peer: String, name: String, avatar: String?, video: Boolean) {
        if (busy) return
        begin(Call(name, avatar, video, false, chat = chat), Phase.DIAL, if (video) "Видеовызов…" else "Вызов…"); Sounds.dial()
        Hk.scope.launch0({}) {
            val c = now
            try {
                media(Hk.api.get("/app/ice")); if (now !== c) return@launch0
                val p = pc!!; val sdp = p.make(true); p.setLocal(sdp); gather(); if (now !== c) return@launch0
                val r = Hk.api.post("/app/chats/$chat/calls", obj("video" to video, "offer" to p.localDescription.description))
                if (now !== c) { runCatching { Hk.api.post("/app/calls/${r.text("id")}/end", obj("reason" to "cancelled")) }; return@launch0 }
                id = r.text("id"); watch(r.int("ringSeconds") ?: 60)
            } catch (e: kotlinx.coroutines.CancellationException) { throw e }
            catch (e: HkError) { if (now === c) over(if (e.code in listOf("busy", "nobody")) tr(ENDS[if (e.code == "busy") "busy" else "missed"]!!) else errText(e), e.data) }
            catch (_: Exception) { if (now === c) over(tr("Не удалось соединиться")) }
        }
    }

    /* ---------- входящий ---------- */

    /** Есть ли входящий звонок. Вызывается после push и раз в несколько секунд, пока приложение на экране. */
    suspend fun check() {
        if (busy || Hk.stage == Hk.Stage.AUTH) return
        var r = Hk.api.get("/app/calls/incoming"); val hk = r.str("id") == null; if (hk) r = Hk.api.get("/app/hk/call")
        if (r.str("id") == null || busy) { if (r.str("id") == null) { answerSoon = false; CallNotes.clear() }; return }
        val f = r.at("from"); val known = Hk.chats.list.value?.find { it.peer == f.text("id") }
        begin(Call(if (hk) "HealKap" else docName(known?.role ?: "", f.text("name")), f.str("avatar"), r.bool("video"), true, hk, r.text("chatId")), Phase.RING, if (r.bool("video")) "Входящий видеозвонок" else "Входящий звонок")
        id = r.text("id"); offer = r.text("offer"); ice = r; Sounds.ring(); CallNotes.show(now!!); watch(r.int("ringSeconds") ?: 60)
    }

    fun answer() {
        val c = now ?: return; if (phase != Phase.RING || taken) return
        taken = true; answerSoon = false; Sounds.stop(); phase = Phase.LINK; note = tr("Соединение…")
        Hk.scope.launch0({}) {
            try {
                media(ice); val p = pc!!; p.setRemote(SessionDescription(SessionDescription.Type.OFFER, offer))
                p.transceivers.filter { it.mediaType == MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO }.forEach { t -> t.direction = RtpTransceiver.RtpTransceiverDirection.SEND_RECV; if (t.sender.track() == null) local?.let { t.sender.setTrack(it, false) } }
                val sdp = p.make(false); p.setLocal(sdp); gather(); if (now !== c) return@launch0
                Hk.api.post(url("/answer"), obj("answer" to p.localDescription.description)); say()
            } catch (e: kotlinx.coroutines.CancellationException) { throw e }
            catch (_: HkError) { if (now === c) over(tr("Звонок завершён")) }
            catch (_: Exception) { if (now === c) hangup("failed") }
        }
    }

    /* ---------- общее ---------- */

    private fun begin(c: Call, p: Phase, text: String) {
        now = c; phase = p; phones = emptyList(); note = tr(text); seconds = 0; muted = false; camera = false; front = true; speaker = c.video; taken = false; answered = false; id = null; remote = null; local = null; remoteOn = false; gathered = CompletableDeferred()
        if (!c.incoming) CallService.start()
    }

    private fun watch(ring: Int) {
        val c = now; val from = System.currentTimeMillis()
        poll = Hk.scope.launch0({}) {
            while (now === c) {
                delay(1500)
                val s = try { Hk.api.get(url()) } catch (e: HkError) { if (e.status == 404) { over(tr("Звонок завершён")); return@launch0 } else continue }
                if (now !== c || c == null) return@launch0
                when (s.str("status")) {
                    "ended" -> { over(if (s.str("endReason") == "missed" && c.incoming) tr("Пропущенный звонок") else tr(ENDS[s.str("endReason")] ?: "Звонок завершён"), s); return@launch0 }
                    "active" -> if (c.incoming && !taken) { over(tr("Ответили на другом устройстве")); return@launch0 } else if (!c.incoming && !answered && s.str("answer") != null) {
                        answered = true; Sounds.stop(); phase = Phase.LINK; note = tr("Соединение…")
                        try { pc?.setRemote(SessionDescription(SessionDescription.Type.ANSWER, s.text("answer"))) } catch (_: Exception) { hangup("failed"); return@launch0 }
                    }
                    else -> if (System.currentTimeMillis() - from > ring * 1000L + 1500) {
                        // Учреждение не ответило: сервер подскажет его телефон.
                        val r = if (c.incoming) null else runCatching { Hk.api.post(url("/end"), obj("reason" to "cancelled")); Hk.api.get(url()) }.getOrNull()
                        if (now === c) over(tr(if (c.incoming) "Пропущенный звонок" else "Нет ответа"), r); return@launch0
                    }
                }
            }
        }
    }

    private fun connected() {
        if (phase == Phase.TALK || now == null) return
        phase = Phase.TALK; Sounds.stop(); val c = now
        clock = Hk.go { while (now === c) { delay(1000); seconds++; if (seconds >= 3600) { hangup("limit"); break } } }
    }

    /** Положить трубку. Причину сервер узнаёт сразу, собеседник при следующем опросе. */
    fun hangup(why: String? = null) {
        val c = now ?: return; if (phase == Phase.OVER) return
        val r = why ?: if (c.incoming && !taken) "declined" else if (c.incoming || answered) "hangup" else "cancelled"
        if (id != null) { val u = url("/end"); val body = obj("reason" to if (c.hk && r == "cancelled") "hangup" else r); Hk.go { Hk.api.post(u, body) } }
        over(tr(if (why != null) ENDS[why]!! else "Звонок завершён"))
    }

    fun close() { if (phase == Phase.OVER) { now = null; phones = emptyList() } }

    private fun over(text: String, from: JsonElement? = null) {
        val c = now ?: return; if (phase == Phase.OVER) return
        phase = Phase.OVER; note = text; phones = from.list("phones").map { it.text("name").let { n -> if (n == "Основной филиал") tr(n) else n } to it.text("phone") }; answerSoon = false; Sounds.stop(); poll?.cancel(); clock?.cancel(); CallNotes.clear(); CallService.stop()
        local = null; remote = null; channel = null
        runCatching { capturer?.stopCapture() }; capturer?.dispose(); capturer = null
        pc?.dispose(); pc = null; source?.dispose(); source = null; helper?.dispose(); helper = null; audio?.dispose(); audio = null; factory?.dispose(); factory = null
        am.mode = AudioManager.MODE_NORMAL; if (Build.VERSION.SDK_INT >= 31) am.clearCommunicationDevice() else @Suppress("DEPRECATION") { am.isSpeakerphoneOn = false }
        Hk.go { delay(1300); if (now === c && phones.isEmpty()) now = null; Hk.chats.refresh(); Hk.chats.poll() }
    }

    /* ---------- WebRTC ---------- */

    private suspend fun media(from: JsonElement?) {
        if (!allowed(Manifest.permission.RECORD_AUDIO)) throw HkError("mic")
        val c = now!!; if (c.incoming) CallService.start()
        if (!ready) { PeerConnectionFactory.initialize(PeerConnectionFactory.InitializationOptions.builder(Hk.ctx).createInitializationOptions()); ready = true }
        val adm = JavaAudioDeviceModule.builder(Hk.ctx).setUseHardwareAcousticEchoCanceler(true).setUseHardwareNoiseSuppressor(true).createAudioDeviceModule()
        val f = PeerConnectionFactory.builder().setAudioDeviceModule(adm).setVideoEncoderFactory(DefaultVideoEncoderFactory(egl.eglBaseContext, true, true)).setVideoDecoderFactory(DefaultVideoDecoderFactory(egl.eglBaseContext)).createPeerConnectionFactory(); adm.release(); factory = f
        val servers = from.list("iceServers").map { s -> val u = s.at("urls"); val urls = (u as? JsonPrimitive)?.let { listOf(it.content) } ?: s.list("urls").map { (it as JsonPrimitive).content }; PeerConnection.IceServer.builder(urls).setUsername(s.text("username")).setPassword(s.text("credential")).createIceServer() }
        val p = f.createPeerConnection(PeerConnection.RTCConfiguration(servers).apply { sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN; bundlePolicy = PeerConnection.BundlePolicy.MAXBUNDLE }, Watcher(c)) ?: throw HkError("failed"); pc = p
        am.mode = AudioManager.MODE_IN_COMMUNICATION; route(speaker)
        audio = f.createAudioSource(MediaConstraints()); p.addTrack(f.createAudioTrack("a0", audio).apply { setEnabled(!muted) }, listOf("hk"))
        if (c.video && allowed(Manifest.permission.CAMERA)) runCatching { film(f) }
        // Канал для видео есть всегда: камеру можно включить во время разговора без нового соединения.
        val t = local; if (t != null) p.addTrack(t, listOf("hk")) else if (!c.incoming) p.addTransceiver(MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO, RtpTransceiver.RtpTransceiverInit(RtpTransceiver.RtpTransceiverDirection.SEND_RECV))
        if (!c.incoming) p.createDataChannel("hk", DataChannel.Init())?.let { hear(it) }
    }
    private var ready = false

    private fun film(f: PeerConnectionFactory) {
        val cams = Camera2Enumerator(Hk.ctx); val name = cams.deviceNames.firstOrNull { cams.isFrontFacing(it) } ?: cams.deviceNames.firstOrNull() ?: throw HkError("camera")
        val cap = cams.createCapturer(name, null) ?: throw HkError("camera"); val s = f.createVideoSource(false); val h = SurfaceTextureHelper.create("hk-camera", egl.eglBaseContext)
        cap.initialize(h, Hk.ctx, s.capturerObserver); cap.startCapture(1280, 720, 30); capturer = cap; source = s; helper = h; front = cams.isFrontFacing(name)
        local = f.createVideoTrack("v0", s); camera = true
    }

    fun mute() { muted = !muted; pc?.senders?.forEach { it.track()?.takeIf { t -> t.kind() == "audio" }?.setEnabled(!muted) } }
    fun loud() { speaker = !speaker; route(speaker) }
    fun flip() { capturer?.switchCamera(object : CameraVideoCapturer.CameraSwitchHandler { override fun onCameraSwitchDone(f: Boolean) { front = f }; override fun onCameraSwitchError(e: String?) = Hk.say(tr("Не удалось сменить камеру")) }) }

    fun camera(on: Boolean) {
        val p = pc ?: return; val s = p.transceivers.firstOrNull { it.mediaType == MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO }?.sender ?: return Hk.say(tr("Камера недоступна в этом звонке"))
        try {
            if (on) { if (local == null) film(factory!!) else { capturer?.startCapture(1280, 720, 30); camera = true }; s.setTrack(local, false); if (!speaker) loud() }
            else { capturer?.stopCapture(); s.setTrack(null, false); camera = false }
            say()
        } catch (_: Exception) { Hk.say(tr("Не удалось включить камеру")) }
    }

    private fun route(loud: Boolean) {
        if (Build.VERSION.SDK_INT >= 31) {
            val all = am.availableCommunicationDevices; val ear = all.firstOrNull { it.type in listOf(AudioDeviceInfo.TYPE_BLUETOOTH_SCO, AudioDeviceInfo.TYPE_BLE_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_USB_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES) }
            (if (loud) all.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER } else ear ?: all.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE })?.let { runCatching { am.setCommunicationDevice(it) } }
        } else @Suppress("DEPRECATION") { am.isSpeakerphoneOn = loud }
    }

    private suspend fun gather() { withTimeoutOrNull(4000) { gathered.await() } }

    /** Собеседник узнаёт, включена ли камера: пустое видео показывать не нужно. */
    private fun say() { channel?.takeIf { it.state() == DataChannel.State.OPEN }?.send(DataChannel.Buffer(ByteBuffer.wrap("{\"cam\":$camera}".encodeToByteArray()), false)) }
    private fun hear(d: DataChannel) {
        channel = d
        d.registerObserver(object : DataChannel.Observer {
            override fun onBufferedAmountChange(n: Long) {}
            override fun onStateChange() { Hk.go { if (channel === d) say() } }
            override fun onMessage(b: DataChannel.Buffer) { val x = ByteArray(b.data.remaining()).also { b.data.get(it) }; Hk.go { val m = J.parseToJsonElement(x.decodeToString()); if (m.str("cam") != null) remoteOn = m.bool("cam") } }
        })
    }

    private class Watcher(private val c: Call) : PeerConnection.Observer {
        private fun main(f: () -> Unit) { Hk.go { if (now === c && phase != Phase.OVER) f() } }
        override fun onConnectionChange(s: PeerConnection.PeerConnectionState) = main { if (s == PeerConnection.PeerConnectionState.CONNECTED) connected() else if (s == PeerConnection.PeerConnectionState.FAILED) hangup("failed") }
        override fun onIceGatheringChange(s: PeerConnection.IceGatheringState) { if (s == PeerConnection.IceGatheringState.COMPLETE) gathered.complete(Unit) }
        override fun onTrack(t: RtpTransceiver) = main { (t.receiver.track() as? VideoTrack)?.let { v -> remote = v; if (c.video) remoteOn = true } }
        override fun onDataChannel(d: DataChannel) = main { hear(d) }
        override fun onSignalingChange(s: PeerConnection.SignalingState) {}
        override fun onIceConnectionChange(s: PeerConnection.IceConnectionState) {}
        override fun onIceConnectionReceivingChange(b: Boolean) {}
        override fun onIceCandidate(i: IceCandidate) {}
        override fun onIceCandidatesRemoved(i: Array<out IceCandidate>) {}
        override fun onAddStream(s: MediaStream) {}
        override fun onRemoveStream(s: MediaStream) {}
        override fun onRenegotiationNeeded() {}
        override fun onAddTrack(r: RtpReceiver, s: Array<out MediaStream>) {}
    }

    private open class Sdp(val ok: (SessionDescription?) -> Unit, val bad: (Exception) -> Unit) : SdpObserver {
        override fun onCreateSuccess(d: SessionDescription) = ok(d)
        override fun onSetSuccess() = ok(null)
        override fun onCreateFailure(e: String?) = bad(IllegalStateException(e))
        override fun onSetFailure(e: String?) = bad(IllegalStateException(e))
    }
    private suspend fun PeerConnection.make(offer: Boolean): SessionDescription = suspendCancellableCoroutine { k -> val o = Sdp({ k.resume(it!!) }, { k.resumeWithException(it) }); if (offer) createOffer(o, MediaConstraints()) else createAnswer(o, MediaConstraints()) }
    private suspend fun PeerConnection.setLocal(d: SessionDescription) = suspendCancellableCoroutine { k -> setLocalDescription(Sdp({ k.resume(Unit) }, { k.resumeWithException(it) }), d) }
    private suspend fun PeerConnection.setRemote(d: SessionDescription) = suspendCancellableCoroutine { k -> setRemoteDescription(Sdp({ k.resume(Unit) }, { k.resumeWithException(it) }), d) }
}

/** Гудки, мелодия звонка и вибрация. */
private object Sounds {
    private var tone: ToneGenerator? = null; private var ring: MediaPlayer? = null
    fun dial() { stop(); tone = runCatching { ToneGenerator(AudioManager.STREAM_VOICE_CALL, 60).apply { startTone(ToneGenerator.TONE_SUP_RINGTONE) } }.getOrNull() }
    fun ring() {
        stop(); val am = Hk.ctx.getSystemService(AudioManager::class.java)
        if (am.ringerMode == AudioManager.RINGER_MODE_NORMAL) ring = runCatching { MediaPlayer().apply { setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).build()); setDataSource(Hk.ctx, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)); isLooping = true; prepare(); start() } }.getOrNull()
        if (am.ringerMode != AudioManager.RINGER_MODE_SILENT) runCatching { Hk.ctx.getSystemService(Vibrator::class.java)?.vibrate(VibrationEffect.createWaveform(longArrayOf(0, 700, 900), 0)) }
    }
    fun stop() { tone?.release(); tone = null; ring?.let { runCatching { it.stop() }; it.release() }; ring = null; runCatching { Hk.ctx.getSystemService(Vibrator::class.java)?.cancel() } }
}
