package ua.donutsclub.screen

import android.content.Context
import android.graphics.PixelFormat
import android.provider.Settings
import android.view.View
import android.view.WindowManager

class KinoOverlay(private val context: Context) {
    private val windowManager = context.getSystemService(WindowManager::class.java)
    private var view: View? = null
    private var shownError: Boolean? = null

    fun show(error: Boolean) {
        if (!Settings.canDrawOverlays(context)) return
        if (view != null && shownError == error) return
        hide()
        val content = Screens.kinoWait(context, error)
        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON,
            PixelFormat.OPAQUE
        )
        try {
            windowManager.addView(content, params)
            view = content
            shownError = error
        } catch (_: Exception) {
        }
    }

    fun hide() {
        val current = view ?: return
        view = null
        shownError = null
        try {
            windowManager.removeView(current)
        } catch (_: Exception) {
        }
    }
}
