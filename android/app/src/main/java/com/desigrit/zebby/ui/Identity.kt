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
import androidx.compose.ui.graphics.painter.BitmapPainter
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import com.desigrit.zebby.ZebbyApplication
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.desigrit.zebby.R
import java.util.Locale

/** Match whole employer names only. A job host is often a shared hiring platform. */
private val marks = mapOf(
    "accenture" to R.drawable.employer_accenture,
    "adidas" to R.drawable.employer_adidas,
    "adobe" to R.drawable.employer_adobe,
    "airbnb" to R.drawable.employer_airbnb,
    "airtable" to R.drawable.employer_airtable,
    "amazon" to R.drawable.employer_amazon,
    "anthropic" to R.drawable.employer_anthropic,
    "apple" to R.drawable.employer_apple,
    "asana" to R.drawable.employer_asana,
    "atlassian" to R.drawable.employer_atlassian,
    "aws" to R.drawable.employer_aws,
    "bmw" to R.drawable.employer_bmw,
    "canva" to R.drawable.employer_canva,
    "cisco" to R.drawable.employer_cisco,
    "cloudflare" to R.drawable.employer_cloudflare,
    "coinbase" to R.drawable.employer_coinbase,
    "coursera" to R.drawable.employer_coursera,
    "databricks" to R.drawable.employer_databricks,
    "datadog" to R.drawable.employer_datadog,
    "dell" to R.drawable.employer_dell,
    "discord" to R.drawable.employer_discord,
    "doordash" to R.drawable.employer_doordash,
    "dropbox" to R.drawable.employer_dropbox,
    "duolingo" to R.drawable.employer_duolingo,
    "ebay" to R.drawable.employer_ebay,
    "expedia" to R.drawable.employer_expedia,
    "figma" to R.drawable.employer_figma,
    "framer" to R.drawable.employer_framer,
    "github" to R.drawable.employer_github,
    "gitlab" to R.drawable.employer_gitlab,
    "google" to R.drawable.employer_google,
    "grammarly" to R.drawable.employer_grammarly,
    "hubspot" to R.drawable.employer_hubspot,
    "instacart" to R.drawable.employer_instacart,
    "intel" to R.drawable.employer_intel,
    "intercom" to R.drawable.employer_intercom,
    "intuit" to R.drawable.employer_intuit,
    "linear" to R.drawable.employer_linear,
    "linkedin" to R.drawable.employer_linkedin,
    "loom" to R.drawable.employer_loom,
    "lyft" to R.drawable.employer_lyft,
    "mastercard" to R.drawable.employer_mastercard,
    "meta" to R.drawable.employer_meta,
    "microsoft" to R.drawable.employer_microsoft,
    "miro" to R.drawable.employer_miro,
    "mongodb" to R.drawable.employer_mongodb,
    "motorola" to R.drawable.employer_motorola,
    "netflix" to R.drawable.employer_netflix,
    "nike" to R.drawable.employer_nike,
    "notion" to R.drawable.employer_notion,
    "nvidia" to R.drawable.employer_nvidia,
    "okta" to R.drawable.employer_okta,
    "openai" to R.drawable.employer_openai,
    "oracle" to R.drawable.employer_oracle,
    "paypal" to R.drawable.employer_paypal,
    "pinterest" to R.drawable.employer_pinterest,
    "qualcomm" to R.drawable.employer_qualcomm,
    "reddit" to R.drawable.employer_reddit,
    "robinhood" to R.drawable.employer_robinhood,
    "roblox" to R.drawable.employer_roblox,
    "salesforce" to R.drawable.employer_salesforce,
    "samsung" to R.drawable.employer_samsung,
    "shopify" to R.drawable.employer_shopify,
    "siemens" to R.drawable.employer_siemens,
    "slack" to R.drawable.employer_slack,
    "snapchat" to R.drawable.employer_snapchat,
    "snowflake" to R.drawable.employer_snowflake,
    "sony" to R.drawable.employer_sony,
    "spacex" to R.drawable.employer_spacex,
    "spotify" to R.drawable.employer_spotify,
    "stripe" to R.drawable.employer_stripe,
    "tesla" to R.drawable.employer_tesla,
    "tiktok" to R.drawable.employer_tiktok,
    "twilio" to R.drawable.employer_twilio,
    "twitch" to R.drawable.employer_twitch,
    "uber" to R.drawable.employer_uber,
    "vercel" to R.drawable.employer_vercel,
    "visa" to R.drawable.employer_visa,
    "wordpress" to R.drawable.employer_wordpress,
    "zendesk" to R.drawable.employer_zendesk,
    "zillow" to R.drawable.employer_zillow,
    "zoom" to R.drawable.employer_zoom,
    "amazon.com" to R.drawable.employer_amazon,
    "paypal holdings" to R.drawable.employer_paypal,
    "expedia group" to R.drawable.employer_expedia,
    "zillow group" to R.drawable.employer_zillow,
    "amazon web services" to R.drawable.employer_aws,
    "meta platforms" to R.drawable.employer_meta,
    "notion labs" to R.drawable.employer_notion,
    "twitch interactive" to R.drawable.employer_twitch,
    "zoom video communications" to R.drawable.employer_zoom
)
private val lightMat = setOf(
    "apple", "github", "vercel", "linear", "anthropic", "openai", "framer", "notion", "aws",
    "adidas", "expedia", "nike", "paypal", "roblox", "samsung", "spacex", "tiktok", "uber", "visa", "zendesk"
).mapNotNull(marks::get).toSet()
private val darkMat = setOf(R.drawable.employer_sony, R.drawable.employer_robinhood, R.drawable.employer_snapchat)


internal fun employerIcon(company: String): Int? =
    marks[employerName(company).withoutLegalSuffix()]

@Composable private fun catalogLogo(company: String): EmployerBitmap? = key(company) {
    val application = LocalContext.current.applicationContext as? ZebbyApplication
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val initial = remember(application) { application?.employerLogos?.cached(company) }
    val logo by produceState(initial, application, lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            if (value == null) value = application?.employerLogos?.load(company)
        }
    }
    logo
}

@Composable internal fun EmployerMark(company: String) {
    val logo = remember(company) { employerIcon(company) }
    val catalogMark = if (logo == null) catalogLogo(company) else null
    val frame = Modifier.size(17.dp)
    if (logo != null || catalogMark != null) {
        val night = MaterialTheme.colorScheme.surface.luminance() < 0.5f
        val mat = when {
            night && (logo in lightMat || catalogMark?.background == "light") -> Color.White
            !night && (logo in darkMat || catalogMark?.background == "dark") -> Color(0xff252422)
            else -> null
        }
        val painter = if (logo != null) painterResource(logo)
            else remember(catalogMark) { BitmapPainter(checkNotNull(catalogMark).bitmap.asImageBitmap()) }
        Image(painter, null,
            if (mat != null) frame.background(mat, RoundedCornerShape(4.dp)).padding(2.dp) else frame)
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
