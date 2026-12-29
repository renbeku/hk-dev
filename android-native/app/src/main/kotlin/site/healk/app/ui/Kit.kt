package site.healk.app

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import androidx.annotation.DrawableRes
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.FlowRowScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsBottomHeight
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.alpha
import kotlinx.coroutines.flow.drop
import androidx.compose.runtime.snapshotFlow
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.layout
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import site.healk.core.at
import site.healk.core.bool
import site.healk.core.str
import site.healk.core.text

/* HealKap Glass: docs/BUTTONS.md и docs/RULES.md, раздел 9. Одна тёмная тема, контурное стекло, теней нет. */
val Blue = Color(0xFF0D8AF7)
val RedBtn = Color(0xFFC51515)
val Red = Color(0xFFE70D0D)
val Green = Color(0xFF27EC43)
val White = Color.White
val Muted = Color(0xFF8D8D93)
val Dim = Color(0xFF6E6E73)
val Glass = Color(0xFF080809)
val Hair = Color(0x1FFFFFFF)
val Card = RoundedCornerShape(25.dp)
val Pill = RoundedCornerShape(50)
val Rim = Brush.linearGradient(0f to Color(0x80FFFFFF), .3f to Color(0x24FFFFFF), .7f to Color(0x1AFFFFFF), 1f to Color(0x66FFFFFF))
val Gold = Brush.sweepGradient(listOf(Color(0xFFFFEAA6), Color(0xFFE3A21F), Color(0xFFFFF3C6), Color(0xFFB5731A), Color(0xFFFFEAA6)))

fun Modifier.glass(shape: Shape = Card, fill: Color = Glass): Modifier = clip(shape).background(fill).border(BorderStroke(1.dp, Rim), shape)

/** Нажатие: элемент чуть тускнеет, без волны и без перелёта. */
fun Modifier.tap(enabled: Boolean = true, label: String? = null, role: Role = Role.Button, onClick: () -> Unit): Modifier = composed {
    val src = remember { MutableInteractionSource() }; val down by src.collectIsPressedAsState()
    val a by animateFloatAsState(if (down) .6f else 1f, label = "tap")
    alpha(a).clickable(src, null, enabled, null, role) { Hk.tick(); onClick() }.then(if (label != null) Modifier.semantics { contentDescription = label } else Modifier)
}

@Composable fun Txt(s: String, size: TextUnit = 15.sp, color: Color = White, weight: FontWeight = FontWeight.Normal, modifier: Modifier = Modifier, lines: Int = Int.MAX_VALUE, align: TextAlign = TextAlign.Start, italic: Boolean = false) =
    Text(if (s.endsWith(DEMO)) s.removeSuffix(DEMO) + tr(DEMO) else s, modifier, color = color, fontSize = size, lineHeight = size * 1.32f, letterSpacing = 0.sp, fontWeight = weight, fontStyle = if (italic) FontStyle.Italic else FontStyle.Normal, maxLines = lines, overflow = if (lines == 1 && s.endsWith(DEMO)) TextOverflow.MiddleEllipsis else TextOverflow.Ellipsis, textAlign = align)   // длинное имя сокращается в середине, метка «Демо» видна всегда

@Composable fun Ic(@DrawableRes id: Int, size: Dp = 22.dp, color: Color = White, desc: String? = null, modifier: Modifier = Modifier) = Icon(painterResource(id), desc, modifier.size(size), tint = color)

@Composable fun IconBtn(@DrawableRes id: Int, desc: String, size: Dp = 44.dp, color: Color = White, fill: Color = Glass, dot: Int = 0, dotColor: Color = Blue, enabled: Boolean = true, onClick: () -> Unit) = Box {
    Box(Modifier.size(size).alpha(if (enabled) 1f else .4f).tap(enabled, desc, onClick = onClick).glass(CircleShape, fill), Alignment.Center) { Ic(id, size * .48f, color) }
    if (dot > 0) Count(dot, Modifier.align(Alignment.TopEnd).offset(4.dp, (-3).dp), dotColor)
}

