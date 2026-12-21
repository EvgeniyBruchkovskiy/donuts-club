package ua.donutsclub.screen

import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStream
import java.net.InetSocketAddress
import java.net.URLDecoder
import java.net.ServerSocket
import java.net.Socket
import kotlin.concurrent.thread

class HttpServer(private val port: Int) {
    @Volatile
    private var running = false

    @Volatile
    private var socket: ServerSocket? = null

    fun start() {
        if (running) return
        running = true
        thread(name = "http-server", isDaemon = true) {
            while (running) {
                try {
                    val server = ServerSocket()
                    server.reuseAddress = true
                    server.bind(InetSocketAddress(port))
                    socket = server
                    while (running) {
                        val client = server.accept()
                        thread(isDaemon = true) { handle(client) }
                    }
                } catch (_: Exception) {
                    closeSocket()
                    if (running) Thread.sleep(2000)
                }
            }
        }
    }

    fun stop() {
        running = false
        closeSocket()
    }

    private fun closeSocket() {
        try {
            socket?.close()
        } catch (_: Exception) {
        }
        socket = null
    }

    private fun handle(client: Socket) {
        try {
            client.use { connection ->
                connection.soTimeout = 5000
                val reader = BufferedReader(InputStreamReader(connection.getInputStream(), Charsets.UTF_8))
                val requestLine = reader.readLine() ?: return
                while (true) {
                    val header = reader.readLine() ?: break
                    if (header.isEmpty()) break
                }
                val target = requestLine.split(" ").getOrNull(1) ?: "/"
                val path = target.substringBefore('?')
                val query = target.substringAfter('?', "")
                val out = connection.getOutputStream()
                when {
                    path == "/" -> respond(out, 200, "text/html; charset=utf-8", WebPage.HTML)
                    path == "/status" -> respond(out, 200, JSON, statusJson())
                    path.startsWith("/mode/") -> {
                        val target = Mode.from(path.removePrefix("/mode/").trimEnd('/'))
                        if (target == null) {
                            respond(out, 404, JSON, "{\"error\":\"unknown mode\"}")
                        } else {
                            Controller.setMode(target)
                            respond(out, 200, JSON, statusJson())
                        }
                    }
                    path == "/nodes" -> respond(out, 200, "text/plain; charset=utf-8", RemoteService.instance?.dumpNodes() ?: "remote off")
                    path == "/shot.jpg" -> {
                        val shot = ScreenCapture.take()
                        shot.onSuccess { respondBytes(out, 200, "image/jpeg", it.jpeg) }
                            .onFailure { respond(out, 503, JSON, "{\"error\":${JSONObject.quote(it.message ?: "failed")}}") }
                    }
                    path.startsWith("/remote/") -> {
                        val result = RemoteService.handleKey(path.removePrefix("/remote/").trimEnd('/'))
                        respond(out, 200, JSON, "{\"result\":${JSONObject.quote(result)}}")
                    }
                    path == "/text" -> {
                        val text = query.split('&').firstOrNull { it.startsWith("t=") }?.removePrefix("t=")
                            ?.let { URLDecoder.decode(it, "UTF-8") }.orEmpty().take(100)
                        respond(out, 200, JSON, "{\"result\":${JSONObject.quote(RemoteService.handleText(text))}}")
                    }
                    else -> respond(out, 404, "text/plain; charset=utf-8", "Not found")
                }
            }
        } catch (_: Exception) {
        }
    }

    private fun statusJson(): String =
        "{\"mode\":\"${Controller.mode.key}\",\"ps4\":\"${Controller.ps4View.key}\",\"idleIn\":${Controller.secondsToIdle()},\"hdmi\":${Controller.hdmiSignal},\"access\":\"${Controller.accessKey}\",\"volume\":${Controller.volumePercent},\"problem\":${Controller.problem?.let { JSONObject.quote(it) } ?: "null"},\"cloud\":${JSONObject.quote(CloudSync.state)},\"screen\":${KinoGuard.lastScreen?.let { JSONObject.quote(it.name) } ?: "null"},\"channel\":${KinoGuard.lastChannel?.let { JSONObject.quote(it) } ?: "null"},\"cover\":${Controller.channelBlock?.let { JSONObject.quote(it.name) } ?: "null"}}"

    private fun respond(out: OutputStream, code: Int, type: String, body: String) {
        respondBytes(out, code, type, body.toByteArray(Charsets.UTF_8))
    }

    private fun respondBytes(out: OutputStream, code: Int, type: String, bytes: ByteArray) {
        val reason = if (code == 200) "OK" else "Not Found"
        val head = "HTTP/1.1 $code $reason\r\n" +
            "Content-Type: $type\r\n" +
            "Content-Length: ${bytes.size}\r\n" +
            "Cache-Control: no-store\r\n" +
            "Access-Control-Allow-Origin: *\r\n" +
            "Connection: close\r\n\r\n"
        out.write(head.toByteArray(Charsets.UTF_8))
        out.write(bytes)
        out.flush()
    }

    private companion object {
        const val JSON = "application/json; charset=utf-8"
    }
}
