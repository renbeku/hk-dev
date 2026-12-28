package site.healk.app

import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

fun bioReady(): Boolean = BiometricManager.from(Hk.ctx).canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_WEAK) == BiometricManager.BIOMETRIC_SUCCESS

fun bioAsk(a: FragmentActivity, onYes: () -> Unit) {
    val info = BiometricPrompt.PromptInfo.Builder().setTitle("HealKap").setSubtitle(tr("Подтвердите, что это вы")).setNegativeButtonText(tr("Код пароль")).setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_WEAK).build()
    BiometricPrompt(a, ContextCompat.getMainExecutor(a), object : BiometricPrompt.AuthenticationCallback() { override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) = onYes() }).authenticate(info)
}

/** Экран закрыт: код пароль или отпечаток. */
@Composable fun LockScreen() {
    val act = LocalActivity.current as? FragmentActivity; var code by remember { mutableStateOf("") }; var bad by remember { mutableStateOf(false) }; var wait by remember { mutableLongStateOf(Lock.wait()) }; var out by remember { mutableStateOf(false) }
    val bio = Lock.bio && bioReady() && act != null
    LaunchedEffect(Unit) { if (bio) bioAsk(act!!) { Lock.open() } }
    LaunchedEffect(wait > 0) { while (wait > 0) { delay(500); wait = Lock.wait() } }
    LaunchedEffect(code) { if (code.length == 6) { val ok = withContext(Dispatchers.Default) { Lock.check(code) }; if (ok) Lock.open() else { Hk.tick(true); bad = true; code = ""; wait = Lock.wait() } } }
    Pad(tr("Введите код пароль"), if (wait > 0) tr("Слишком много попыток. Подождите {1} с", wait / 1000 + 1) else if (bad) tr("Неверный код пароль") else "", bad || wait > 0, code, wait <= 0,
        left = { Link(tr("Забыли код?"), size = 14.sp) { out = true } }, right = { if (bio && code.isEmpty()) Key({ bioAsk(act!!) { Lock.open() } }, tr("Отпечаток или лицо")) { Ic(R.drawable.ic_finger, 30.dp) } }) { bad = false; code = it }
    if (out) Ask(tr("Выйти из аккаунта?"), tr("После входа понадобится создать новый код пароль."), tr("Выйти"), true, onNo = { out = false }) { Hk.act { Hk.signOut() } }
}

/** Новый код пароль: придумать и повторить. Обязателен, поэтому выхода без кода нет, есть только выход из аккаунта. */
@Composable fun NewPassScreen(onBack: (() -> Unit)? = null, onDone: () -> Unit) {
    var first by remember { mutableStateOf<String?>(null) }; var code by remember { mutableStateOf("") }; var note by remember { mutableStateOf<String?>(null) }; var bio by remember { mutableStateOf(false) }
    LaunchedEffect(code) {
        if (code.length < 6) return@LaunchedEffect
        delay(120); val f = first
        when {
            f == null && Lock.simple(code) -> { note = tr("Слишком простой код. Придумайте другой"); code = "" }
            f == null -> { first = code; code = ""; note = null }
            f != code -> { note = tr("Коды не совпали. Попробуйте ещё раз"); first = null; code = "" }
            else -> { withContext(Dispatchers.Default) { Lock.set(code) }; Hk.say(tr("Код пароль создан")); if (bioReady()) bio = true else onDone() }
        }
    }
    Pad(tr(if (first == null) "Создайте код пароль" else "Повторите код пароль"), note ?: tr("6 цифр при запуске и после 5 минут без действий"), note != null, code, !bio,
        left = { if (onBack == null) Link(tr("Выйти"), size = 14.sp, color = Muted) { Hk.act { Hk.signOut() } } else Link(tr("Отмена"), size = 14.sp, color = Muted, onClick = onBack) }) { note = null; code = it }
    if (bio) Ask(tr("Открывать по отпечатку или лицу?"), tr("Приложение узнает вас по лицу или отпечатку. Код пароль понадобится, если это не сработает."), tr("Включить"), no = tr("Не сейчас"), onNo = { bio = false; onDone() }) { Lock.bio = true }
}

@Composable private fun Key(onClick: () -> Unit, label: String, enabled: Boolean = true, content: @Composable () -> Unit) =
    Box(Modifier.size(78.dp).tap(enabled, label, onClick = onClick), Alignment.Center) { content() }

@Composable private fun Pad(title: String, note: String, bad: Boolean, code: String, enabled: Boolean, left: @Composable () -> Unit, right: @Composable () -> Unit = {}, onChange: (String) -> Unit) =
    Column(Modifier.fillMaxSize().background(Color.Black).statusBarsPadding().navigationBarsPadding().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Spacer(Modifier.weight(.8f)); Txt("HealKap", 30.sp, weight = FontWeight.Bold); Gap(28.dp); Txt(title, 19.sp, weight = FontWeight.SemiBold, align = TextAlign.Center); Gap(18.dp)
        Row(Modifier.semantics { contentDescription = tr("{1} из {2}", code.length, 6) }, Arrangement.spacedBy(16.dp)) { repeat(6) { i -> Box(Modifier.size(14.dp).clip(CircleShape).then(if (i < code.length) Modifier.background(White) else Modifier.glass(CircleShape))) } }
        Box(Modifier.padding(top = 16.dp).padding(horizontal = 16.dp), Alignment.TopCenter) { Txt(note.ifEmpty { " " }, 14.sp, if (bad) Red else Muted, align = TextAlign.Center) }
        Spacer(Modifier.weight(1f))
        val put = { d: Int -> if (enabled && code.length < 6) onChange(code + d) }
        for (r in 0..2) Row(Modifier.padding(bottom = 14.dp), Arrangement.spacedBy(22.dp)) { for (c in 1..3) { val d = r * 3 + c; Key({ put(d) }, "$d", enabled) { Box(Modifier.size(78.dp).glass(CircleShape), Alignment.Center) { Txt("$d", 30.sp) } } } }
        Row(horizontalArrangement = Arrangement.spacedBy(22.dp)) {
            Box(Modifier.size(78.dp), Alignment.Center) { left() }
            Key({ put(0) }, "0", enabled) { Box(Modifier.size(78.dp).glass(CircleShape), Alignment.Center) { Txt("0", 30.sp) } }
            Box(Modifier.size(78.dp), Alignment.Center) { if (code.isEmpty()) right() else Key({ onChange(code.dropLast(1)) }, tr("Стереть")) { Ic(R.drawable.ic_back0, 28.dp) } }
        }
        Spacer(Modifier.weight(.3f))
    }
