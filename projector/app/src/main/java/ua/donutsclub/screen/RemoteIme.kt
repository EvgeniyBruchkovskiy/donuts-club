package ua.donutsclub.screen

import android.inputmethodservice.InputMethodService
import android.text.InputType
import android.view.KeyEvent
import android.view.View

class RemoteIme : InputMethodService() {
    override fun onCreate() {
        super.onCreate()
        instance = this
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        super.onDestroy()
    }

    override fun onCreateInputView(): View? = null

    override fun onEvaluateInputViewShown(): Boolean = false

    override fun onEvaluateFullscreenMode(): Boolean = false

    fun key(code: Int): Boolean {
        val connection = currentInputConnection ?: return false
        val down = connection.sendKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, code))
        val up = connection.sendKeyEvent(KeyEvent(KeyEvent.ACTION_UP, code))
        return down && up
    }

    fun text(value: String): Boolean {
        val connection = currentInputConnection ?: return false
        connection.beginBatchEdit()
        connection.performContextMenuAction(android.R.id.selectAll)
        val ok = connection.commitText(value, 1)
        connection.endBatchEdit()
        return ok
    }

    fun editing(): Boolean {
        val info = currentInputEditorInfo ?: return false
        return currentInputConnection != null && info.inputType != InputType.TYPE_NULL
    }

    fun enter(): Boolean = key(KeyEvent.KEYCODE_ENTER)

    companion object {
        @Volatile
        var instance: RemoteIme? = null
            private set
    }
}
