package ua.donutsclub.screen

import android.os.SystemClock

object KinoGuard {
    private const val LOADING_LIMIT_MS = 45_000L
    private const val CLOSED_LIMIT_MS = 20_000L
    private const val ACTION_GAP_MS = 1_800L
    private const val STRAY_MS = 20_000L
    private const val PICKING_MS = 20_000L

    private var waitingSince = 0L
    private var lastAction = 0L
    private var session = 0L
    private var readyAt = 0L
    private var wasPicking = false
    private var revealPending = true
    @Volatile
    var lastChannel: String? = null
        private set

    @Volatile
    var lastScreen: MegogoScreen? = null
        private set

    @Volatile
    var nextDelayMs = 1_500L
        private set

    fun tick() {
        nextDelayMs = 1_500L
        if (Controller.mode != Mode.KINO) {
            Controller.blockChannel(null)
            waitingSince = 0L
            nextDelayMs = 2_000L
            return
        }
        val service = RemoteService.instance ?: return
        val now = SystemClock.elapsedRealtime()
        if (session != Controller.kinoSince) {
            session = Controller.kinoSince
            waitingSince = Controller.kinoSince
            lastChannel = null
            revealPending = true
        }
        val screen = service.classify()
        lastScreen = screen
        val owner = Controller.ownerActive
        val guard = Controller.tvOnly && !owner
        val stray = !owner && now - readyAt < STRAY_MS
        when (screen) {
            MegogoScreen.PROMO -> if (!owner) act(now) { service.goBack() }
            MegogoScreen.SIGN_IN -> report("megogo_signed_out")
            MegogoScreen.PROFILES -> if (stray) correct(now) { service.goBack() } else report("megogo_profile")
            MegogoScreen.SEARCH, MegogoScreen.MENU -> if (guard) correct(now) { if (!service.goHome()) service.goBack() }
            MegogoScreen.DETAIL -> if (guard) correct(now) { service.goBack() }
            MegogoScreen.MAIN_OTHER -> if (guard) correct(now) { service.selectTvTab() }
            else -> Unit
        }
        if (screen == MegogoScreen.PROFILES && stray) return
        val ready = screen !in setOf(MegogoScreen.NONE, MegogoScreen.LOADING, MegogoScreen.PROMO, MegogoScreen.SIGN_IN, MegogoScreen.PROFILES)
        if (ready) {
            readyAt = now
            waitingSince = 0L
            Controller.problem = null
            Controller.hideKinoWait()
            if (nextDelayMs == 1_500L) nextDelayMs = 4_000L
            guardChannel(service, screen)
            return
        }
        if (screen == MegogoScreen.SIGN_IN || screen == MegogoScreen.PROFILES) {
            waitScreen(owner)
            return
        }
        if (waitingSince == 0L) waitingSince = now
        val waited = now - waitingSince
        when {
            screen == MegogoScreen.NONE && waited > CLOSED_LIMIT_MS -> {
                report("megogo_closed")
                waitScreen(owner)
            }
            waited > LOADING_LIMIT_MS -> {
                report("megogo_loading")
                waitScreen(owner)
            }
        }
    }

    private fun guardChannel(service: RemoteService, screen: MegogoScreen) {
        if (!Controller.tvOnly || Controller.anyChannel) {
            Controller.blockChannel(null)
            return
        }
        nextDelayMs = 700L
        if (screen !in setOf(MegogoScreen.TV_PLAYER, MegogoScreen.MAIN_TV, MegogoScreen.PREVIEW)) return
        val pickerOpen = screen == MegogoScreen.TV_PLAYER && service.channelPickerOpen()
        val picking = pickerOpen && SystemClock.elapsedRealtime() - service.focusMovedAt < PICKING_MS
        if (wasPicking && !pickerOpen) {
            lastChannel = null
            revealPending = true
        }
        wasPicking = pickerOpen
        if (!pickerOpen && screen != MegogoScreen.PREVIEW) {
            val name = service.currentChannel()
            if (name != null) {
                lastChannel = name
                revealPending = false
            } else if (screen == MegogoScreen.TV_PLAYER && service.playerInfoShown() && lastChannel != null) {
                lastChannel = null
                revealPending = true
            }
        }
        val channel = lastChannel
        if (channel == null && revealPending && screen == MegogoScreen.TV_PLAYER && !pickerOpen && !Controller.ownerActive && !service.playerInfoShown()) {
            revealPending = false
            service.revealPlayerInfo()
        }
        if (channel == null) {
            if (screen != MegogoScreen.MAIN_TV) Controller.blockChannel(if (picking || Controller.ownerActive) Cover.SOUND else Cover.FULL)
            return
        }
        Controller.blockChannel(
            when {
                Channels.isAllowed(channel) -> null
                picking || Controller.ownerActive -> Cover.SOUND
                screen == MegogoScreen.MAIN_TV -> Cover.TOP
                else -> Cover.FULL
            }
        )
    }

    private fun waitScreen(owner: Boolean) {
        if (owner) Controller.hideKinoWait() else Controller.showKinoWait(true)
    }

    private fun report(problem: String) {
        Controller.problem = problem
    }

    private fun correct(now: Long, action: () -> Unit) {
        act(now, action)
        nextDelayMs = 600L
    }

    private fun act(now: Long, action: () -> Unit) {
        if (now - lastAction < ACTION_GAP_MS) return
        lastAction = now
        action()
    }
}
