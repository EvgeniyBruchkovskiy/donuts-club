package ua.donutsclub.screen

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.os.SystemClock

object Controller {
    const val IDLE_TIMEOUT_MS = 20 * 60 * 1000L
    const val DEFAULT_VOLUME = 85
    private const val MEGOGO_PACKAGE = "com.megogo.application"
    private val HDMI_COMPONENT = ComponentName("com.softwinner.awlivetv", "com.softwinner.awlivetv.MainActivity")

    @Volatile
    var mode: Mode = Mode.IDLE
        private set

    @Volatile
    var ps4: Ps4State = Ps4State.UNKNOWN
        private set

    @Volatile
    var hdmiSignal: Boolean? = null
        private set

    val ps4View: Ps4State
        get() = if (mode == Mode.PS && hdmiSignal == true) Ps4State.AWAKE else ps4

    @Volatile
    var tvOnly: Boolean = false

    @Volatile
    var anyChannel: Boolean = false

    @Volatile
    var volumePercent: Int = DEFAULT_VOLUME

    val accessKey: String
        get() = when {
            !tvOnly -> "all"
            anyChannel -> "tvall"
            else -> "tv"
        }

    @Volatile
    var problem: String? = null

    @Volatile
    var kinoSince: Long = 0L
        private set

    @Volatile
    private var lastActivityAt: Long = SystemClock.elapsedRealtime()

    private lateinit var app: Context
    private val main = Handler(Looper.getMainLooper())
    private var overlay: PsOverlay? = null
    private var kinoOverlay: KinoOverlay? = null
    private var blockOverlay: KinoOverlay? = null
    private var muted: Boolean? = null

    @Volatile
    var channelBlock: Cover? = null
        private set

    @Volatile
    private var ownerUntil = 0L

    val ownerActive: Boolean
        get() = SystemClock.elapsedRealtime() < ownerUntil

    fun ownerTouch(holdMs: Long) {
        ownerUntil = SystemClock.elapsedRealtime() + holdMs
    }

    fun init(context: Context) {
        if (!::app.isInitialized) {
            app = context.applicationContext
            main.post { if (muted == null) mute(false) }
        }
        Channels.init(app)
    }

    fun touch() {
        lastActivityAt = SystemClock.elapsedRealtime()
    }

    fun setMode(target: Mode) {
        val entering = target == Mode.KINO && mode != Mode.KINO
        if (target != Mode.KINO) blockChannel(null)
        mode = target
        hdmiSignal = null
        problem = null
        if (entering) kinoSince = SystemClock.elapsedRealtime()
        touch()
        holdVolume()
        main.post {
            when (target) {
                Mode.IDLE -> {
                    hideOverlay()
                    hideKinoWait()
                    openIdle()
                }
                Mode.PS -> {
                    hideKinoWait()
                    openHdmi()
                    updateOverlay()
                }
                Mode.KINO -> {
                    hideOverlay()
                    if (entering) showKinoWait(false)
                    openMegogo()
                }
            }
        }
    }

    fun showKinoWait(error: Boolean) {
        if (!::app.isInitialized) return
        main.post {
            if (mode != Mode.KINO) return@post
            val current = kinoOverlay ?: KinoOverlay(app).also { kinoOverlay = it }
            current.show(error)
        }
    }

    fun blockChannel(cover: Cover?) {
        if (!::app.isInitialized || channelBlock == cover) return
        channelBlock = cover
        main.post {
            when {
                cover == null || mode != Mode.KINO -> {
                    blockOverlay?.hide()
                    mute(false)
                }
                cover == Cover.SOUND -> {
                    blockOverlay?.hide()
                    mute(true)
                }
                else -> {
                    val current = blockOverlay ?: KinoOverlay(app).also { blockOverlay = it }
                    current.showBlocked(cover == Cover.FULL)
                    mute(true)
                }
            }
        }
    }

    fun holdVolume() {
        if (!::app.isInitialized || mode == Mode.IDLE || muted == true) return
        val audio = app.getSystemService(android.media.AudioManager::class.java) ?: return
        val stream = android.media.AudioManager.STREAM_MUSIC
        try {
            if (audio.isStreamMute(stream)) return
            val target = (audio.getStreamMaxVolume(stream) * volumePercent + 50) / 100
            if (audio.getStreamVolume(stream) != target) audio.setStreamVolume(stream, target, 0)
        } catch (_: Exception) {
        }
    }

    private fun mute(on: Boolean) {
        if (muted == on) return
        muted = on
        val audio = app.getSystemService(android.media.AudioManager::class.java) ?: return
        try {
            audio.adjustStreamVolume(android.media.AudioManager.STREAM_MUSIC, if (on) android.media.AudioManager.ADJUST_MUTE else android.media.AudioManager.ADJUST_UNMUTE, 0)
        } catch (_: Exception) {
        }
    }

    fun hideKinoWait() {
        main.post { kinoOverlay?.hide() }
    }

    fun onIdleVisible() {
        blockChannel(null)
        mode = Mode.IDLE
        hdmiSignal = null
        problem = null
        touch()
        main.post {
            hideOverlay()
            kinoOverlay?.hide()
        }
    }

    fun onPs4State(state: Ps4State) {
        ps4 = state
        if (mode == Mode.PS && state == Ps4State.AWAKE) touch()
        main.post { updateOverlay() }
    }

    fun onHdmiSignal(present: Boolean) {
        if (mode != Mode.PS) return
        hdmiSignal = present
        if (present) touch()
        main.post { updateOverlay() }
    }

    fun checkIdleTimeout() {
        if (secondsToIdle() == 0) setMode(Mode.IDLE)
    }

    fun secondsToIdle(): Int {
        if (mode == Mode.IDLE) return -1
        if (mode == Mode.PS && hdmiSignal == null && ps4 != Ps4State.AWAKE && ps4 != Ps4State.STANDBY) return -1
        val left = IDLE_TIMEOUT_MS - (SystemClock.elapsedRealtime() - lastActivityAt)
        return if (left <= 0) 0 else (left / 1000).toInt().coerceAtLeast(1)
    }

    fun shutdown() {
        blockChannel(null)
        main.post {
            hideOverlay()
            kinoOverlay?.hide()
        }
    }

    private fun updateOverlay() {
        if (needsPsHint()) showOverlay() else hideOverlay()
    }

    private fun needsPsHint(): Boolean {
        if (mode != Mode.PS) return false
        return when (hdmiSignal) {
            true -> false
            false -> true
            null -> ps4 == Ps4State.STANDBY
        }
    }

    private fun showOverlay() {
        if (!::app.isInitialized) return
        val current = overlay ?: PsOverlay(app).also { overlay = it }
        current.show()
    }

    private fun hideOverlay() {
        overlay?.hide()
    }

    private fun openIdle() {
        launch(
            Intent(app, IdleActivity::class.java).addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
            )
        )
    }

    private fun openHdmi() {
        launch(Intent().setComponent(HDMI_COMPONENT).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    private fun openMegogo() {
        val pm = app.packageManager
        val intent = pm.getLeanbackLaunchIntentForPackage(MEGOGO_PACKAGE)
            ?: pm.getLaunchIntentForPackage(MEGOGO_PACKAGE)
            ?: return
        launch(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    private fun launch(intent: Intent) {
        if (!::app.isInitialized) return
        try {
            app.startActivity(intent)
        } catch (_: Exception) {
        }
    }
}
