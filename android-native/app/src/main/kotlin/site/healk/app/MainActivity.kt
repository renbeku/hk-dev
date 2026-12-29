package site.healk.app

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.os.Build
import android.os.Bundle
import android.view.MotionEvent
import android.view.WindowManager
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.SystemBarStyle
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.delay
import site.healk.core.int
import site.healk.core.str

/** Размеры как на сайте: он рисует экран шириной 439 точек и ужимает его под телефон (src/figma.css, rem). Окна и шторки берут ту же плотность. */
private const val DESIGN = 439f

class MainActivity : FragmentActivity() {
    override fun attachBaseContext(base: Context) {
        super.attachBaseContext(base)
        val c = base.resources.configuration; val k = (c.smallestScreenWidthDp / DESIGN).coerceIn(.7f, 1f)
        applyOverrideConfiguration(Configuration().apply { fontScale = 0f; densityDpi = (c.densityDpi * k).toInt() })
    }

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        val dark = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT); enableEdgeToEdge(dark, dark)
        // Переписка и документы не попадают в снимок приложения в списке недавних.
        if (Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(false)
        handle(intent)
        setContent { Root() }
    }

    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); handle(intent) }

    private fun handle(i: Intent?) {
        i?.getStringExtra("open")?.let { if (Hk.stage != Hk.Stage.AUTH) { if (it == "call") Hk.go { Calls.check() } else Nav.open(it) }; i.removeExtra("open") }
        if (i?.getBooleanExtra("answer", false) == true) { Calls.answerSoon = true; i.removeExtra("answer"); Hk.go { Calls.check() } }
        // Звонок виден поверх заблокированного телефона, само приложение нет.
        val call = i?.getBooleanExtra("ring", false) == true; if (Build.VERSION.SDK_INT >= 27) { setShowWhenLocked(call); setTurnScreenOn(call) } else if (call) @Suppress("DEPRECATION") window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
        if (call) { i?.removeExtra("ring"); Hk.go { Calls.check() } }
    }

    override fun dispatchTouchEvent(ev: MotionEvent): Boolean { Lock.touch(); return super.dispatchTouchEvent(ev) }
}

@Composable fun Root() = MaterialTheme(darkColorScheme(primary = Blue, background = Color.Black, surface = Color.Black, onSurface = White)) {
    Column(Modifier.fillMaxSize().background(Color.Black)) { UpdateBar(); Box(Modifier.fillMaxWidth().weight(1f).then(if (updateBar) Modifier.consumeWindowInsets(WindowInsets.statusBars) else Modifier)) {
        LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { Lock.tick() }
        LaunchedEffect(Unit) { while (true) { delay(5000); Lock.tick() } }
        when (Hk.stage) {
            Hk.Stage.AUTH -> AuthScreen()
            Hk.Stage.NEW_PASS -> NewPassScreen { Lock.open() }
            Hk.Stage.LOCKED -> LockScreen()
            Hk.Stage.OPEN -> Shell()
        }
        if (Hk.stage != Hk.Stage.AUTH) CallLayer()
        CropLayer(); Toast(Modifier.align(Alignment.TopCenter)); UpdateLayer()
    } }
}

@Composable private fun Toast(modifier: Modifier) {
    val t = Hk.toast ?: return
    LaunchedEffect(t) { delay(3200); if (Hk.toast == t) Hk.toast = null }
    Box(modifier.zIndex(9f).statusBarsPadding().padding(horizontal = 20.dp, vertical = 10.dp).glass(RoundedCornerShape(22.dp), Color(0xF2161618)).padding(horizontal = 18.dp, vertical = 12.dp)) { Txt(t.first, 14.5.sp, weight = FontWeight.Medium, align = TextAlign.Center) }
}

