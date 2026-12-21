package ua.donutsclub.screen

import android.os.SystemClock

object KinoGuard {
    private const val LOADING_LIMIT_MS = 45_000L
    private const val CLOSED_LIMIT_MS = 20_000L
    private const val ACTION_GAP_MS = 1_800L
    private const val STRAY_MS = 20_000L

    private var waitingSince = 0L
    private var lastAction = 0L
    private var session = 0L
    private var readyAt = 0L
    private var lastChannel: String? = null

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
        }
        val screen = service.classify()
        when (screen) {
            MegogoScreen.PROMO -> act(now) { service.goBack() }
            MegogoScreen.SIGN_IN -> report("megogo_signed_out")
            MegogoScreen.PROFILES -> if (now - readyAt < STRAY_MS) correct(now) { service.goBack() } else report("megogo_profile")
            MegogoScreen.SEARCH, MegogoScreen.MENU -> if (Controller.tvOnly) correct(now) { if (!service.goHome()) service.goBack() }
            MegogoScreen.DETAIL -> if (Controller.tvOnly) correct(now) { service.goBack() }
            MegogoScreen.MAIN_OTHER -> if (Controller.tvOnly) correct(now) { service.selectTvTab() }
            else -> Unit
        }
        if (screen == MegogoScreen.PROFILES && now - readyAt < STRAY_MS) return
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
            Controller.showKinoWait(true)
            return
        }
        if (waitingSince == 0L) waitingSince = now
        val waited = now - waitingSince
        when {
            screen == MegogoScreen.NONE && waited > CLOSED_LIMIT_MS -> {
                report("megogo_closed")
                Controller.showKinoWait(true)
            }
            waited > LOADING_LIMIT_MS -> {
                report("megogo_loading")
                Controller.showKinoWait(true)
            }
        }
    }

    private fun guardChannel(service: RemoteService, screen: MegogoScreen) {
        if (!Controller.tvOnly) {
            Controller.blockChannel(null)
            return
        }
        nextDelayMs = 700L
        if (screen != MegogoScreen.TV_PLAYER && screen != MegogoScreen.MAIN_TV) return
        service.currentChannel()?.let { lastChannel = it }
        val channel = lastChannel ?: return
        Controller.blockChannel(if (Channels.isAllowed(channel)) null else screen == MegogoScreen.TV_PLAYER)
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
