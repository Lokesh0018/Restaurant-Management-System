package com.shmtech.euphoria

import android.content.Context
import android.print.PrintAttributes
import android.print.PrintManager
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.WebView
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager

/**
 * What the website needs from the phone that a WebView can't do by itself:
 * printing bills (window.print) and keeping the kitchen screen awake.
 */
class EuphoriaBridge(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {

  override fun getName() = "EuphoriaBridge"

  /** Prints the page on screen through Android's print service (printer or PDF). */
  @ReactMethod
  fun print(title: String) {
    val activity = ctx.currentActivity ?: return
    activity.runOnUiThread {
      val web = findWebView(activity.window.decorView) ?: return@runOnUiThread
      val name = title.ifBlank { "Euphoria" }
      val pm = activity.getSystemService(Context.PRINT_SERVICE) as PrintManager
      pm.print(
        name,
        web.createPrintDocumentAdapter(name),
        PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4).build(),
      )
    }
  }

  @ReactMethod
  fun keepAwake(on: Boolean) {
    val activity = ctx.currentActivity ?: return
    activity.runOnUiThread {
      if (on) activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
      else activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }
  }

  private fun findWebView(v: View): WebView? {
    if (v is WebView) return v
    if (v is ViewGroup) {
      for (i in 0 until v.childCount) findWebView(v.getChildAt(i))?.let { return it }
    }
    return null
  }
}

class EuphoriaPackage : ReactPackage {
  override fun createNativeModules(ctx: ReactApplicationContext): List<NativeModule> =
    listOf(EuphoriaBridge(ctx))

  override fun createViewManagers(ctx: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}
