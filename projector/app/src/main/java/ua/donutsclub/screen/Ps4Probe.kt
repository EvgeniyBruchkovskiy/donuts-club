package ua.donutsclub.screen

import android.os.SystemClock
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress

object Ps4Probe {
    private const val PORT = 987
    private const val TIMEOUT_MS = 1200
    private val REQUEST = "SRCH * HTTP/1.1\ndevice-discovery-protocol-version:00020020\n".toByteArray(Charsets.UTF_8)

    @Volatile
    private var known: InetAddress? = null

    fun probe(broadcast: InetAddress?): Ps4State {
        known?.let { address ->
            ask(address)?.let { return it }
            known = null
        }
        val target = broadcast ?: InetAddress.getByName("255.255.255.255")
        return ask(target) ?: Ps4State.OFFLINE
    }

    private fun ask(address: InetAddress): Ps4State? {
        return try {
            DatagramSocket().use { socket ->
                socket.broadcast = true
                socket.soTimeout = TIMEOUT_MS
                socket.send(DatagramPacket(REQUEST, REQUEST.size, address, PORT))
                val buffer = ByteArray(2048)
                val deadline = SystemClock.elapsedRealtime() + TIMEOUT_MS
                var result: Ps4State? = null
                while (result == null && SystemClock.elapsedRealtime() < deadline) {
                    val packet = DatagramPacket(buffer, buffer.size)
                    socket.receive(packet)
                    val text = String(packet.data, 0, packet.length, Charsets.UTF_8)
                    val firstLine = text.lineSequence().firstOrNull().orEmpty()
                    if (!firstLine.startsWith("HTTP/1.1")) continue
                    known = packet.address
                    result = when {
                        firstLine.contains(" 200") -> Ps4State.AWAKE
                        firstLine.contains(" 620") -> Ps4State.STANDBY
                        else -> null
                    }
                }
                result
            }
        } catch (_: Exception) {
            null
        }
    }
}
