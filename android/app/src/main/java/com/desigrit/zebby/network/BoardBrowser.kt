package com.desigrit.zebby.network

import android.annotation.SuppressLint
import android.content.Context
import android.webkit.*
import com.desigrit.zebby.data.publicLink
import com.desigrit.zebby.data.readBounded
import kotlinx.coroutines.*
import okhttp3.Dns
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.net.InetAddress
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume

internal fun publicAddress(a:InetAddress):Boolean {
    val parts=a.address.map {it.toInt() and 255}
    if(a.isAnyLocalAddress || a.isLinkLocalAddress || a.isLoopbackAddress || a.isMulticastAddress || a.isSiteLocalAddress) return false
    return if(parts.size==16) parts[0] in 32..63 && !(parts[0]==32 && parts[1]==2)
    else parts[0] in 1..223 && !(parts[0]==100 && parts[1] in 64..127) &&
        !(parts[0]==198 && parts[1] in 18..19) && !(parts[0]==192 && parts[1]==0)
}

// A detached renderer for public listings. No JS bridge, cookies, file URLs, form posts or app credentials.
internal class BoardBrowser(private val context:Context, transport:OkHttpClient.Builder=OkHttpClient.Builder()) {
    private var view:WebView?=null
    private lateinit var host:String
    private var previous=""
    private val client=transport.followRedirects(false).followSslRedirects(false)
        .dns(object:Dns {
            override fun lookup(hostname:String)=Dns.SYSTEM.lookup(hostname).also { list ->
                if(list.isEmpty() || !list.all(::publicAddress)) throw java.net.UnknownHostException("Private address")
            }
        }).callTimeout(20,TimeUnit.SECONDS).build()
    private fun denied()=WebResourceResponse("text/plain","utf-8",403,"Blocked",emptyMap(),ByteArrayInputStream(byteArrayOf()))
    private fun same(url:String)=runCatching { publicLink(url).host==host }.getOrDefault(false)
    private fun fetch(r:WebResourceRequest):WebResourceResponse {
        if(r.method!="GET") return denied()
        val link=publicLink(r.url.toString())
        if(r.isForMainFrame && link.host!=host) return denied()
        val req=Request.Builder().url(link)
        r.requestHeaders.forEach { (k,v)-> if(k.lowercase() in setOf("accept","accept-language","user-agent","origin")) req.header(k,v) }
        return client.newCall(req.build()).execute().use { response ->
            if(!response.isSuccessful) return@use denied()
            val body=response.body ?: return@use denied()
            val type=body.contentType()
            val mime=if(type==null) "text/plain" else type.type+"/"+type.subtype
            val content=body.byteStream().readBounded(4*1024*1024+1)
            if(content.size>4*1024*1024) return@use denied()
            val headers=response.headers.names().filter { it.lowercase() in setOf("access-control-allow-origin","x-frame-options","x-content-type-options") }
                .associateWith { response.header(it).orEmpty() }.toMutableMap()
            // The AI can read public text and advance results, never submit a form.
            if(!r.isForMainFrame) response.header("Content-Security-Policy")?.let { headers["Content-Security-Policy"]=it }
            if(r.isForMainFrame) {
                val restrictions="form-action 'none'; object-src 'none'; frame-src 'none'; worker-src 'none'; connect-src https:; base-uri 'self'"
                headers["Content-Security-Policy"]=listOfNotNull(response.header("Content-Security-Policy"),restrictions).joinToString(", ")
            }
            WebResourceResponse(mime,type?.charset()?.name() ?: "UTF-8",200,"OK",headers,ByteArrayInputStream(content))
        }
    }
    @SuppressLint("SetJavaScriptEnabled")
    suspend fun open(url:String)=withContext(Dispatchers.Main) {
        host=publicLink(url).host
        val browser=WebView(context)
        view=browser
        browser.settings.apply {
            allowFileAccess=false;allowContentAccess=false;domStorageEnabled=false;javaScriptCanOpenWindowsAutomatically=false
            mixedContentMode=WebSettings.MIXED_CONTENT_NEVER_ALLOW;blockNetworkImage=true;cacheMode=WebSettings.LOAD_NO_CACHE
            javaScriptEnabled=true
        }
        CookieManager.getInstance().setAcceptThirdPartyCookies(browser,false)
        browser.webViewClient=object:WebViewClient() {
            override fun shouldOverrideUrlLoading(view:WebView,request:WebResourceRequest)=!request.isForMainFrame || !same(request.url.toString())
            override fun shouldInterceptRequest(view:WebView,request:WebResourceRequest)=try {fetch(request)} catch(_:Exception) {denied()}
        }
        browser.layout(0,0,1080,1700)
        browser.loadUrl(url)
    }
    private suspend fun js(script:String)=withContext(Dispatchers.Main) {
        suspendCancellableCoroutine { continuation ->
            requireNotNull(view).evaluateJavascript(script) { result -> if(continuation.isActive) continuation.resume(result.orEmpty()) }
        }
    }
    suspend fun snapshot():JSONObject {
        var stable=""
        var repeats=0
        repeat(26) {
            delay(650)
            val value=js(SNAPSHOT)
            if(value.length>1500000) error("Narrow this search to fewer results.")
            val doc=runCatching { JSONObject(value) }.getOrNull() ?: return@repeat
            require(same(doc.getString("url"))) { "The results redirected to another site." }
            require(!doc.optBoolean("blocked")) { "This site requires a browser check. Previous results kept." }
            require(!doc.optBoolean("overflow")) { "Too many links. Narrow the search." }
            if(!doc.optBoolean("ready") || value==previous) return@repeat
            if(stable==value) repeats++ else {stable=value;repeats=0}
            if(repeats>=2) {
                previous=value
                return doc
            }
        }
        error("Couldn’t confirm the page finished loading. Previous results kept.")
    }
    suspend fun advance(action:JSONObject) {
        val id=action.getString("id")
        require(id.matches(Regex("c[0-9]{1,4}")))
        // Only a validated integer index enters the script. Recheck the DOM just before the click.
        require(js(SNAPSHOT)==previous) { "The page changed before navigation. Check again." }
        require(js("("+EXTRACT+")("+id.drop(1)+")")=="true") { "Couldn’t advance to the next results." }
    }
    suspend fun close()=withContext(NonCancellable+Dispatchers.Main) {
        client.dispatcher.cancelAll()
        view?.stopLoading();view?.destroy();view=null
    }
    companion object {
        private val EXTRACT="""
        function(action) {
          if (!document.body || document.readyState !== 'complete') return null;
          const text=(n,limit)=>((n && (n.innerText || n.getAttribute('aria-label') || n.title)) || '').trim().replace(/\s+/g,' ').slice(0,limit);
          const visible=n=>n.getClientRects().length && getComputedStyle(n).visibility!=='hidden';
          const main=document.querySelector('main,[role=main]') || document.body;
          const current=document.querySelector('[aria-current=page]');
          const nextNumber=current && /^\d+$/.test(current.innerText.trim()) ? Number(current.innerText.trim())+1 : 0;
          const summary=text(main,4000), all=main.innerText || '';
          const blocked=/verify you are human|access denied|security check|checking your browser|enable cookies to continue|captcha/i.test(summary);
          const empty=/\b(no (?:matching |open |available )?(?:jobs|results|openings|positions|roles|vacancies)|0 (?:jobs|positions|results) found|we couldn't find any jobs)\b/i.test(all);
          const total=all.match(/(?:\d+\s*[-–]\s*\d+\s+of\s+|showing \d+ of )([\d,]+)|\b([\d,]+) (?:jobs|results|open positions) (?:found|available)\b/i);
          const links=[],seen=new Set(),controls=[],nodes=[];
          const next=/^(?:(?:go to )?next(?: (?:page|jobs|results|listings))?|(?:show|load|view) more(?: (?:jobs|results|openings|positions|listings))?|more jobs|›|→|»)[\s›→»]*$/i;
          for (const n of document.querySelectorAll('a[href],button,[role=button],[rel=next]')) {
            if (!visible(n) || n.closest('header,footer,[role=dialog]') || n.disabled || n.getAttribute('aria-disabled')==='true') continue;
            const name=(n.getAttribute('aria-label')||text(n,300)).trim();
            const label=text(n,300)||name;
            const numeric=nextNumber && label.trim()===String(nextNumber) && current.parentElement?.parentElement?.contains(n);
            if (next.test(name) || n.rel==='next' || numeric) {
              if(n.closest('form') || (n.href && !n.href.startsWith(location.origin+'/')) || /apply|sign in|filter|register/i.test(name)) continue;
              controls.push({id:'c'+nodes.length,text:numeric?'Next page '+nextNumber:name.slice(0,300),context:text(n.parentElement,400),disabled:false});
              nodes.push(n);
            } else if(n.tagName==='A' && n.href.startsWith('https://') && n.href.length<=4000 && n.href!==location.href && !seen.has(n.href) &&
              !n.closest('nav') && label && !/^(apply|log in|sign in|register|privacy|terms|back|save job|job alert)/i.test(label)) {
              seen.add(n.href);
              const row=n.closest('li,article,tr,[data-job-id],[class*=job-card]') || n.parentElement;
              links.push({id:'l'+links.length,url:n.href,title:label.slice(0,300),text:text(row,600),location:text(row.querySelector('[class*=location]'),300),department:text(row.querySelector('[class*=department]'),200)});
            }
            if(links.length>600||controls.length>60) break;
          }
          if(action!==undefined) {
            if(!nodes[action]) return false;
            nodes[action].click();return true;
          }
          const bottom=window.innerHeight+window.scrollY>=document.documentElement.scrollHeight-4;
          if(!bottom) window.scrollTo(0,document.documentElement.scrollHeight);
          const busy=!!main.querySelector('[aria-busy=true]');
          return {url:location.href,title:document.title.slice(0,300),summary,ready:!busy && (empty||links.length>0),
            blocked,empty,total:total?Number((total[1]||total[2]).replace(/,/g,'')):-1,
            controls,candidates:links,overflow:links.length>600||controls.length>60};
        }
        """.trimIndent()
        private val SNAPSHOT="("+EXTRACT+")()"
    }
}
