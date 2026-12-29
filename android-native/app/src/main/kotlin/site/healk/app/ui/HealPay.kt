package site.healk.app

import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import site.healk.core.*

private val WHY = mapOf("inviter" to "За приглашение", "invitee" to "За регистрацию по приглашению", "adjust" to "Исправление HealKap")

@Composable private fun Info(title: String, vararg text: String, more: @Composable ColumnScope.() -> Unit = {}) = Block { Column(Modifier.fillMaxWidth().padding(16.dp), Arrangement.spacedBy(8.dp)) {
    Txt(title, 17.sp, weight = FontWeight.Bold); text.forEach { Txt(it, 14.5.sp, Muted) }; more()
} }

/** HealPay: всё о HealKoin, как coins.js на сайте. Функция выключена в панели: только рассказ о монетах. */
@Composable fun HealPayScreen() {
    val box = load("coins") { Hk.api.get("/app/coins") }
    Column(Modifier.fillMaxSize()) { Top("HealPay"); box.Show { s ->
        val on = s.bool("on"); val r = s.at("rules"); val n = s.at("invites"); val log = s.list("history")
        val at = rememberScrollState()
        Column(Modifier.fillMaxSize().underTop { at.value }.verticalScroll(at).padding(horizontal = 23.dp).padding(top = 6.dp), Arrangement.spacedBy(10.dp)) {
            if (on) {
                Block { Column(Modifier.padding(16.dp)) { Txt(tr("Ваш баланс"), 13.sp, Muted); Txt(s.text("balance"), 32.sp, weight = FontWeight.Bold) } }
                Info(tr("Пригласите друзей"), tr("Вам {1} HealKoin, другу {2}. Монеты придут через {3} ч после его регистрации, если HealKap не отклонит приглашение.", r.text("inviter"), r.text("invitee"), r.text("holdHours"))) {
                    val waiting = n.int("waiting") ?: 0; val paid = n.int("paid") ?: 0
                    if (waiting + paid > 0) { Txt(tr("Проверяется: {1}", waiting), 14.5.sp, Muted); Txt(tr("Начислено: {1}", paid), 14.5.sp, Muted) }
                    Btn(tr("Поделиться ссылкой"), Modifier.fillMaxWidth(), Kind.GLASS, height = 42.dp) { share("https://healk.site/?ref=" + s.text("code")) }
                }
                Txt(tr("Не больше {1} приглашений в сутки и {2} за 30 дней. Монеты не сгорают. Их нельзя купить, передать другому или вывести деньгами.", r.text("perDay"), r.text("perMonth")), 13.sp, Muted)
            } else Info(tr("HealKoin ещё не запущен"), tr("Монеты пока не начисляются."), tr("Когда всё заработает, здесь появятся баланс, приглашения и история."))
            Info(tr("Что такое HealKoin"), tr("Это бонусные монеты HealKap. Их нельзя купить, передать другому или вывести деньгами."))
            if (!on) Info(tr("Как получить монеты"), tr("Пригласите человека по личной ссылке. После проверки монеты получите и вы, и он."))
            Info(tr("На что потратить"), tr("Пока не на что: варианты ещё обсуждаются."))
            if (on) {
                Title(tr("История"))
                if (log.isEmpty()) Nothing(tr("Монет пока нет"), tr("Здесь появятся начисления"))
                else Block { log.forEachIndexed { i, x ->
                    val sum = x.int("amount") ?: 0
                    Row(Modifier.fillMaxWidth().padding(16.dp, 12.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) { Txt(WHY[x.text("kind")]?.let { tr(it) }.orEmpty(), 15.sp, weight = FontWeight.SemiBold); if (x.text("reason").isNotEmpty()) Txt(x.text("reason"), 13.sp, Muted); Txt(instant(x.str("at"))?.let { dayName(it.day()) }.orEmpty(), 13.sp, Muted) }
                        Txt((if (sum > 0) "+" else "−") + kotlin.math.abs(sum), 16.sp, if (sum > 0) Green else White, FontWeight.Bold)
                    }
                    if (i < log.lastIndex) Line()
                } }
            }
            Gap(112.dp)
        }
    } }
}