@Composable fun Count(n: Int, modifier: Modifier = Modifier, color: Color = Blue) = Box(modifier.heightIn(min = 19.dp).widthIn(min = 19.dp).clip(Pill).background(color).padding(horizontal = 5.dp), Alignment.Center) { Txt(if (n > 99) "99+" else "$n", 11.sp, weight = FontWeight.Bold) }

enum class Kind { BLUE, GLASS, RED }

@Composable fun Btn(text: String, modifier: Modifier = Modifier, kind: Kind = Kind.BLUE, busy: Boolean = false, enabled: Boolean = true, icon: Int? = null, height: Dp = 56.dp, onClick: () -> Unit) =
    Box(modifier.height(height).alpha(if (enabled) 1f else .45f).tap(enabled && !busy, onClick = onClick).glass(Pill, when (kind) { Kind.BLUE -> Blue; Kind.RED -> RedBtn; Kind.GLASS -> Glass }).padding(horizontal = 14.dp), Alignment.Center) {
        if (busy) Spin(20.dp) else Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            icon?.let { Ic(it, 19.dp) }; Txt(text, if (height < 50.dp) 14.sp else 16.5.sp, weight = FontWeight.SemiBold, lines = 1)
        }
    }

@Composable fun Link(text: String, modifier: Modifier = Modifier, color: Color = Blue, size: TextUnit = 14.5.sp, enabled: Boolean = true, onClick: () -> Unit) =
    Box(modifier.heightIn(min = 40.dp).tap(enabled, onClick = onClick).padding(horizontal = 10.dp), Alignment.Center) { Txt(text, size, if (enabled) color else Muted, FontWeight.Medium, align = TextAlign.Center) }

@Composable fun Spin(size: Dp = 26.dp) = CircularProgressIndicator(Modifier.size(size), White, 2.dp, Color.Transparent)

@Composable fun Switch(on: Boolean, enabled: Boolean = true) {
    val c by animateColorAsState(if (on) Green else Color(0xFF2C2C2E), label = "sw"); val x by animateDpAsState(if (on) 23.dp else 2.dp, label = "sw")
    Box(Modifier.alpha(if (enabled) 1f else .45f).size(64.dp, 28.dp).clip(Pill).background(c)) { Box(Modifier.offset(x, 2.dp).size(39.dp, 24.dp).clip(Pill).background(White)) }
}

/** Поле ввода внутри стеклянного блока: подпись сверху, значение снизу. */
@Composable fun Field(
    label: String, value: String, onChange: (String) -> Unit, hint: String = "", modifier: Modifier = Modifier, type: KeyboardType = KeyboardType.Text, secret: Boolean = false,
    action: ImeAction = ImeAction.Next, onDone: () -> Unit = {}, single: Boolean = true, minLines: Int = 1, error: String? = null, start: Int? = null, trailing: @Composable (() -> Unit)? = null,
) {
    var shown by remember { mutableStateOf(false) }; var focus by remember { mutableStateOf(false) }
    Row(modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = if (start == null) 11.dp else 13.5.dp), verticalAlignment = Alignment.CenterVertically) {
        if (start != null) { Ic(start, 21.dp, Color(0x99FFFFFF)); Spacer(Modifier.width(12.dp)) }
        Column(Modifier.weight(1f)) {
            if (label.isNotEmpty()) Txt(label, 13.sp, if (error != null) Red else if (focus) Blue else Muted, FontWeight.Medium, modifier = Modifier.padding(bottom = 3.dp))
            BasicTextField(value, onChange, Modifier.fillMaxWidth().onFocusChanged { focus = it.isFocused }.semantics { contentDescription = label.ifEmpty { hint } }, singleLine = single, minLines = minLines, textStyle = TextStyle(White, 15.sp, lineHeight = 21.sp, fontWeight = FontWeight.Medium), cursorBrush = SolidColor(Blue),
                visualTransformation = if (secret && !shown) PasswordVisualTransformation() else VisualTransformation.None,
                keyboardOptions = KeyboardOptions(keyboardType = type, imeAction = if (single) action else ImeAction.Default, autoCorrectEnabled = type == KeyboardType.Text && !secret), keyboardActions = KeyboardActions(onDone = { onDone() }, onGo = { onDone() }, onSend = { onDone() }, onSearch = { onDone() }),
                decorationBox = { inner -> Box { if (value.isEmpty()) Txt(hint, 15.sp, Dim, lines = if (single) 1 else 3); inner() } })
            if (error != null) Txt(error, 12.sp, Red, modifier = Modifier.padding(top = 4.dp))
        }
        if (secret) Box(Modifier.size(40.dp).tap(label = tr(if (shown) "Скрыть пароль" else "Показать пароль")) { shown = !shown }, Alignment.Center) { Ic(if (shown) R.drawable.ic_eye else R.drawable.ic_eyeoff, 21.dp) }
        trailing?.invoke()
    }
}

