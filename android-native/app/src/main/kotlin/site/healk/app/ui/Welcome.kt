package site.healk.app

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.Easing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.GraphicsLayerScope
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.imageResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** Первый экран, как на сайте: сердце, «Пациент» или «Врач», в меню вход для медцентров и документы. */
@Composable fun Welcome(onLang: () -> Unit, onDoc: (String) -> Unit, onRole: (String) -> Unit) {
    var menu by remember { mutableStateOf(false) }
    androidx.activity.compose.BackHandler(menu) { menu = false }
    Box(Modifier.fillMaxSize().background(Color.Black)) {
        // Растёт только середина с сердцем: на невысоком экране вместе с крупным шрифтом прокручивается всё.
        BoxWithConstraints(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding()) { val tall = maxHeight
            Column(Modifier.fillMaxSize().scroll().heightIn(min = tall).padding(20.dp, 24.dp, 20.dp, 14.dp)) {
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                    Ic(R.drawable.logo, 0.dp, desc = "HealKap", modifier = Modifier.size(128.dp, 31.dp)); Spacer(Modifier.weight(1f)); LangPill(onLang)
                    Box(Modifier.size(40.dp).tap(label = tr("Меню")) { menu = !menu }.glass(CircleShape), Alignment.Center) { Ic(R.drawable.ic_more, 20.dp) }
                }
                Box(Modifier.weight(1f).fillMaxWidth().padding(vertical = 20.dp), Alignment.Center) { Heart(Modifier.width(minOf(270.dp, tall * .32f)).aspectRatio(720f / 627f)) }
                Txt(tr("Добро пожаловать"), 32.sp, weight = FontWeight.Bold); Txt(tr("Выберите, как вы войдёте"), 15.sp, Muted, modifier = Modifier.padding(top = 6.dp, bottom = 20.dp))
                Row(Modifier.height(IntrinsicSize.Max), Arrangement.spacedBy(12.dp)) {
                    Tile(R.drawable.ic_person, tr("Пациент"), tr("Записаться к врачу")) { onRole("patient") }; Tile(R.drawable.ic_steth, tr("Врач"), tr("Принимать пациентов")) { onRole("doctor") }
                }
            }
        }
        if (menu) Box(Modifier.fillMaxSize().tap(label = tr("Закрыть")) { menu = false }.statusBarsPadding().padding(top = 74.dp, end = 20.dp), Alignment.TopEnd) {
            Column(Modifier.width(286.dp).clip(RoundedCornerShape(22.dp)).background(Color(0xFF161618)).border(1.dp, Color(0x29FFFFFF), RoundedCornerShape(22.dp))) {
                Row(Modifier.fillMaxWidth().tap { menu = false; link("https://healk.site/clinic/") }.padding(16.dp, 14.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                    Ic(R.drawable.ic_clinic, 26.dp, Blue); Column { Txt(tr("Вход для медцентров"), 16.sp, weight = FontWeight.Medium); Txt(tr("Также для аптек и лабораторий"), 13.sp, Color(0xFF9E9E9E)) } }
                listOf("terms" to "Условия использования", "privacy" to "Политика конфиденциальности").forEach { (k, t) -> Box(Modifier.fillMaxWidth().height(1.dp).background(Hair)); Txt(tr(t), 16.sp, weight = FontWeight.Medium, modifier = Modifier.fillMaxWidth().tap { menu = false; onDoc(k) }.padding(16.dp, 14.dp)) }
            }
        }
    }
}

@Composable private fun RowScope.Tile(icon: Int, title: String, note: String, onClick: () -> Unit) = Column(Modifier.weight(1f).fillMaxHeight().tap(onClick = onClick).glass(RoundedCornerShape(26.dp)).padding(16.dp, 18.dp)) {
    Box(Modifier.size(48.dp).clip(CircleShape).background(Color(0x290D8AF7)), Alignment.Center) { Ic(icon, 26.dp, White) }; Gap(16.dp)
    Txt(title, 18.sp, weight = FontWeight.SemiBold); Txt(note, 13.5.sp, Color(0xFF9E9E9E), modifier = Modifier.padding(top = 3.dp))
}

@Composable fun LangPill(onClick: () -> Unit) = Row(Modifier.height(40.dp).tap(onClick = onClick).glass(Pill).padding(horizontal = 14.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) { Ic(R.drawable.ic_globe, 17.dp); Txt(I18n.LANGS.first { it.first == I18n.lang }.second, 15.sp, weight = FontWeight.Medium) }

@OptIn(ExperimentalLayoutApi::class)
@Composable fun Papers(onDoc: (String) -> Unit) = FlowRow(Modifier.fillMaxWidth(), Arrangement.Center) { Link(tr("Условия использования"), size = 12.sp) { onDoc("terms") }; Link(tr("Политика конфиденциальности"), size = 12.sp) { onDoc("privacy") } }

/** Код из письма: шесть кружков, под ними одно настоящее поле. Поэтому код вставляется целиком. */
@Composable fun Digits(code: String, label: String, onChange: (String) -> Unit) {
    val focus = remember { FocusRequester() }; LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
    BasicTextField(code, { v -> v.filter(Char::isDigit).take(6).let { if (it != code) onChange(it) } }, Modifier.fillMaxWidth().focusRequester(focus).semantics { contentDescription = label }, singleLine = true, textStyle = TextStyle(Color.Transparent), cursorBrush = SolidColor(Color.Transparent),
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), decorationBox = { inner -> Box {
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp)) { repeat(6) { i -> Box(Modifier.weight(1f).aspectRatio(1f).pick(i == code.length, CircleShape), Alignment.Center) { Txt(code.getOrNull(i)?.toString().orEmpty(), 24.sp, weight = FontWeight.SemiBold, align = TextAlign.Center) } } }
            Box(Modifier.size(1.dp)) { inner() }
        } })
}

