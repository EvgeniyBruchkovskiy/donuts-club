package ua.donutsclub.screen

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.Intent
import android.graphics.Path
import android.graphics.Rect
import android.media.AudioManager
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
        if (event.eventType == AccessibilityEvent.TYPE_VIEW_FOCUSED) {
            focusMovedAt = SystemClock.elapsedRealtime()
            return
        }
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

    fun press(key: String, owner: Boolean = false): String {
        if (Controller.tvOnly && !owner) {
            if ((key == "left" || key == "right") && onTabBar()) return "blocked tv"
            if (key == "left" && towardsMenu()) return "blocked tv"
            if (key == "ok" && tvBlocked()) return "blocked tv"
        }
        return when (key) {
            "up" -> imeKey(KeyEvent.KEYCODE_DPAD_UP) ?: move(View.FOCUS_UP)
            "down" -> imeKey(KeyEvent.KEYCODE_DPAD_DOWN) ?: move(View.FOCUS_DOWN)
            "left" -> imeKey(KeyEvent.KEYCODE_DPAD_LEFT) ?: move(View.FOCUS_LEFT)
            "right" -> imeKey(KeyEvent.KEYCODE_DPAD_RIGHT) ?: move(View.FOCUS_RIGHT)
            "ok" -> if (focusedBlocked(owner)) "blocked" else imeKey(KeyEvent.KEYCODE_DPAD_CENTER) ?: click(owner)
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

    fun type(text: String, owner: Boolean = false): String {
        if (Controller.tvOnly && !owner) return "blocked tv"
        val ime = RemoteIme.instance
        if (owner && classify() != MegogoScreen.SEARCH && ime != null && ime.editing()) {
            if (ime.secret()) return "blocked secret"
            return if (ime.text(text)) "typed field" else "no field"
        }
        if (classify() != MegogoScreen.SEARCH && !openSearch()) return "no search"
        if (typeIntoSearch(text)) return "typed search"
        return "no field"
    }

    fun dumpNodes(): String {
        val root = rootInActiveWindow ?: return "no window"
        return (listOf(root) + descendants(root)).joinToString("\n") { node ->
            val bounds = Rect().also { node.getBoundsInScreen(it) }
            val id = node.viewIdResourceName?.substringAfter(":id/", "").orEmpty()
            val text = listOfNotNull(node.text, node.contentDescription).joinToString(" ").replace('\n', ' ').take(60)
            val flags = (if (node.isVisibleToUser) "v" else "-") + (if (node.isFocused) "F" else "") + (if (node.isSelected) "S" else "")
            "$flags $id '$text' ${bounds.toShortString()}"
        }.lines().filter { !it.matches(Regex("^\\S+  '' .*")) }.joinToString("\n")
    }

    fun revealPlayerInfo(): Boolean = RemoteIme.instance?.key(KeyEvent.KEYCODE_DPAD_CENTER) == true

    fun playerInfoShown(): Boolean {
        val root = rootInActiveWindow ?: return false
        return (listOf(root) + descendants(root)).any { node -> node.isVisibleToUser && PLAYER_INFO.any { node.viewIdResourceName?.endsWith(":id/$it") == true } }
    }

    @Volatile
    var focusMovedAt = 0L
        private set

    fun channelPickerOpen(): Boolean {
        val root = rootInActiveWindow ?: return false
        if ((listOf(root) + descendants(root)).any { node -> node.isVisibleToUser && CHANNEL_PICKERS.any { node.viewIdResourceName?.endsWith(":id/$it") == true } }) return true
        var node = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)
        repeat(8) {
            val current = node ?: return false
            if (current.viewIdResourceName?.endsWith(":id/$PLAYER_ROW") == true) return true
            node = current.parent
        }
        return false
    }

    fun currentChannel(): String? {
        val root = rootInActiveWindow ?: return null
        if (root.packageName?.toString() != MEGOGO) return null
        val nodes = (listOf(root) + descendants(root)).filter { it.isVisibleToUser }
        fun byId(id: String) = nodes.filter { it.viewIdResourceName?.endsWith(":id/$id") == true }.mapNotNull { it.text?.toString()?.trim() }.filter { it.isNotEmpty() }
        byId("channelTitle").firstOrNull()?.let { return it }
        if (nodes.any { it.viewIdResourceName?.endsWith(":id/channelsListView") == true }) return null
        byId("channel_title").singleOrNull()?.let { return it }
        val texts = nodes
            .mapNotNull { it.text?.toString()?.trim() }
            .filter { it.isNotEmpty() }
        val time = texts.indexOfFirst { TIME_RANGE.matches(it) }
        if (time < 0) return null
        return texts.drop(time + 1).firstOrNull { !LIVE_BADGE.matches(it) }
    }

    fun classify(): MegogoScreen {
        val root = rootInActiveWindow ?: return MegogoScreen.NONE
        if (root.packageName?.toString() != MEGOGO) return MegogoScreen.NONE
        val nodes = (listOf(root) + descendants(root)).filter { it.isVisibleToUser }
        val ids = nodes.mapNotNull { it.viewIdResourceName?.substringAfter(":id/", "") }.filter { it.isNotEmpty() }.toSet()
        val text = nodes.joinToString("\n") { listOfNotNull(it.text, it.contentDescription).joinToString(" ") }
        return when {
            PROFILE_CHOOSER.containsMatchIn(text) -> MegogoScreen.PROFILES
            SIDE_MENU.containsMatchIn(text) -> MegogoScreen.MENU
            root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)?.let { isMenuItem(it) } == true -> MegogoScreen.MENU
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
            "menu_items_container" in ids && "container_list" in ids -> MegogoScreen.MAIN_TV
            "backdropContainer" in ids && "surfaceView" in ids -> MegogoScreen.PREVIEW
            "progress" in ids -> MegogoScreen.LOADING
            else -> MegogoScreen.OTHER
        }
    }

    private fun typeIntoSearch(text: String): Boolean {
        val ime = RemoteIme.instance ?: return false
        if (!startEditing(ime) || !ime.text(text)) return false
        ime.enter()
        return true
    }

    private fun startEditing(ime: RemoteIme): Boolean {
        repeat(8) {
            if (ime.editing()) return true
            val focused = rootInActiveWindow?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)
            val id = focused?.viewIdResourceName.orEmpty()
            val onTab = focused?.parent?.viewIdResourceName?.endsWith(":id/searchTabs") == true
            val key = when {
                id.endsWith(":id/searchBar") || id.endsWith(":id/$SEARCH_INPUT") -> KeyEvent.KEYCODE_DPAD_CENTER
                onTab && focused?.text?.toString() == SEARCH_TAB -> KeyEvent.KEYCODE_DPAD_CENTER
                onTab -> KeyEvent.KEYCODE_DPAD_LEFT
                focused != null && isMenuItem(focused) -> KeyEvent.KEYCODE_DPAD_RIGHT
                else -> KeyEvent.KEYCODE_DPAD_UP
            }
            ime.key(key)
            Thread.sleep(600)
            if (classify() != MegogoScreen.SEARCH) return false
        }
        return ime.editing()
    }

    private fun openSearch(): Boolean {
        repeat(4) {
            if (classify() == MegogoScreen.SEARCH) return true
            val item = rootInActiveWindow?.let { root -> (listOf(root) + descendants(root)).firstOrNull { it.isVisibleToUser && it.viewIdResourceName?.endsWith(":id/$SEARCH_ITEM") == true } }
            if (item != null) {
                if (!item.performAction(AccessibilityNodeInfo.ACTION_CLICK)) tap(item)
                return waitFor(MegogoScreen.SEARCH)
            }
            if (classify() == MegogoScreen.MENU) return walkMenuToSearch() && waitFor(MegogoScreen.SEARCH)
            if (classify() !in BACK_TO_MAIN) return false
            performGlobalAction(GLOBAL_ACTION_BACK)
            Thread.sleep(900)
        }
        return classify() == MegogoScreen.SEARCH
    }

    private fun waitFor(screen: MegogoScreen): Boolean {
        repeat(12) {
            if (classify() == screen) {
                Thread.sleep(300)
                return true
            }
            Thread.sleep(250)
        }
        return false
    }

    private fun towardsMenu(): Boolean {
        val root = rootInActiveWindow ?: return false
        if (root.packageName?.toString() != MEGOGO) return false
        if ((listOf(root) + descendants(root)).none { it.viewIdResourceName?.endsWith(":id/menu_items_container") == true }) return false
        val focused = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: return false
        if (isMenuItem(focused)) return true
        val next = focused.focusSearch(View.FOCUS_LEFT)
        if (next != null && isMenuItem(next)) return true
        val parent = focused.parent ?: return false
        focused.collectionItemInfo?.let { return it.columnIndex == 0 }
        val own = Rect().also { focused.getBoundsInScreen(it) }
        return (0 until parent.childCount).mapNotNull { parent.getChild(it) }.none { sibling ->
            val r = Rect().also { sibling.getBoundsInScreen(it) }
            sibling.isVisibleToUser && !r.isEmpty && r.right <= own.left
        }
    }

    private fun walkMenuToSearch(): Boolean {
        val ime = RemoteIme.instance ?: return false
        val target = MENU_ORDER.indexOf(SEARCH_ITEM)
        repeat(MENU_ORDER.size) {
            val id = rootInActiveWindow?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)?.viewIdResourceName?.substringAfter(":id/", "") ?: return false
            val at = MENU_ORDER.indexOf(id)
            if (at < 0) return false
            if (at == target) return ime.key(KeyEvent.KEYCODE_DPAD_CENTER)
            ime.key(if (at < target) KeyEvent.KEYCODE_DPAD_DOWN else KeyEvent.KEYCODE_DPAD_UP)
            Thread.sleep(400)
        }
        return false
    }

    private fun isMenuItem(node: AccessibilityNodeInfo): Boolean {
        val id = node.viewIdResourceName ?: return false
        return id.endsWith("ItemView") && MENU_ITEMS.any { id.endsWith(":id/$it") }
    }

    fun goHome(): Boolean {
        val root = rootInActiveWindow ?: return false
        val item = (listOf(root) + descendants(root)).firstOrNull { it.isVisibleToUser && it.viewIdResourceName?.endsWith(":id/$HOME_ITEM") == true } ?: return false
        return item.performAction(AccessibilityNodeInfo.ACTION_CLICK) || tap(item)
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

    private fun focusedBlocked(owner: Boolean): Boolean {
        val root = rootInActiveWindow ?: return false
        val screen = screenText(root)
        if (PAYMENT_SCREEN.containsMatchIn(screen)) return true
        if (!owner && PROFILE_CHOOSER.containsMatchIn(screen)) return true
        val focused = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: return false
        val subtree = listOf(focused) + descendants(focused)
        if (!owner && subtree.any { isBlocked(it) }) return true
        if (!owner && screenText(focused).lines().any { ACCOUNT_ITEM.matches(it.trim()) }) return true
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

    private fun click(owner: Boolean): String {
        val root = rootInActiveWindow ?: return "no window"
        val focused = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: return "nothing focused"
        if (!owner && isBlocked(focused)) return "blocked"
        var node: AccessibilityNodeInfo? = if (focused.isClickable) focused else findClickable(focused)
        if (node == null) {
            node = focused.parent
            while (node != null && !node.isClickable) node = node.parent
        }
        if (node == null) return "not clickable"
        if (!owner && isBlocked(node)) return "blocked"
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
        private val PLAY_IDS = listOf("btnWatch", "btnPlay", "watchButton", "playButton")
        private val TIME_RANGE = Regex("\\d{1,2}:\\d{2}\\s*[–—-]\\s*\\d{1,2}:\\d{2}")
        private val LIVE_BADGE = Regex("(?i)етер|эфир|live")
        private val PROFILE_CHOOSER = Regex("Хто дивиться|Кто смотрит", RegexOption.IGNORE_CASE)
        private val SIDE_MENU = Regex("Змінити профіль|Сменить профиль", RegexOption.IGNORE_CASE)
        private val ACCOUNT_ITEM = Regex("Змінити профіль|Сменить профиль|Вийти|Выйти|Вийти з акаунта|Выйти из аккаунта|Акаунт|Аккаунт|Мій акаунт|Мой аккаунт|Тарифи|Тарифы", RegexOption.IGNORE_CASE)
        private const val SEARCH_ITEM = "searchItemView"
        private const val SEARCH_INPUT = "searchInput"
        private const val SEARCH_TAB = "Пошук"
        private const val HOME_ITEM = "catalogueItemView"
        private val BACK_TO_MAIN = setOf(MegogoScreen.PREVIEW, MegogoScreen.TV_PLAYER, MegogoScreen.VOD_PLAYER, MegogoScreen.DETAIL, MegogoScreen.OTHER)
        private val MENU_ORDER = listOf("profileItemView", "catalogueItemView", "searchItemView", "accountItemView", "exitItemView")
        private val MENU_ITEMS = listOf("searchItemView", "catalogueItemView", "profileItemView", "accountItemView", "tariffsItemView", "exitItemView", "settingsItemView", "mainItemView", "tvItemView", "favoritesItemView")
        private val PAYMENT_SCREEN = Regex("Спосіб оплати|Способ оплаты|Оплатити|Оплатить|Підтвердіть покупку|Підтвердити покупку|Номер картки|Введіть PIN|Введите PIN|PIN-код", RegexOption.IGNORE_CASE)
        private val PAY_BUTTON = Regex("Купити|Купить|Придбати|Підключити|Подключить|Оплат|Орендувати|Оренда|Підписк|Подписк|Оформити|Тариф|грн|₴", RegexOption.IGNORE_CASE)
        private val PRICE = Regex("\\d+\\s*(грн|₴)|Купити за|Оренда за", RegexOption.IGNORE_CASE)
        private const val TV_TAB = "Телеканали"
        private val TV_BLOCKED = listOf("catalogueItemView", "searchItemView")
        private val SIGN_IN = Regex("Для входу або реєстрації|Для входа или регистрации", RegexOption.IGNORE_CASE)
        private val PROMO = Regex("передплат|подписк|знижк|скидк", RegexOption.IGNORE_CASE)
        private const val OWNER_HOLD_MS = 3 * 60 * 1000L
        private const val PLAYER_ROW = "row_content"
        private val PLAYER_INFO = listOf("playbackActionsDock", "header_container")
        private val CHANNEL_PICKERS = listOf("channelsListView", "groupItemViewContainer", "miniPlayerSelector")
        private val BLOCKED = listOf("exitItemView", "accountItemView", "tariffsItemView", "profileItemView", "button_sign_in")

        @Volatile
        var instance: RemoteService? = null
            private set

        fun handleKey(key: String, owner: Boolean = false): String {
            val service = instance ?: return "remote off"
            if (Controller.mode != Mode.KINO) return "not kino"
            Controller.touch()
            if (owner) Controller.ownerTouch(OWNER_HOLD_MS)
            return service.press(key, owner)
        }

        fun handleText(text: String, owner: Boolean = false): String {
            val service = instance ?: return "remote off"
            if (Controller.mode != Mode.KINO) return "not kino"
            Controller.touch()
            if (owner) Controller.ownerTouch(OWNER_HOLD_MS)
            return service.type(text, owner)
        }
    }
}