@Composable fun Line(start: Dp = 20.dp) = Box(Modifier.padding(start = start, end = 20.dp).fillMaxWidth().height(1.dp).background(Hair))
@Composable fun Gap(h: Dp) = Spacer(Modifier.height(h))
@Composable fun Block(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) = Column(modifier.fillMaxWidth().glass(), content = content)
@Composable fun Title(s: String) = Txt(s.uppercase(I18n.locale), 14.sp, Muted, FontWeight.Medium, Modifier.padding(start = 19.dp, top = 24.dp, bottom = 9.dp).semantics { heading() })

@Composable fun SetRow(icon: Int?, title: String, value: String = "", note: String = "", color: Color = White, last: Boolean = false, right: (@Composable () -> Unit)? = null, onClick: (() -> Unit)? = null) {
    Column((if (onClick != null) Modifier.tap(onClick = onClick) else Modifier).fillMaxWidth()) {
        Row(Modifier.heightIn(min = 57.dp).padding(start = if (icon != null) 15.dp else 20.dp, end = 20.dp, top = 8.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            if (icon != null) { Box(Modifier.size(40.dp).glass(CircleShape), Alignment.Center) { Ic(icon, 20.dp) }; Spacer(Modifier.width(12.dp)) }
            Column(Modifier.weight(1f)) { Txt(title, 15.sp, color, FontWeight.Medium); if (note.isNotEmpty()) Txt(note, 13.sp, Muted) }
            if (value.isNotEmpty()) Txt(value, 13.sp, Muted, modifier = Modifier.padding(start = 8.dp).widthIn(max = 160.dp), lines = 1)
            if (right != null) { Spacer(Modifier.width(10.dp)); right() } else if (onClick != null) Ic(R.drawable.ic_chev, 17.dp, White, modifier = Modifier.padding(start = 6.dp))
        }
        if (!last) Line(if (icon != null) 67.dp else 20.dp)
    }
}

@Composable fun SwitchRow(icon: Int?, title: String, note: String = "", on: Boolean, enabled: Boolean = true, last: Boolean = false, onChange: (Boolean) -> Unit) =
    Box(Modifier.toggleable(on, enabled, Role.Switch) { Hk.tick(); onChange(it) }) { SetRow(icon, title, note = note, last = last, right = { Switch(on, enabled) }) }

/* ---------- люди ---------- */

/** Имя врача на экране: «Dr Имя Фамилия». Каталог присылает «Фамилия Имя Отчество». */
/** Метка демо аккаунта в конце имени, короткое имя её не теряет. */
const val DEMO = " · Демо"
/** Демо пост или товар на языке приложения: в tr лежат все языки. Русское название остаётся в titleRu для поиска. */
fun JsonElement.inLang(): JsonElement = when (val t = at("tr")?.let { it.at(I18n.lang) }) { is JsonObject -> JsonObject(this as JsonObject + t + ("titleRu" to JsonPrimitive(text("title")))); is JsonPrimitive -> JsonObject(this as JsonObject + ("body" to t)); else -> this }
/** Мелкая строка: просмотры и лайки. */
@Composable fun Stats(views: Int, likes: Int, modifier: Modifier = Modifier) = Row(modifier, Arrangement.spacedBy(4.dp), Alignment.CenterVertically) { Ic(R.drawable.ic_eye, 14.dp, Muted); Txt("$views", 12.sp, Muted); Spacer(Modifier.width(6.dp)); Ic(R.drawable.ic_heart, 14.dp, Muted); Txt("$likes", 12.sp, Muted) }
fun docName(kind: String, name: String): String = if (kind != "doctor" || name.startsWith("Dr ")) name else name.removeSuffix(DEMO).trim().split(Regex("\\s+")).let { p -> "Dr " + if (p.size > 1) p[1] + " " + p[0] else p[0] } + if (name.endsWith(DEMO)) DEMO else ""
fun initials(name: String): String = name.removePrefix("Dr ").split(' ').map { w -> w.dropWhile { !it.isLetterOrDigit() } }.filter { it.isNotEmpty() }.take(2).joinToString("") { it.take(1).uppercase() }

@Composable fun Avatar(name: String, url: String?, size: Dp = 45.dp, ring: Boolean = false, online: Boolean = false) = Box(Modifier.size(size)) {
    val pad = if (ring) maxOf(2.dp, size * .035f) else 0.dp
    Box(Modifier.fillMaxSize().then(if (ring) Modifier.background(Gold, CircleShape).padding(pad) else Modifier).clip(CircleShape).background(Brush.verticalGradient(listOf(Color(0xFF5E5E63), Color(0xFF3A3A3D)))), Alignment.Center) {
        val src = Hk.url(url); var shown by remember(src) { mutableStateOf(false) }   // буквы видны, пока фото не пришло: сквозь прозрачное фото они бы просвечивали
        if (!shown) Txt(initials(name), (size.value * .34f).sp, weight = FontWeight.SemiBold, lines = 1)
        src?.let { AsyncImage(it, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop, onSuccess = { shown = true }) }
    }
    if (online) Box(Modifier.align(Alignment.BottomEnd).size(maxOf(11.dp, size * .2f)).clip(CircleShape).background(Color.Black).padding(2.dp).clip(CircleShape).background(Green))
}

/** Галочка у имени. У демо с Pro она только для вида: рядом всегда метка «Демо». */
fun kotlinx.serialization.json.JsonElement.ticked() = bool("verified") || bool("demo") && str("plan") == "pro"
@Composable fun Badge(verified: Boolean, plan: String, celebrity: Boolean, size: Dp = 18.dp) {
    val r = when { celebrity -> R.drawable.badge_media; !verified -> return; plan == "pro" -> R.drawable.badge_pro; plan == "light" -> R.drawable.badge_standard; else -> R.drawable.badge_free }
    Image(painterResource(r), tr("Подтверждённый специалист"), Modifier.padding(start = 5.dp).size(size))
}

/* ---------- страницы ---------- */

@Composable fun Top(title: String, back: Boolean = true, onBack: () -> Unit = { Nav.back() }, actions: @Composable RowScope.() -> Unit = {}) =
    Row(Modifier.fillMaxWidth().statusBarsPadding().padding(horizontal = 14.dp, vertical = 10.dp).heightIn(min = 44.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        if (back) IconBtn(R.drawable.ic_back, tr("Назад"), onClick = onBack)
        Txt(title, if (back) 21.sp else 26.sp, weight = FontWeight.Bold, lines = 1, align = if (back) TextAlign.Center else TextAlign.Start, modifier = Modifier.weight(1f).semantics { heading() })
        if (back) Box(Modifier.widthIn(min = 44.dp), Alignment.CenterEnd) { Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { actions() } } else actions()
    }

/** Верх экрана стоит на месте, список уходит под него и гаснет на последних 12 точках, как на сайте. Фон везде чёрный, поэтому хватает полоски поверх списка.
 *  [passed] сколько пикселей пролистано: у нетронутого списка первая строка остаётся чистой. */
fun Modifier.underTop(passed: () -> Int) = drawWithContent { drawContent(); val h = 12.dp.toPx(); val a = (passed() / h).coerceIn(0f, 1f); if (a > 0f) drawRect(Brush.verticalGradient(listOf(Color.Black, Color.Transparent), endY = h), size = Size(size.width, h), alpha = a) }
/** Список под неподвижным верхом. [fresh] поменялся (поиск, фильтр): показать начало. */
@Composable fun TopList(modifier: Modifier = Modifier, contentPadding: PaddingValues = PaddingValues(bottom = 130.dp), verticalArrangement: Arrangement.Vertical = Arrangement.Top, state: LazyListState = rememberLazyListState(), fresh: () -> Any? = { null }, content: LazyListScope.() -> Unit) {
    LaunchedEffect(state) { snapshotFlow(fresh).drop(1).collect { state.scrollToItem(0) } }
    LazyColumn(modifier.fillMaxWidth().underTop { if (state.firstVisibleItemIndex > 0) 999 else state.firstVisibleItemScrollOffset }, state, contentPadding, verticalArrangement = verticalArrangement, content = content)
}

@Composable fun Page(title: String, actions: @Composable RowScope.() -> Unit = {}, bottom: @Composable (ColumnScope.() -> Unit)? = null, onBack: () -> Unit = { Nav.back() }, content: @Composable ColumnScope.() -> Unit) =
    Column(Modifier.fillMaxSize().background(Color.Black).imePadding()) {
        Top(title, onBack = onBack, actions = actions)
        val at = rememberScrollState()
        Column(Modifier.weight(1f).underTop { at.value }.verticalScroll(at).padding(horizontal = 23.dp)) { content(); Gap(if (bottom == null) 112.dp else 24.dp); if (bottom == null) Spacer(Modifier.windowInsetsBottomHeight(WindowInsets.navigationBars)) }
        if (bottom != null) Column(Modifier.fillMaxWidth().padding(horizontal = 23.dp, vertical = 10.dp)) { bottom(); Spacer(Modifier.windowInsetsBottomHeight(WindowInsets.navigationBars)) }
    }

@Composable fun Empty(title: String, note: String = "", modifier: Modifier = Modifier, action: String? = null, onAction: () -> Unit = {}) =
    Column(modifier.fillMaxWidth().padding(horizontal = 40.dp, vertical = 48.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Txt(title, 15.sp, weight = FontWeight.SemiBold, align = TextAlign.Center); if (note.isNotEmpty()) { Gap(5.dp); Txt(note, 13.sp, Muted, align = TextAlign.Center) }
        if (action != null) { Gap(18.dp); Small(action, onClick = onAction) }
    }

class Loaded<T>(val value: T?, val error: String?, val reload: () -> Unit)

/** Данные экрана: сначала прежние из памяти, потом свежие с сервера. */
@Composable fun <T : Any> load(key: String, every: Long = 0, fetch: suspend () -> T): Loaded<T> {
    var v by remember(key) { mutableStateOf(Cache.get<T>(key)) }; var err by remember(key) { mutableStateOf<String?>(null) }; var n by remember(key) { mutableIntStateOf(0) }
    LaunchedEffect(key, n) {
        while (true) {
            try { v = fetch().also { Cache.put(key, it) }; err = null } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (e: Exception) { err = errText(e) }
            if (every == 0L) break
            kotlinx.coroutines.delay(every)
        }
    }
    return Loaded(v, err) { n++ }
}

@Composable fun <T : Any> Loaded<T>.Show(content: @Composable (T) -> Unit) = when {
    value != null -> content(value)
    error != null -> Empty(tr("Не удалось загрузить"), error, action = tr("Повторить"), onAction = reload)
    else -> Box(Modifier.fillMaxWidth().padding(60.dp), Alignment.Center) { Spin() }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable fun Sheet(onClose: () -> Unit, content: @Composable ColumnScope.() -> Unit) =
    ModalBottomSheet(onClose, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), shape = RoundedCornerShape(topStart = 34.dp, topEnd = 34.dp), containerColor = Color(0xFF101012), contentColor = White, tonalElevation = 0.dp, scrimColor = Color(0x99000000),
        dragHandle = { Box(Modifier.padding(top = 10.dp, bottom = 8.dp).size(38.dp, 5.dp).clip(Pill).background(Color(0x59FFFFFF))) }) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 18.dp).imePadding(), content = content)
    }

