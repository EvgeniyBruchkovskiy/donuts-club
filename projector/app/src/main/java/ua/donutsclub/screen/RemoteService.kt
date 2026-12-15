package ua.donutsclub.screen

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.Intent
import android.graphics.Path
import android.graphics.Rect
import android.media.AudioManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.KeyEvent
import android.view.View
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo

class RemoteService : AccessibilityService() {
    private val main = Handler(Looper.getMainLooper())
    private var launchers: Set<String> = emptySet()

    override fun onServiceConnected() {
        super.onServiceConnected()
        launchers = packageManager.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME), 0)
            .map { it.activityInfo.packageName }
            .filter { it != packageName }
            .toSet()
        instance = this
    }

    override fun onUnbind(intent: Intent?): Boolean {
        instance = null
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        instance = null
        super.onDestroy()
    }

    override fun onInterrupt() {
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent) {
        if (event.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return
        val pkg = event.packageName?.toString() ?: return
        if (Controller.mode != Mode.KINO) return
        if (pkg in launchers) reopenKino()
        if (pkg == MEGOGO) leavePaymentScreen()
    }

    private fun leavePaymentScreen() {
        main.removeCallbacksAndMessages(PAYMENT)
        main.postAtTime({
            val root = rootInActiveWindow ?: return@postAtTime
            if (Controller.mode == Mode.KINO && PAYMENT_SCREEN.containsMatchIn(screenText(root))) performGlobalAction(GLOBAL_ACTION_BACK)
        }, PAYMENT, SystemClock.uptimeMillis() + 400)
    }

    private fun screenText(root: AccessibilityNodeInfo): String =
        (listOf(root) + descendants(root)).filter { it.isVisibleToUser }.joinToString("\n") { listOfNotNull(it.text, it.contentDescription).joinToString(" ") }

    private fun reopenKino() {
        main.removeCallbacksAndMessages(REOPEN)
        main.postAtTime({
            val pkg = rootInActiveWindow?.packageName?.toString()
            if (Controller.mode == Mode.KINO && (pkg == null || pkg in launchers)) Controller.setMode(Mode.KINO)
        }, REOPEN, SystemClock.uptimeMillis() + 800)
    }

    fun press(key: String): String {
        if (Controller.tvOnly) {
            if ((key == "left" || key == "right") && onTabBar()) return "blocked tv"
            if (key == "ok" && tvBlocked()) return "blocked tv"
        }
        return when (key) {
            "up" -> imeKey(KeyEvent.KEYCODE_DPAD_UP) ?: move(View.FOCUS_UP)
            "down" -> imeKey(KeyEvent.KEYCODE_DPAD_DOWN) ?: move(View.FOCUS_DOWN)
            "left" -> imeKey(KeyEvent.KEYCODE_DPAD_LEFT) ?: move(View.FOCUS_LEFT)
            "right" -> imeKey(KeyEvent.KEYCODE_DPAD_RIGHT) ?: move(View.FOCUS_RIGHT)
            "ok" -> if (focusedBlocked()) "blocked" else imeKey(KeyEvent.KEYCODE_DPAD_CENTER) ?: click()
            "back" -> {
                performGlobalAction(GLOBAL_ACTION_BACK)
                reopenKino()
                "back"
            }
            "playpause" -> imeKey(KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE) ?: media(KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE)
            "forward" -> imeKey(KeyEvent.KEYCODE_MEDIA_FAST_FORWARD) ?: media(KeyEvent.KEYCODE_MEDIA_FAST_FORWARD)
            "rewind" -> imeKey(KeyEvent.KEYCODE_MEDIA_REWIND) ?: media(KeyEvent.KEYCODE_MEDIA_REWIND)
            "volup" -> volume(AudioManager.ADJUST_RAISE)
            "voldown" -> volume(AudioManager.ADJUST_LOWER)
            else -> "unknown"
        }
    }

    fun type(text: String): String {
        if (Controller.tvOnly) return "blocked tv"
        val field = rootInActiveWindow?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)
        if (field != null && (field.isPassword || isPrivateField(field))) return "blocked field"
        val ime = RemoteIme.instance
        val target = field?.takeIf { looksLikeInput(it) } ?: rootInActiveWindow?.let { findSearch(it) }
        if (ime != null && !ime.editing() && target != null) {
            if (target != field) target.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
            ime.key(KeyEvent.KEYCODE_DPAD_CENTER)
            Thread.sleep(700)
            val now = rootInActiveWindow?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)
            if (now != null && (now.isPassword || isPrivateField(now))) return "blocked field"
        }
        if (ime != null && ime.editing() && ime.text(text)) {
            ime.enter()
            return "ime typed"
        }
        val args = Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text) }
        for (root in windows.mapNotNull { it.root } + listOfNotNull(rootInActiveWindow)) {
            val field = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)?.takeIf { it.isEditable } ?: findEditable(root) ?: continue
            if (field.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) {
                field.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.id)
                return "typed"
            }
        }
        val root = rootInActiveWindow ?: return "no window"
        val focused = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: return "no field"
        val candidates = listOf(focused) + descendants(focused)
        for (node in candidates) {
            if (node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) return "typed into ${node.className}"
        }
        return "no field"
    }

    fun classify(): MegogoScreen {
        val root = rootInActiveWindow ?: return MegogoScreen.NONE
        if (root.packageName?.toString() != MEGOGO) return MegogoScreen.NONE
        val nodes = (listOf(root) + descendants(root)).filter { it.isVisibleToUser }
        val ids = nodes.mapNotNull { it.viewIdResourceName?.substringAfter(":id/", "") }.filter { it.isNotEmpty() }.toSet()
        val text = nodes.joinToString("\n") { listOfNotNull(it.text, it.contentDescription).joinToString(" ") }
        return when {
            PROFILE_SCREEN.containsMatchIn(text) -> MegogoScreen.PROFILES
            "phoneEditText" in ids || SIGN_IN.containsMatchIn(text) -> MegogoScreen.SIGN_IN
            "Підключити" in text && PROMO.containsMatchIn(text) -> MegogoScreen.PROMO
            "schedule_container" in ids -> MegogoScreen.TV_PLAYER
            "btnWatch" in ids -> MegogoScreen.DETAIL
            "playback_group" in ids || "ad_controls" in ids || "key_dispatch_layout" in ids -> MegogoScreen.VOD_PLAYER
            "searchRoot" in ids || "searchBar" in ids -> MegogoScreen.SEARCH
            "menuListView" in ids -> {
                val selected = tabs(root).firstOrNull { it.isSelected }?.text?.toString()
                if (selected == null || selected == TV_TAB) MegogoScreen.MAIN_TV else MegogoScreen.MAIN_OTHER
            }
            "progress" in ids -> MegogoScreen.LOADING
            else -> MegogoScreen.OTHER
        }
    }

    fun goBack() {
        performGlobalAction(GLOBAL_ACTION_BACK)
    }

    fun selectTvTab(): Boolean {
        val root = rootInActiveWindow ?: return false
        val tab = tabs(root).firstOrNull { it.text?.toString() == TV_TAB } ?: return false
        return tab.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
    }

    private fun tabs(root: AccessibilityNodeInfo): List<AccessibilityNodeInfo> {
        val menu = (listOf(root) + descendants(root)).firstOrNull { it.viewIdResourceName?.endsWith(":id/menuListView") == true } ?: return emptyList()
        return (0 until menu.childCount).mapNotNull { menu.getChild(it) }
    }

    private fun onTabBar(): Boolean {
        val focused = rootInActiveWindow?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: return false
        return focused.parent?.viewIdResourceName?.endsWith(":id/menuListView") == true
    }

    private fun tvBlocked(): Boolean {
        val focused = rootInActiveWindow?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)
        val id = focused?.viewIdResourceName.orEmpty()
        if (TV_BLOCKED.any { id.endsWith(":id/$it") }) return true
        return when (classify()) {
            MegogoScreen.MAIN_OTHER -> focused?.text?.toString() != TV_TAB
            MegogoScreen.DETAIL, MegogoScreen.SEARCH -> true
            else -> false
        }
    }

    private fun imeKey(code: Int): String? = if (RemoteIme.instance?.key(code) == true) "ime" else null

    private fun focusedBlocked(): Boolean {
        val root = rootInActiveWindow ?: return false
        val screen = screenText(root)
        if (PROFILE_SCREEN.containsMatchIn(screen) || PAYMENT_SCREEN.containsMatchIn(screen)) return true
        val focused = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: return false
        val subtree = listOf(focused) + descendants(focused)
        if (subtree.any { isBlocked(it) }) return true
        if (PAY_BUTTON.containsMatchIn(screenText(focused))) return true
        val play = subtree.any { node -> PLAY_IDS.any { node.viewIdResourceName?.endsWith(":id/$it") == true } }
        return play && PRICE.containsMatchIn(screen)
    }

    private fun move(direction: Int): String {
        val root = rootInActiveWindow ?: return "no window"
        val focused = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)
        if (focused == null) {
            val first = findFocusable(root) ?: return "nothing to focus"
            first.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
            return "focused first"
        }
        val next = focused.focusSearch(direction) ?: return "edge"
        return if (next.performAction(AccessibilityNodeInfo.ACTION_FOCUS)) "moved" else "move failed"
    }

    private fun click(): String {
        val root = rootInActiveWindow ?: return "no window"
        val focused = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: return "nothing focused"
        if (isBlocked(focused)) return "blocked"
        var node: AccessibilityNodeInfo? = if (focused.isClickable) focused else findClickable(focused)
        if (node == null) {
            node = focused.parent
            while (node != null && !node.isClickable) node = node.parent
        }
        if (node == null) return "not clickable"
        if (isBlocked(node)) return "blocked"
        if (node.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return "clicked"
        return if (tap(node)) "tapped" else "click failed"
    }

    private fun tap(node: AccessibilityNodeInfo): Boolean {
        val bounds = Rect()
        node.getBoundsInScreen(bounds)
        if (bounds.isEmpty) return false
        val path = Path().apply { moveTo(bounds.exactCenterX(), bounds.exactCenterY()) }
        val gesture = GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(path, 0, 60)).build()
        return dispatchGesture(gesture, null, null)
    }

    private fun findClickable(node: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        for (i in 0 until node.childCount) {
            val child = node.getChild(i) ?: continue
            if (child.isClickable && child.isVisibleToUser) return child
            findClickable(child)?.let { return it }
        }
        return null
    }

    private fun findSearch(root: AccessibilityNodeInfo): AccessibilityNodeInfo? =
        (listOf(root) + descendants(root)).firstOrNull { node ->
            node.isVisibleToUser && node.isFocusable && node.viewIdResourceName?.let { id -> SEARCH_IDS.any { id.endsWith(":id/$it") } } == true
        }

    private fun looksLikeInput(node: AccessibilityNodeInfo): Boolean {
        val nodes = listOf(node) + descendants(node)
        return nodes.any { it.isEditable || it.viewIdResourceName?.lowercase()?.contains("search") == true }
    }

    private fun isPrivateField(node: AccessibilityNodeInfo): Boolean {
        val id = node.viewIdResourceName?.lowercase() ?: return false
        return PRIVATE_FIELDS.any { it in id }
    }

    private fun isBlocked(node: AccessibilityNodeInfo): Boolean {
        val id = node.viewIdResourceName ?: return false
        return BLOCKED.any { id.endsWith(":id/$it") }
    }

    private fun media(code: Int): String {
        val audio = getSystemService(AudioManager::class.java)
        val now = SystemClock.uptimeMillis()
        audio.dispatchMediaKeyEvent(KeyEvent(now, now, KeyEvent.ACTION_DOWN, code, 0))
        audio.dispatchMediaKeyEvent(KeyEvent(now, now + 50, KeyEvent.ACTION_UP, code, 0))
        return "media"
    }

    private fun volume(direction: Int): String {
        getSystemService(AudioManager::class.java).adjustStreamVolume(AudioManager.STREAM_MUSIC, direction, AudioManager.FLAG_SHOW_UI)
        return "volume"
    }

    private fun descendants(node: AccessibilityNodeInfo): List<AccessibilityNodeInfo> {
        val out = ArrayList<AccessibilityNodeInfo>()
        for (i in 0 until node.childCount) {
            val child = node.getChild(i) ?: continue
            out.add(child)
            out.addAll(descendants(child))
        }
        return out
    }

    private fun findEditable(node: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        if (node.isEditable && node.isVisibleToUser) return node
        for (i in 0 until node.childCount) {
            val found = node.getChild(i)?.let { findEditable(it) }
            if (found != null) return found
        }
        return null
    }

    private fun findFocusable(node: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        if (node.isFocusable && node.isVisibleToUser && node.childCount == 0) return node
        for (i in 0 until node.childCount) {
            val found = node.getChild(i)?.let { findFocusable(it) }
            if (found != null) return found
        }
        return if (node.isFocusable && node.isVisibleToUser) node else null
    }

    companion object {
        private val REOPEN = Any()
        private val PAYMENT = Any()
        private const val MEGOGO = "com.megogo.application"
        private val SEARCH_IDS = listOf("searchBar", "searchInput")
        private val PLAY_IDS = listOf("btnWatch", "btnPlay", "watchButton", "playButton")
        private val PROFILE_SCREEN = Regex("Хто дивиться|Кто смотрит|Додати профіль|Змінити профіль", RegexOption.IGNORE_CASE)
        private val PAYMENT_SCREEN = Regex("Спосіб оплати|Способ оплаты|Оплатити|Оплатить|Підтвердіть покупку|Підтвердити покупку|Номер картки|Введіть PIN|Введите PIN|PIN-код", RegexOption.IGNORE_CASE)
        private val PAY_BUTTON = Regex("Купити|Купить|Придбати|Підключити|Подключить|Оплат|Орендувати|Оренда|Підписк|Подписк|Оформити|Тариф|грн|₴", RegexOption.IGNORE_CASE)
        private val PRICE = Regex("\\d+\\s*(грн|₴)|Купити за|Оренда за", RegexOption.IGNORE_CASE)
        private const val TV_TAB = "Телеканали"
        private val TV_BLOCKED = listOf("catalogueItemView", "searchItemView")
        private val SIGN_IN = Regex("Для входу або реєстрації|Для входа или регистрации", RegexOption.IGNORE_CASE)
        private val PROMO = Regex("передплат|подписк|знижк|скидк", RegexOption.IGNORE_CASE)
        private val PRIVATE_FIELDS = listOf("phone", "email", "password", "login", "code", "promo")
        private val BLOCKED = listOf("exitItemView", "accountItemView", "tariffsItemView", "profileItemView", "button_sign_in")

        @Volatile
        var instance: RemoteService? = null
            private set

        fun handleKey(key: String): String {
            val service = instance ?: return "remote off"
            if (Controller.mode != Mode.KINO) return "not kino"
            Controller.touch()
            return service.press(key)
        }

        fun handleText(text: String): String {
            val service = instance ?: return "remote off"
            if (Controller.mode != Mode.KINO) return "not kino"
            Controller.touch()
            return service.type(text)
        }
    }
}
