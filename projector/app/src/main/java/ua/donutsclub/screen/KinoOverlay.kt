package ua.donutsclub.screen

import android.content.Context
import android.graphics.PixelFormat
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.view.WindowManager

class KinoOverlay(private val context: Context) {
    private val windowManager = context.getSystemService(WindowManager::class.java)
    private var view: View? = null

    private var shown: String? = null

    fun show(error: Boolean) = place(if (error) "error" else "wait", WindowManager.LayoutParams.MATCH_PARENT) { Screens.kinoWait(context, error) }

    fun showBlocked(full: Boolean) {
        val height = if (full) WindowManager.LayoutParams.MATCH_PARENT else context.resources.displayMetrics.heightPixels * 55 / 100
        place(if (full) "blocked" else "blocked-top", height) { Screens.channelBlocked(context, full) }
    }

    private fun place(key: String, height: Int, build: () -> View) {
        if (!Settings.canDrawOverlays(context)) return
        if (view != null && shown == key) return
        hide()
        val content = build()
        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            height,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON,
            PixelFormat.OPAQUE
        ).apply { gravity = Gravity.TOP }
        try {
            windowManager.addView(content, params)
            view = content
            shown = key
        } catch (_: Exception) {
        }
    }

    fun hide() {
        val current = view ?: return
        view = null
        shown = null
        try {
            windowManager.removeView(current)
        } catch (_: Exception) {
        }
    }
}