/** Вопрос перед важным действием. */
@Composable fun Ask(title: String, note: String = "", yes: String, danger: Boolean = false, no: String = tr("Отмена"), onNo: () -> Unit, onYes: () -> Unit) = Sheet(onNo) {
    Txt(title, 19.sp, weight = FontWeight.Bold, align = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(top = 6.dp))
    if (note.isNotEmpty()) Txt(note, 14.5.sp, Muted, align = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(top = 8.dp))
    Gap(18.dp); Btn(yes, Modifier.fillMaxWidth(), if (danger) Kind.RED else Kind.BLUE) { onNo(); onYes() }; Gap(9.dp); Btn(no, Modifier.fillMaxWidth(), Kind.GLASS, onClick = onNo)
}

@Composable fun Chips(all: List<Pair<String, String>>, now: String, pad: PaddingValues = PaddingValues(horizontal = 14.dp), onPick: (String) -> Unit) =
    androidx.compose.foundation.lazy.LazyRow(contentPadding = pad, horizontalArrangement = Arrangement.spacedBy(7.dp)) {
        items(all.size) { i -> val (k, t) = all[i]; val on = k == now
            Box(Modifier.height(32.dp).tap { onPick(k) }.clip(Pill).background(Color(0xFF0C0C0D)).then(if (on) Modifier.border(1.5.dp, Blue, Pill) else Modifier).padding(horizontal = 13.dp), Alignment.Center) { Txt(t, 14.sp, if (on) White else Color(0xFFD9D9D9), if (on) FontWeight.Bold else FontWeight.Medium, lines = 1) } }
    }

