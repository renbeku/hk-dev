package site.healk.app

import android.media.MediaRecorder
import android.os.Build
import android.os.SystemClock
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.Player as Media
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.ByteArrayDataSource
import androidx.media3.datasource.DataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.ProgressiveMediaSource
import java.io.File
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay

/** Голосовые сообщения: играет одно за раз, расшифрованный звук остаётся в памяти. */
@androidx.annotation.OptIn(UnstableApi::class)
object Player {
    var id by mutableStateOf<String?>(null); private set
    var playing by mutableStateOf(false); private set
    var at by mutableFloatStateOf(0f); private set
    private var p: ExoPlayer? = null; private var job: Job? = null

    fun play(which: String, bytes: ByteArray) {
        stop(); id = which
        p = ExoPlayer.Builder(Hk.ctx).build().apply {
            setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_SPEECH).build(), true); setHandleAudioBecomingNoisy(true)
            addListener(object : Media.Listener { override fun onIsPlayingChanged(on: Boolean) { playing = on }; override fun onPlaybackStateChanged(s: Int) { if (s == Media.STATE_ENDED) stop() }; override fun onPlayerError(e: androidx.media3.common.PlaybackException) { stop(); Hk.say(tr("Не удалось открыть голосовое сообщение")) } })
            setMediaSource(ProgressiveMediaSource.Factory(DataSource.Factory { ByteArrayDataSource(bytes) }).createMediaSource(MediaItem.fromUri("bytes:///voice"))); prepare(); play()
        }
        job = Hk.go { while (true) { p?.let { if (it.duration > 0) at = (it.currentPosition.toFloat() / it.duration).coerceIn(0f, 1f) }; delay(100) } }
    }
    fun toggle() { p?.let { if (it.isPlaying) it.pause() else it.play() } }
    fun seek(k: Float) { p?.let { if (it.duration > 0) it.seekTo((it.duration * k).toLong()) } }
    fun stop() { job?.cancel(); p?.release(); p = null; id = null; playing = false; at = 0f }
}

/** Запись голосового. Временный файл лежит в закрытой папке приложения и удаляется сразу после чтения. */
class Rec private constructor(private val r: MediaRecorder, private val f: File) {
    private val from = SystemClock.elapsedRealtime()

    /** Запись и её длина в секундах, либо null, если она короче секунды. */
    fun stop(): Pair<ByteArray, Int>? {
        val ms = SystemClock.elapsedRealtime() - from; val ok = runCatching { r.stop() }.isSuccess; r.release()
        return (if (ok && ms >= 1000) f.readBytes() to Math.round(ms / 1000f) else null).also { f.delete() }
    }
    fun cancel() { runCatching { r.stop() }; r.release(); f.delete() }

    companion object {
        fun start(): Rec? {
            val f = File(Hk.ctx.cacheDir, "voice.m4a"); val r = if (Build.VERSION.SDK_INT >= 31) MediaRecorder(Hk.ctx) else @Suppress("DEPRECATION") MediaRecorder()
            return try { r.setAudioSource(MediaRecorder.AudioSource.MIC); r.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4); r.setAudioEncoder(MediaRecorder.AudioEncoder.AAC); r.setAudioSamplingRate(44100); r.setAudioEncodingBitRate(64000); r.setAudioChannels(1); r.setOutputFile(f.path); r.prepare(); r.start(); Rec(r, f) }
            catch (_: Exception) { r.release(); f.delete(); null }
        }
    }
}