/** Пять вкладок и страницы поверх них. */
@Composable private fun Shell() {
    val owner = LocalLifecycleOwner.current; val list by Hk.chats.list.collectAsState(); val keep = rememberSaveableStateHolder()
    // Пока приложение на экране: список чатов и число уведомлений. В фоне не опрашивается ничего.
    LaunchedEffect(owner) { owner.lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
        while (true) { runCatching { Hk.chats.refresh(); Hk.chats.flush(); Hk.unreadNotes = Hk.api.get("/app/notifications/count").int("unread") ?: 0 }; delay(20_000) }
    } }
    LaunchedEffect(owner) { owner.lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) { while (true) { runCatching { Calls.check() }; delay(4000) } } }
    // Решение по анкете приходит, пока приложение свёрнуто: вернулся и видит его сразу.
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { if (Access.why != null) Hk.go { Hk.refresh() }; Hk.go { Hk.api.get("/public/config").let { paceRows(it.int("rowSpeed")); Hk.pref("row_speed", it.str("rowSpeed")) } } }
    // Ушли на другую страницу или вкладку: клавиатура прошлой закрывается.
    val focus = LocalFocusManager.current; LaunchedEffect(Nav.tab, Nav.stack.toList()) { focus.clearFocus() }
    AskNotifications(); LinkLayer(); ConfirmLayer(); AccessLayer()
    Box(Modifier.fillMaxSize()) {
        // Пока поверх открыта страница, вкладки под ней не видны и для чтения с экрана.
        Box(if (Nav.stack.isEmpty()) Modifier.fillMaxSize() else Modifier.fillMaxSize().clearAndSetSemantics { }) {
        keep.SaveableStateProvider("tab" + Nav.tab) { when (Nav.tab) { 0 -> FeedScreen(); 1 -> SearchScreen(); 2 -> MarketScreen(); 3 -> ChatsScreen(); else -> SettingsScreen() } }
        BackHandler(Nav.tab != 0) { Nav.tab(0) }
        }
        AnimatedContent(Nav.stack.toList(), Modifier.fillMaxSize(), transitionSpec = {
            val fwd = targetState.size >= initialState.size
            (if (fwd) slideInHorizontally(tween(260)) { it / 3 } + fadeIn(tween(200)) togetherWith fadeOut(tween(200)) else fadeIn(tween(160)) togetherWith slideOutHorizontally(tween(240)) { it / 3 } + fadeOut(tween(200))).apply { targetContentZIndex = targetState.size.toFloat() }
        }, contentKey = { it.size to it.lastOrNull() }, label = "pages") { st ->
            val r = st.lastOrNull()
            if (r != null) Box(Modifier.fillMaxSize().background(Color.Black).pointerInput(Unit) { }) { key(r) { keep.SaveableStateProvider("${st.size} $r") { Screen(r) } } } else Box(Modifier)
        }
        // Панель, как на сайте, остаётся и на страницах. Её нет там, где внизу своя кнопка или строка ввода.
        val page = Nav.stack.lastOrNull(); val here = if (page is Route.Person) -1 else Nav.tab
        if (page == null || page.withBar()) Row(Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(horizontal = 26.dp, vertical = 14.dp).fillMaxWidth().height(74.dp).glass(RoundedCornerShape(50), Color(0xF20B0B0C)).padding(horizontal = 9.dp), Arrangement.SpaceBetween, Alignment.CenterVertically) {
            val unread = (list?.sumOf { it.unread } ?: 0) + Hk.unreadNotes   // сообщения и уведомления вместе, как на сайте
            listOf(R.drawable.ic_nav_menu to tr("Лента"), R.drawable.ic_nav_search to tr("Поиск"), R.drawable.ic_nav_grid to tr("HealMarket"), R.drawable.ic_nav_chat to tr("Сообщения"), R.drawable.ic_nav_user to tr("Профиль и настройки")).forEachIndexed { i, (ic, t) ->
                Box(Modifier.size(70.dp, 58.dp).tap(label = t) { Nav.tab(i) }, Alignment.Center) { Ic(ic, 34.dp, if (here == i) Blue else White); if (i == 3 && unread > 0) Count(unread, Modifier.align(Alignment.TopEnd).offset((-9).dp, 5.dp), Red) }
            }
        }
        BackHandler(Nav.stack.isNotEmpty()) { Nav.back() }
    }
}

@Composable private fun Screen(r: Route) = when (r) {
    is Route.Person -> PersonScreen(r.id); is Route.Post -> PostScreen(r.id); is Route.Room -> RoomScreen(r.id); is Route.PeerInfo -> PeerScreen(r.id); is Route.Product -> ProductScreen(r.id)
    is Route.Legal -> LegalView(r.kind) { Nav.back() }; is Route.Review -> ReviewScreen(r); is Route.Results -> ResultsScreen(r.appt); is Route.Photo -> PhotoScreen(r)
    is Route.PostForm -> PostFormScreen(r.post); Route.MyPage -> MyPageScreen(); Route.Schedule -> ScheduleScreen(); Route.Diplomas -> DiplomasScreen(); Route.MyPosts -> MyPostsScreen(); Route.Sales -> SalesScreen(); Route.Subscription -> SubscriptionScreen()
    Route.Hk -> HealKapScreen(); Route.Notes -> NotesScreen(); Route.Appts -> ApptsScreen(); Route.Docs -> DocsScreen(); Route.Favs -> FavsScreen(); Route.Orders -> OrdersScreen(); Route.HealPay -> HealPayScreen(); Route.Cart -> CartScreen(); Route.Edit -> EditScreen(); Route.DoctorForm -> DoctorFormScreen()
    Route.Security -> SecurityScreen(); Route.Encryption -> EncryptionScreen(); Route.Privacy -> PrivacyScreen(); Route.Devices -> DevicesScreen(); Route.PushPrefs -> PushPrefsScreen(); Route.Language -> Page(tr("Язык")) { Gap(6.dp); LangList() }
}

/** Разрешение на уведомления спрашиваем один раз, когда человек уже вошёл. */
@Composable private fun AskNotifications() {
    val ask = permission(Manifest.permission.POST_NOTIFICATIONS) { }
    LaunchedEffect(Unit) { if (Build.VERSION.SDK_INT >= 33 && Hk.pref("asked_push") == null) { Hk.pref("asked_push", "1"); delay(1500); ask() } }
}