@Composable fun Tabs(all: List<String>, now: Int, modifier: Modifier = Modifier, onPick: (Int) -> Unit) = Row(modifier.fillMaxWidth().height(44.dp).glass(Pill).padding(4.dp)) {
    all.forEachIndexed { i, t -> Box(Modifier.weight(1f).fillMaxSize().tap { onPick(i) }.clip(Pill).then(if (i == now) Modifier.border(1.5.dp, Blue, Pill) else Modifier).padding(horizontal = 4.dp), Alignment.Center) { Txt(t, 15.sp, if (i == now) White else Color(0xFF9E9E9E), if (i == now) FontWeight.SemiBold else FontWeight.Medium, lines = 1) } }
}

@Composable fun Stars(n: Int, size: Dp = 16.dp, onPick: ((Int) -> Unit)? = null) = Row(horizontalArrangement = Arrangement.spacedBy(size * .2f)) {
    for (i in 1..5) Ic(R.drawable.ic_star, size, if (i <= n) White else Color(0xFF3A3A3D), modifier = if (onPick != null) Modifier.tap(label = "$i") { onPick(i) } else Modifier)
}

/** Вкладки страницы врача: ряд с тонкими чертами между ними, выбранная жирная. */
@Composable fun PageTabs(all: List<Pair<String, String>>, now: String, modifier: Modifier = Modifier, onPick: (String) -> Unit) = Row(modifier.fillMaxWidth().height(44.dp).glass(Pill).padding(4.dp), verticalAlignment = Alignment.CenterVertically) {
    all.forEachIndexed { i, (k, t) -> if (i > 0) Box(Modifier.size(1.dp, 20.dp).background(Hair)); Box(Modifier.weight(1f).fillMaxSize().tap { onPick(k) }, Alignment.Center) { Txt(t, 15.sp, if (k == now) White else Color(0xFFD1D1D1), if (k == now) FontWeight.Bold else FontWeight.Medium, lines = 1) } }
}

