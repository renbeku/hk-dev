package site.healk.app

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonPrimitive
import site.healk.core.J
import site.healk.core.at
import site.healk.core.list
import site.healk.core.text

/** «Условия использования» и «Политика конфиденциальности» из legal.js той же редакции. */
object Legal {
    private val all by lazy { Hk.ctx.assets.open("legal.json").use { J.parseToJsonElement(it.readBytes().decodeToString()) } }
    val version get() = all.text("VERSION")
    val date get() = all.at("DATE").text(I18n.lang)
    fun doc(kind: String) = all.at("DOCS").at(kind).at(I18n.lang)
}

@Composable fun LegalView(kind: String, onBack: () -> Unit) = Column(Modifier.fillMaxSize().background(Color.Black)) {
    val d = Legal.doc(kind)
    Row(Modifier.statusBarsPadding().padding(12.dp, 8.dp), verticalAlignment = Alignment.CenterVertically) { IconBtn(R.drawable.ic_back, tr("Назад"), onClick = onBack); Txt(d.text("t"), 19.sp, weight = FontWeight.Bold, lines = 1, modifier = Modifier.padding(start = 14.dp)) }
    LazyColumn(Modifier.fillMaxSize().navigationBarsPadding(), contentPadding = PaddingValues(20.dp, 8.dp, 20.dp, 40.dp)) {
        item { Txt(Legal.date, 13.sp, Muted) }
        d.list("s").forEach { s -> val (h, ps) = s.jsonArray.let { it[0].jsonPrimitive.content to it[1].jsonArray }
            item { Txt(h, 17.sp, weight = FontWeight.SemiBold, modifier = Modifier.fillMaxWidth().padding(top = 22.dp, bottom = 6.dp)) }
            items(ps.size) { Txt((ps[it] as JsonPrimitive).content, 14.5.sp, Color(0xFFD0D0D4), modifier = Modifier.padding(bottom = 8.dp)) }
        }
    }
}