val CITIES = listOf("Yerevan", "Gyumri", "Vanadzor", "Vagharshapat", "Abovyan", "Kapan", "Hrazdan", "Armavir", "Gavar", "Artik", "Charentsavan", "Sevan", "Masis", "Artashat", "Ijevan", "Goris", "Ashtarak", "Dilijan", "Jermuk")

/* ---------- сердце: те же картинки и те же кадры, что в src/responsive.css (hbTop, hbLow, hbRun) ---------- */

private class Frame(val at: Float, val x: Float, val y: Float, val turn: Float = 0f, val ease: Easing = LinearEasing)
private val In = CubicBezierEasing(.42f, 0f, 1f, 1f); private val InOut = CubicBezierEasing(.42f, 0f, .58f, 1f); private val Up = CubicBezierEasing(.2f, .7f, .3f, 1f); private val Down = CubicBezierEasing(.3f, .6f, .4f, 1f)
private val TOP = listOf(Frame(0f, 1f, 1f, ease = In), Frame(.07f, .978f, .965f, ease = Up), Frame(.15f, 1.075f, 1.105f, ease = InOut), Frame(.28f, .996f, .99f, ease = Down), Frame(.37f, 1.03f, 1.045f, ease = InOut), Frame(.56f, 1f, 1f), Frame(1f, 1f, 1f))
private val LOW = listOf(Frame(0f, 1f, 1f, ease = In), Frame(.09f, .982f, .95f, -.6f, Up), Frame(.18f, 1.06f, 1.05f, 1.1f, InOut), Frame(.31f, .997f, .988f, ease = Down), Frame(.4f, 1.022f, 1.022f, .4f, InOut), Frame(.6f, 1f, 1f), Frame(1f, 1f, 1f))
private val RUN = listOf(Frame(0f, 0f, .437f, 0f), Frame(.03f, .0796f, .437f, 1f), Frame(.13f, .345f, .437f, 1f), Frame(.18f, .418f, .235f, 1f), Frame(.27f, .515f, .62f, 1f), Frame(.32f, .6f, .437f, 1f), Frame(.44f, .92f, .437f, 1f), Frame(.47f, 1f, .437f, 0f), Frame(1f, 1f, .437f, 0f))
private fun List<Frame>.at(t: Float): Frame { val i = indexOfLast { it.at <= t }.coerceIn(0, size - 2); val a = this[i]; val b = this[i + 1]; val k = a.ease.transform(((t - a.at) / (b.at - a.at)).coerceIn(0f, 1f)); return Frame(t, a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k, a.turn + (b.turn - a.turn) * k) }
private fun GraphicsLayerScope.beat(f: Frame) { scaleX = f.x; scaleY = f.y; rotationZ = f.turn; transformOrigin = TransformOrigin(.5f, .437f) }

@Composable fun Heart(modifier: Modifier) {
    val t by rememberInfiniteTransition("heart").animateFloat(0f, 1f, infiniteRepeatable(tween(1000, easing = LinearEasing), RepeatMode.Restart), "beat")
    val live = painterResource(R.drawable.heart_live); val line = ImageBitmap.imageResource(R.drawable.heart_line)
    Box(modifier) {
        Image(live, null, Modifier.fillMaxSize().graphicsLayer { beat(LOW.at(t)) })
        Image(live, null, Modifier.fillMaxSize().graphicsLayer { beat(TOP.at(t)); compositingStrategy = CompositingStrategy.Offscreen }.drawWithContent { drawContent(); drawRect(Brush.verticalGradient(.38f to Color.Black, .47f to Color.Transparent), blendMode = BlendMode.DstIn) })
        Box(Modifier.fillMaxSize().graphicsLayer { beat(LOW.at(t)); compositingStrategy = CompositingStrategy.Offscreen }.drawBehind {
            val r = size.width * .09f
            listOf(1f, .6f, .38f, .2f).forEachIndexed { i, a -> val f = RUN.at((t - .022f * i + 1f) % 1f); val c = Offset(f.x * size.width, f.y * size.height)
                if (f.turn > 0f) drawCircle(Brush.radialGradient(0f to White, .38f to Color(0xD996D7FF), 1f to Color(0x005AB4FF), center = c, radius = r), r, c, alpha = a * f.turn) }
            drawImage(line, dstSize = androidx.compose.ui.unit.IntSize(size.width.toInt(), size.height.toInt()), blendMode = BlendMode.DstIn)
        })
    }
}
