package site.healk.app

import android.Manifest
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import org.webrtc.RendererCommon
import org.webrtc.SurfaceViewRenderer
import org.webrtc.VideoTrack

/** Экран звонка поверх всего, в том числе поверх кода пароля: переписку он не показывает. */
@Composable fun CallLayer() {
    val c = Calls.now ?: return; val ringing = Calls.phase == Calls.Phase.RING; val talk = Calls.phase == Calls.Phase.TALK
    val answer = permission(*(if (c.video) arrayOf(Manifest.permission.RECORD_AUDIO, Manifest.permission.CAMERA) else arrayOf(Manifest.permission.RECORD_AUDIO))) { if (allowed(Manifest.permission.RECORD_AUDIO)) Calls.answer() else { Hk.say(tr("Нет доступа к микрофону")); Calls.hangup() } }
    val cam = permission(Manifest.permission.CAMERA) { if (it) Calls.camera(true) else Hk.say(tr("Нет доступа к камере")) }
    LaunchedEffect(Calls.answerSoon, ringing) { if (Calls.answerSoon && ringing) answer() }
    var bare by remember { mutableStateOf(false) }; val video = Calls.remoteOn && Calls.remote != null && talk
    val view = androidx.compose.ui.platform.LocalView.current; DisposableEffect(Unit) { view.keepScreenOn = true; onDispose { view.keepScreenOn = false } }
    BackHandler { Calls.close() }
    Box(Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(Color(0xFF10243C), Color.Black, Color.Black))).tap(label = null) { if (video) bare = !bare }) {
        if (video) Screen(Calls.remote, false, Modifier.fillMaxSize()) else if (Calls.camera && !talk) Screen(Calls.local, Calls.front, Modifier.fillMaxSize())
        if (Calls.camera && talk) Box(Modifier.align(Alignment.TopEnd).statusBarsPadding().padding(14.dp).size(108.dp, 156.dp).clip(RoundedCornerShape(22.dp))) { Screen(Calls.local, Calls.front, Modifier.fillMaxSize(), true) }
        if (!bare || !video) {
            Column(Modifier.align(Alignment.TopCenter).statusBarsPadding().padding(top = if (video) 18.dp else 90.dp, start = 24.dp, end = if (Calls.camera && talk) 130.dp else 24.dp).fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
                if (!video && !(Calls.camera && !talk)) { Avatar(c.name, c.avatar, 132.dp, c.hk); Gap(20.dp) }
                Txt(c.name, if (video) 18.sp else 26.sp, weight = FontWeight.Bold, align = TextAlign.Center, lines = 2); Gap(4.dp); Txt(if (talk) mmss(Calls.seconds) else Calls.note, 16.sp, Color(0xCCFFFFFF), align = TextAlign.Center)
                if (Calls.phones.isNotEmpty()) { Gap(22.dp); Txt(tr("Можно позвонить по телефону"), 16.sp, Color(0xCCFFFFFF), align = TextAlign.Center); Gap(6.dp) }
                Calls.phones.forEach { (branch, phone) -> Gap(10.dp); Row(Modifier.widthIn(max = 300.dp).fillMaxWidth().tap(label = tr("Позвонить")) { link("tel:" + phone.filter { it.isDigit() || it == '+' }) }.clip(RoundedCornerShape(29.dp)).background(Color(0x33FFFFFF)).heightIn(min = 58.dp).padding(horizontal = 20.dp, vertical = 10.dp), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) { Ic(R.drawable.ic_phonef, 22.dp, Color(0xFF27EC43)); Column { if (branch.isNotEmpty()) Txt(branch, 13.sp, Color(0xB3FFFFFF), lines = 2); Txt(phone, 17.sp, weight = FontWeight.SemiBold) } } }
            }
            Column(Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = 34.dp).fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
                if (ringing) Row(Modifier.fillMaxWidth(), Arrangement.SpaceEvenly) { Big(R.drawable.ic_end, tr("Отклонить"), RedBtn) { Calls.hangup() }; Big(R.drawable.ic_phonef, tr("Ответить"), Color(0xFF1FA834)) { answer() } }
                else if (Calls.phase != Calls.Phase.OVER) {
                    Row(Modifier.fillMaxWidth(), Arrangement.SpaceEvenly) {
                        Big(R.drawable.ic_c_speaker, tr("Динамик"), if (Calls.speaker) White else Color(0x33FFFFFF), if (Calls.speaker) Color.Black else White, 62) { Calls.loud() }
                        Big(if (Calls.camera) R.drawable.ic_c_video else R.drawable.ic_camoff, tr("Камера"), if (Calls.camera) White else Color(0x33FFFFFF), if (Calls.camera) Color.Black else White, 62) { if (Calls.camera) Calls.camera(false) else if (talk) cam() }
                        if (Calls.camera) Big(R.drawable.ic_flip, tr("Повернуть"), Color(0x33FFFFFF), White, 62) { Calls.flip() }
                        Big(if (Calls.muted) R.drawable.ic_c_mic_off else R.drawable.ic_c_mic, tr("Микрофон"), if (Calls.muted) White else Color(0x33FFFFFF), if (Calls.muted) Color.Black else White, 62) { Calls.mute() }
                    }
                    Gap(26.dp); Big(R.drawable.ic_end, tr("Завершить"), RedBtn) { Calls.hangup() }
                } else if (Calls.phones.isNotEmpty()) Big(R.drawable.ic_end, tr("Закрыть"), RedBtn) { Calls.close() }
            }
        }
    }
}

@Composable private fun Big(ic: Int, label: String, fill: Color, color: Color = White, size: Int = 72, onClick: () -> Unit) = Column(horizontalAlignment = Alignment.CenterHorizontally) { Box(Modifier.size(size.dp).tap(label = label, onClick = onClick).clip(CircleShape).background(fill), Alignment.Center) { Ic(ic, (size * .42f).dp, color) }; Txt(label, 12.5.sp, modifier = Modifier.padding(top = 7.dp)) }

@Composable private fun Screen(t: VideoTrack?, mirror: Boolean, modifier: Modifier, top: Boolean = false) {
    if (t == null) return
    key(t) { var v by remember { mutableStateOf<SurfaceViewRenderer?>(null) }
        AndroidView({ SurfaceViewRenderer(it).apply { init(Calls.egl.eglBaseContext, null); setScalingType(RendererCommon.ScalingType.SCALE_ASPECT_FILL); setZOrderMediaOverlay(top); v = this; t.addSink(this) } }, modifier, onRelease = { runCatching { t.removeSink(it) }; it.release() }) { it.setMirror(mirror) }
    }
}