/** Поле, значение которого человек не печатает: город, специальность, длительность приёма. */
@Composable fun ReadField(label: String, value: String, dim: Boolean = false, onClick: (() -> Unit)? = null) = Row((if (onClick != null) Modifier.tap(onClick = onClick) else Modifier).fillMaxWidth().padding(horizontal = 20.dp, vertical = 11.dp), verticalAlignment = Alignment.CenterVertically) {
    Column(Modifier.weight(1f)) { Txt(label, 13.sp, Muted, FontWeight.Medium, Modifier.padding(bottom = 3.dp)); Txt(value, 15.sp, if (dim) Dim else White, FontWeight.Medium) }
}
@Composable fun PickField(label: String, value: String, all: List<Pair<String, String>>, hint: String = "", onPick: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }; ReadField(label, all.find { it.first == value }?.second ?: value.ifEmpty { hint }) { open = true }
    if (open) Sheet({ open = false }) { Title(label); Column(Modifier.scroll()) { Block { all.forEachIndexed { i, (k, t) -> SetRow(null, t, last = i == all.lastIndex, right = { if (k == value) Ic(R.drawable.ic_check1, 18.dp, Blue) }) { onPick(k); open = false } } } } }
}

/** Небольшая кнопка в карточке: синяя или красная надпись в стеклянной капсуле. */
@Composable fun Small(text: String, modifier: Modifier = Modifier, color: Color = Blue, enabled: Boolean = true, onClick: () -> Unit) =
    Box(modifier.heightIn(min = 40.dp).alpha(if (enabled) 1f else .45f).tap(enabled, onClick = onClick).glass(Pill).padding(horizontal = 18.dp, vertical = 9.dp), Alignment.Center) { Txt(text, 14.sp, color, FontWeight.Medium, align = TextAlign.Center, lines = 2) }

