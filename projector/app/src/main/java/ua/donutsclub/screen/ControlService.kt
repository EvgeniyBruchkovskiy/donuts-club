package ua.donutsclub.screen

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioManager
import android.net.wifi.WifiManager
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import java.net.InetAddress
import kotlin.concurrent.thread

class ControlService : Service() {
    private val server = HttpServer(PORT)
    private lateinit var cloud: CloudSync
    private val main = Handler(Looper.getMainLooper())

    @Volatile
    private var running = false
    private var wifiLock: WifiManager.WifiLock? = null
    private var screenLock: PowerManager.WakeLock? = null
    private val signalReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            val extras = intent.extras ?: return
            val signal = (extras.get("signal_id") as? Number)?.toInt() ?: return
            val width = (extras.get("hsize") as? Number)?.toInt() ?: 0
            Controller.onHdmiSignal(signal != 0 || width > 0)
        }
    }

    override fun onCreate() {
        super.onCreate()
        Controller.init(this)
        startForeground(NOTIFICATION_ID, buildNotification())
        acquireWifiLock()
        acquireScreenLock()
        registerReceiver(signalReceiver, IntentFilter(ACTION_SIGNAL_CHANGE))
        server.start()
        cloud = CloudSync(this)
        cloud.start()
        running = true
        thread(name = "ps4-monitor", isDaemon = true) { monitor() }
        thread(name = "kino-guard", isDaemon = true) { guard() }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_BOOT) {
            main.postDelayed({ Controller.setMode(Mode.IDLE) }, BOOT_DELAY_MS)
        }
        return START_STICKY
    }

    override fun onDestroy() {
        running = false
        server.stop()
        if (::cloud.isInitialized) cloud.stop()
        try {
            unregisterReceiver(signalReceiver)
        } catch (_: Exception) {
        }
        Controller.shutdown()
        wifiLock?.let { if (it.isHeld) it.release() }
        screenLock?.let { if (it.isHeld) it.release() }
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    @Suppress("DEPRECATION")
    private fun acquireScreenLock() {
        val power = getSystemService(PowerManager::class.java) ?: return
        screenLock = power.newWakeLock(PowerManager.SCREEN_BRIGHT_WAKE_LOCK, "donuts:screen").apply {
            setReferenceCounted(false)
            acquire()
        }
    }

    private fun monitor() {
        val audio = getSystemService(AudioManager::class.java)
        while (running) {
            try {
                Controller.onPs4State(Ps4Probe.probe(broadcastAddress()))
                if (Controller.mode == Mode.KINO && audio.isMusicActive) Controller.touch()
                if (Controller.mode == Mode.PS && Controller.hdmiSignal == true) Controller.touch()
                Controller.checkIdleTimeout()
                Controller.holdVolume()
            } catch (_: Exception) {
            }
            try {
                Thread.sleep(POLL_MS)
            } catch (_: InterruptedException) {
                return
            }
        }
    }

    private fun guard() {
        while (running) {
            try {
                KinoGuard.tick()
            } catch (_: Exception) {
            }
            try {
                Thread.sleep(KinoGuard.nextDelayMs)
            } catch (_: InterruptedException) {
                return
            }
        }
    }

    @Suppress("DEPRECATION")
    private fun broadcastAddress(): InetAddress? {
        return try {
            val wifi = applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
            val dhcp = wifi.dhcpInfo ?: return null
            if (dhcp.ipAddress == 0) return null
            val mask = if (dhcp.netmask == 0) 0x00FFFFFF else dhcp.netmask
            val broadcast = (dhcp.ipAddress and mask) or mask.inv()
            val bytes = ByteArray(4) { index -> (broadcast shr (index * 8)).toByte() }
            InetAddress.getByAddress(bytes)
        } catch (_: Exception) {
            null
        }
    }

    @Suppress("DEPRECATION")
    private fun acquireWifiLock() {
        try {
            val wifi = applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
            wifiLock = wifi.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "dc-screen").apply {
                setReferenceCounted(false)
                acquire()
            }
        } catch (_: Exception) {
        }
    }

    private fun buildNotification(): Notification {
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_ID, "Керування проектором", NotificationManager.IMPORTANCE_MIN)
        )
        return Notification.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle("Donuts Club Screen")
            .setContentText("Керування проектором, порт $PORT")
            .setOngoing(true)
            .build()
    }

    companion object {
        const val ACTION_BOOT = "ua.donutsclub.screen.BOOT"
        private const val ACTION_SIGNAL_CHANGE = "android.intent.action.TIF_SIGNAL_CHANGE"
        const val PORT = 8080
        private const val NOTIFICATION_ID = 1
        private const val CHANNEL_ID = "control"
        private const val POLL_MS = 3000L
        private const val BOOT_DELAY_MS = 8000L

        fun start(context: Context, action: String? = null) {
            val intent = Intent(context, ControlService::class.java)
            if (action != null) intent.action = action
            context.startForegroundService(intent)
        }
    }
}
