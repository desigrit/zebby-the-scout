package com.desigrit.zebby.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.desigrit.zebby.R
import java.util.Locale

/** Match whole employer names only. A job host is often a shared hiring platform. */
private val corporateSuffix = Regex("""(?:[,\s]+(?:incorporated|inc|corporation|corp|llc|ltd|limited|plc|pbc)\.?)+$""")
private val marks = mapOf(
    "adobe" to R.drawable.employer_adobe,
    "airbnb" to R.drawable.employer_airbnb,
    "airtable" to R.drawable.employer_airtable,
    "anthropic" to R.drawable.employer_anthropic,
    "apple" to R.drawable.employer_apple,
    "asana" to R.drawable.employer_asana,
    "atlassian" to R.drawable.employer_atlassian,
    "aws" to R.drawable.employer_aws,
    "cloudflare" to R.drawable.employer_cloudflare,
    "datadog" to R.drawable.employer_datadog,
    "discord" to R.drawable.employer_discord,
    "dropbox" to R.drawable.employer_dropbox,
    "figma" to R.drawable.employer_figma,
    "framer" to R.drawable.employer_framer,
    "github" to R.drawable.employer_github,
    "gitlab" to R.drawable.employer_gitlab,
    "google" to R.drawable.employer_google,
    "intercom" to R.drawable.employer_intercom,
    "linear" to R.drawable.employer_linear,
    "linkedin" to R.drawable.employer_linkedin,
    "loom" to R.drawable.employer_loom,
    "meta" to R.drawable.employer_meta,
    "microsoft" to R.drawable.employer_microsoft,
    "miro" to R.drawable.employer_miro,
    "netflix" to R.drawable.employer_netflix,
    "notion" to R.drawable.employer_notion,
    "nvidia" to R.drawable.employer_nvidia,
    "openai" to R.drawable.employer_openai,
    "pinterest" to R.drawable.employer_pinterest,
    "reddit" to R.drawable.employer_reddit,
    "salesforce" to R.drawable.employer_salesforce,
    "shopify" to R.drawable.employer_shopify,
    "slack" to R.drawable.employer_slack,
    "spotify" to R.drawable.employer_spotify,
    "twilio" to R.drawable.employer_twilio,
    "twitch" to R.drawable.employer_twitch,
    "vercel" to R.drawable.employer_vercel,
    "zoom" to R.drawable.employer_zoom,
    "amazon web services" to R.drawable.employer_aws,
    "meta platforms" to R.drawable.employer_meta,
    "notion labs" to R.drawable.employer_notion,
    "twitch interactive" to R.drawable.employer_twitch,
    "zoom video communications" to R.drawable.employer_zoom
)
private val monochrome = setOf("apple","github","vercel","linear","anthropic","openai","framer","notion","aws").mapNotNull(marks::get).toSet()

internal fun employerIcon(company: String): Int? =
    marks[company.trim().lowercase(Locale.ROOT).replace(corporateSuffix, "")]

@Composable internal fun EmployerMark(company: String) {
    val logo = remember(company) { employerIcon(company) }
    val frame = Modifier.size(17.dp)
    if (logo != null) {
        val contrast = logo in monochrome && MaterialTheme.colorScheme.surface.luminance() < 0.5f
        Image(painterResource(logo), null,
            if (contrast) frame.background(Color.White, RoundedCornerShape(4.dp)).padding(2.dp) else frame)
    } else {
        val initial = remember(company) {
            val name = company.trim()
            if (name.isBlank()) "?" else String(Character.toChars(name.codePointAt(0))).uppercase(Locale.ROOT)
        }
        Box(frame.background(MaterialTheme.colorScheme.surfaceContainer, RoundedCornerShape(5.dp)),
            contentAlignment = Alignment.Center) {
            Text(initial, color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 10.sp,
                lineHeight = 12.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
        }
    }
}

internal object DockIcons {
    private fun mark(name: String, draw: ImageVector.Builder.() -> Unit) =
        ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f).apply(draw).build()
    private fun ImageVector.Builder.line(path: String) {
        addPath(pathData = PathParser().parsePathString(path).toNodes(), stroke = SolidColor(Color.Black),
            strokeLineWidth = 1.65f, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round)
    }
    val Plan = mark("plan") {
        line("M9.75 12.5 m-6.45 0 a6.45 6.45 0 1 0 12.9 0 a6.45 6.45 0 1 0 -12.9 0")
        line("m14.3 17 5 5M18 2l.85 2.4L21 5.2l-2.15.8L18 8.3 17.2 6l-2.3-.8 2.3-.8zM21 10v2.4m-1.2-1.2h2.4")
    }
    val Applications = mark("work") {
        line("M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M2 11q9 5.5 20 0m-10 2v2.5")
        line("M5 7 h14 q3 0 3 3 v8 q0 3 -3 3 h-14 q-3 0 -3 -3 v-8 q0 -3 3 -3z")
    }
    val Boards = mark("boards") {
        line("M5.3 3.5 h13.4 q2.5 0 2.5 2.5 v12.2 q0 2.5 -2.5 2.5 h-13.4 q-2.5 0 -2.5 -2.5 v-12.2 q0 -2.5 2.5 -2.5z")
        line("M3 8h18m-14 4h.3m3.7 0h6m-10 4h.3m3.7 0h4.5")
    }
    val Settings = mark("settings") {
        line("M3 6h3m5 0h10M3 12h11m5 0h2M3 18h5m5 0h8")
        line("M8.6 6 m-2.25 0 a2.25 2.25 0 1 0 4.5 0 a2.25 2.25 0 1 0 -4.5 0")
        line("M16.5 12 m-2.25 0 a2.25 2.25 0 1 0 4.5 0 a2.25 2.25 0 1 0 -4.5 0")
        line("M10.5 18 m-2.25 0 a2.25 2.25 0 1 0 4.5 0 a2.25 2.25 0 1 0 -4.5 0")
    }
    val entries = listOf(Plan, Applications, Boards, Settings)
}