/** Кнопки одна за другой: не поместились в строку, переходят на следующую. */
@OptIn(ExperimentalLayoutApi::class)
@Composable fun Flow(modifier: Modifier = Modifier, content: @Composable FlowRowScope.() -> Unit) = FlowRow(modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Arrangement.spacedBy(8.dp), content = content)

/** Состояние записи, заказа, товара. */
@Composable fun Mark(text: String, color: Color) = Box(Modifier.clip(Pill).border(1.dp, color, Pill).padding(horizontal = 10.dp, vertical = 3.dp)) { Txt(text, 12.sp, color, FontWeight.SemiBold, lines = 1) }

/** Нет данных: карточка, как на сайте. */
@Composable fun Nothing(title: String, note: String = "", action: String? = null, onAction: () -> Unit = {}) = Block { Column(Modifier.fillMaxWidth().padding(22.dp, 26.dp), horizontalAlignment = Alignment.CenterHorizontally) {
    Txt(title, 15.sp, weight = FontWeight.Medium, align = TextAlign.Center); if (note.isNotEmpty()) Txt(note, 13.sp, Muted, align = TextAlign.Center, modifier = Modifier.padding(top = 5.dp))
    if (action != null) { Gap(15.dp); Small(action, onClick = onAction) }
} }

/** Кнопка выбора: у выбранной синяя обводка. */
fun Modifier.pick(on: Boolean, shape: Shape): Modifier = if (on) clip(shape).background(Color(0x290D8AF7)).border(1.5.dp, Blue, shape) else glass(shape)
fun Modifier.scroll(): Modifier = composed { verticalScroll(rememberScrollState()) }
/** Растянуть за отступы родителя, до краёв экрана. */
fun Modifier.wide(by: Dp = 12.dp): Modifier = layout { m, c -> val pad = by.roundToPx(); val w = c.maxWidth + pad * 2; val p = m.measure(c.copy(minWidth = w, maxWidth = w)); layout(c.maxWidth, p.height) { p.place(-pad, 0) } }
