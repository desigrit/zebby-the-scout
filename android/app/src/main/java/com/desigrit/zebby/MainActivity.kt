package com.desigrit.zebby

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import com.desigrit.zebby.ui.ZebbyRoot

class MainActivity:ComponentActivity() {
    private val model:ZebbyViewModel by viewModels()
    override fun onCreate(savedInstanceState:Bundle?) {
        super.onCreate(savedInstanceState);enableEdgeToEdge()
        if(savedInstanceState==null) redirect(intent)
        setContent { ZebbyRoot(model,if(intent.action==Intent.ACTION_SEND) intent.getStringExtra(Intent.EXTRA_TEXT) else null) }
    }
    private fun redirect(intent:Intent) {
        if(intent.action==Intent.ACTION_VIEW && intent.data?.scheme=="msauth") {
            val callback=intent.data!!
            intent.data=null
            model.oneDriveReturn(callback)
        }
    }
    override fun onNewIntent(intent:Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        redirect(intent)
        if(intent.action==Intent.ACTION_SEND) setContent { ZebbyRoot(model,intent.getStringExtra(Intent.EXTRA_TEXT)) }
    }
    override fun onResume() {
        super.onResume()
        model.setResumed(true)
        model.reload()
        model.foregroundSync()
    }
    override fun onPause() {
        model.setResumed(false)
        super.onPause()
    }
}
