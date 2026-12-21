package ua.donutsclub.screen

import android.content.Context
import android.os.SystemClock
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.time.Instant
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.Properties
import kotlin.concurrent.thread

class CloudSync(context: Context) {
    private val app = context.applicationContext
    private val prefs = app.getSharedPreferences("cloud", Context.MODE_PRIVATE)
    private val config = loadConfig()

    @Volatile
    private var running = false
    private var idToken: String? = null
    private var tokenUntil = 0L
    private var lastWriteAt = 0L
    private var lastSent: Triple<Mode, Ps4State, String?>? = null
    private var lastRemoteSeq = -1L
    private var lastRemoteAt = 0L
    private var lastShotSeq = -1L

    fun start() {
        if (running) return
        if (config == null) {
            state = "off: no cloud.properties"
            return
        }
        running = true
        thread(name = "cloud-sync", isDaemon = true) { loop(config) }
    }

    fun stop() {
        running = false
    }

    private fun loop(cfg: Config) {
        while (running) {
            try {
                tick(cfg)
                state = "ok"
            } catch (e: Exception) {
                state = "error: ${e.message ?: e.javaClass.simpleName}"
                if (e is AuthException) idToken = null
            }
            try {
                Thread.sleep(pollDelay())
            } catch (_: InterruptedException) {
                return
            }
        }
    }

    private fun pollDelay(): Long = when {
        Controller.mode != Mode.KINO -> POLL_MS
        SystemClock.elapsedRealtime() - lastRemoteAt < REMOTE_ACTIVE_MS -> REMOTE_FAST_MS
        else -> REMOTE_IDLE_MS
    }

    private fun tick(cfg: Config) {
        val token = token(cfg)
        val applied = pullCommand(cfg, token)
        val now = SystemClock.elapsedRealtime()
        val current = Triple(Controller.mode, Controller.ps4View, Controller.problem)
        if (applied || current != lastSent || now - lastWriteAt >= HEARTBEAT_MS) {
            pushStatus(cfg, token, current.first, current.second, current.third)
            lastSent = current
            lastWriteAt = now
        }
    }

    private fun pullCommand(cfg: Config, token: String): Boolean {
        val res = request("GET", "${docUrl(cfg)}?mask.fieldPaths=command&mask.fieldPaths=remote&mask.fieldPaths=shot&mask.fieldPaths=access&mask.fieldPaths=volume", null, cfg, token)
        if (res.code == 404) return false
        res.check()
        val fields = JSONObject(res.body).optJSONObject("fields") ?: return false
        val serverNow = res.date ?: Instant.now()
        val access = fields.optJSONObject("access")?.optString("stringValue")
        Controller.tvOnly = access == "tv" || access == "tvall"
        Controller.anyChannel = access == "tvall"
        Controller.volumePercent = fields.optJSONObject("volume")?.optString("integerValue")?.toIntOrNull()?.takeIf { it in 0..100 } ?: Controller.DEFAULT_VOLUME
        val applied = applyCommand(fields, serverNow)
        applyRemote(fields, serverNow)
        applyShot(fields, serverNow, cfg, token)
        return applied
    }

    private fun applyShot(fields: JSONObject, serverNow: Instant, cfg: Config, token: String) {
        val shot = fields.optJSONObject("shot")?.optJSONObject("mapValue")?.optJSONObject("fields")
        if (shot == null) {
            if (lastShotSeq < 0) lastShotSeq = 0
            return
        }
        val seq = shot.optJSONObject("seq")?.optString("integerValue")?.toLongOrNull() ?: return
        val previous = lastShotSeq
        lastShotSeq = seq
        if (previous >= 0 && seq <= previous) return
        val at = shot.optJSONObject("at")?.optString("timestampValue")?.let { runCatching { Instant.parse(it) }.getOrNull() } ?: return
        if (serverNow.toEpochMilli() - at.toEpochMilli() > MAX_SHOT_AGE_MS) return
        val result = ScreenCapture.take()
        val doc = JSONObject()
            .put("seq", JSONObject().put("integerValue", seq.toString()))
            .put("mode", JSONObject().put("stringValue", Controller.mode.key))
        result.onSuccess {
            doc.put("jpeg", JSONObject().put("bytesValue", Base64.encodeToString(it.jpeg, Base64.NO_WRAP)))
                .put("width", JSONObject().put("integerValue", it.width.toString()))
                .put("height", JSONObject().put("integerValue", it.height.toString()))
        }.onFailure {
            doc.put("error", JSONObject().put("stringValue", (it.message ?: "screenshot failed").take(200)))
        }
        val write = JSONObject()
            .put("update", JSONObject().put("name", shotName(cfg)).put("fields", doc))
            .put("updateTransforms", JSONArray().put(JSONObject().put("fieldPath", "at").put("setToServerValue", "REQUEST_TIME")))
        val body = JSONObject().put("writes", JSONArray().put(write))
        request("POST", "https://firestore.googleapis.com/v1/projects/${cfg.projectId}/databases/(default)/documents:commit", body, cfg, token).check()
    }

    private fun applyRemote(fields: JSONObject, serverNow: Instant) {
        val remote = fields.optJSONObject("remote")?.optJSONObject("mapValue")?.optJSONObject("fields")
        if (remote == null) {
            if (lastRemoteSeq < 0) lastRemoteSeq = 0
            return
        }
        val seq = remote.optJSONObject("seq")?.optString("integerValue")?.toLongOrNull() ?: return
        val previous = lastRemoteSeq
        lastRemoteSeq = seq
        if (previous < 0 || seq <= previous) return
        val at = remote.optJSONObject("at")?.optString("timestampValue")?.let { runCatching { Instant.parse(it) }.getOrNull() } ?: return
        if (serverNow.toEpochMilli() - at.toEpochMilli() > MAX_REMOTE_AGE_MS) return
        lastRemoteAt = SystemClock.elapsedRealtime()
        val events = remote.optJSONObject("events")?.optJSONObject("arrayValue")?.optJSONArray("values") ?: return
        for (i in 0 until events.length()) {
            val event = events.optJSONObject(i)?.optJSONObject("mapValue")?.optJSONObject("fields") ?: continue
            val eventSeq = event.optJSONObject("seq")?.optString("integerValue")?.toLongOrNull() ?: continue
            if (eventSeq <= previous) continue
            val key = event.optJSONObject("key")?.optString("stringValue")
            val text = event.optJSONObject("text")?.optString("stringValue")
            val owner = event.optJSONObject("owner")?.optBoolean("booleanValue") == true
            when {
                key != null -> RemoteService.handleKey(key, owner)
                text != null -> RemoteService.handleText(text, owner)
            }
            Thread.sleep(REMOTE_GAP_MS)
        }
    }

    private fun applyCommand(fields: JSONObject, serverNow: Instant): Boolean {
        val command = fields.optJSONObject("command")?.optJSONObject("mapValue")?.optJSONObject("fields") ?: return false
        val seq = command.optJSONObject("seq")?.optString("integerValue")?.toLongOrNull() ?: return false
        val mode = Mode.from(command.optJSONObject("mode")?.optString("stringValue") ?: "") ?: return false
        val lastSeq = prefs.getLong(KEY_SEQ, 0L)
        if (seq <= lastSeq) return false
        prefs.edit().putLong(KEY_SEQ, seq).apply()
        val at = command.optJSONObject("at")?.optString("timestampValue")?.let { runCatching { Instant.parse(it) }.getOrNull() }
        if (at == null || serverNow.toEpochMilli() - at.toEpochMilli() > MAX_COMMAND_AGE_MS) return false
        Controller.setMode(mode)
        return true
    }

    private fun pushStatus(cfg: Config, token: String, mode: Mode, ps4: Ps4State, problem: String?) {
        val status = JSONObject()
            .put("mode", JSONObject().put("stringValue", mode.key))
            .put("ps4", JSONObject().put("stringValue", ps4.key))
            .put("idleIn", JSONObject().put("integerValue", Controller.secondsToIdle().toString()))
        if (problem != null) status.put("problem", JSONObject().put("stringValue", problem))
        val write = JSONObject()
            .put("update", JSONObject()
                .put("name", docName(cfg))
                .put("fields", JSONObject().put("status", JSONObject().put("mapValue", JSONObject().put("fields", status)))))
            .put("updateMask", JSONObject().put("fieldPaths", JSONArray().put("status")))
            .put("updateTransforms", JSONArray().put(JSONObject().put("fieldPath", "status.at").put("setToServerValue", "REQUEST_TIME")))
        val body = JSONObject().put("writes", JSONArray().put(write))
        request("POST", "https://firestore.googleapis.com/v1/projects/${cfg.projectId}/databases/(default)/documents:commit", body, cfg, token).check()
    }

    private fun token(cfg: Config): String {
        val cached = idToken
        if (cached != null && SystemClock.elapsedRealtime() < tokenUntil) return cached
        val body = JSONObject().put("email", cfg.email).put("password", cfg.password).put("returnSecureToken", true)
        val res = request("POST", "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${cfg.apiKey}", body, cfg, null)
        if (res.code != 200) throw AuthException("sign-in ${res.code} ${res.errorText()}")
        val json = JSONObject(res.body)
        val token = json.getString("idToken")
        val ttl = json.optString("expiresIn", "3600").toLongOrNull() ?: 3600L
        idToken = token
        tokenUntil = SystemClock.elapsedRealtime() + (ttl - 300).coerceAtLeast(60) * 1000
        return token
    }

    private fun request(method: String, url: String, body: JSONObject?, cfg: Config, token: String?): Response {
        val conn = URL(url).openConnection() as HttpURLConnection
        try {
            conn.requestMethod = method
            conn.connectTimeout = 8000
            conn.readTimeout = 8000
            conn.setRequestProperty("Referer", cfg.referer)
            if (token != null) conn.setRequestProperty("Authorization", "Bearer $token")
            if (body != null) {
                conn.doOutput = true
                conn.setRequestProperty("Content-Type", "application/json; charset=utf-8")
                conn.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
            val date = conn.getHeaderField("Date")?.let {
                runCatching { ZonedDateTime.parse(it, DateTimeFormatter.RFC_1123_DATE_TIME).toInstant() }.getOrNull()
            }
            return Response(code, text, date)
        } finally {
            conn.disconnect()
        }
    }

    private fun shotName(cfg: Config) = "projects/${cfg.projectId}/databases/(default)/documents/projector/shot"

    private fun docName(cfg: Config) = "projects/${cfg.projectId}/databases/(default)/documents/projector/main"

    private fun docUrl(cfg: Config) = "https://firestore.googleapis.com/v1/${docName(cfg)}"

    private fun loadConfig(): Config? {
        val props = Properties()
        try {
            app.assets.open("cloud.properties").use { props.load(it) }
        } catch (_: Exception) {
            return null
        }
        val apiKey = props.getProperty("apiKey")?.trim().orEmpty()
        val projectId = props.getProperty("projectId")?.trim().orEmpty()
        val email = props.getProperty("email")?.trim().orEmpty()
        val password = props.getProperty("password")?.trim().orEmpty()
        val referer = props.getProperty("referer")?.trim().orEmpty().ifEmpty { "https://donutsclub.kr.ua/" }
        if (apiKey.isEmpty() || projectId.isEmpty() || email.isEmpty() || password.isEmpty()) return null
        return Config(apiKey, projectId, email, password, referer)
    }

    private data class Config(val apiKey: String, val projectId: String, val email: String, val password: String, val referer: String)

    private class AuthException(message: String) : Exception(message)

    private class Response(val code: Int, val body: String, val date: Instant?) {
        fun errorText(): String = runCatching { JSONObject(body).getJSONObject("error").getString("message") }.getOrDefault(body.take(200))

        fun check() {
            if (code == 401) throw AuthException("firestore $code ${errorText()}")
            if (code !in 200..299) throw Exception("firestore $code ${errorText()}")
        }
    }

    companion object {
        private const val POLL_MS = 2000L
        private const val HEARTBEAT_MS = 30_000L
        private const val MAX_COMMAND_AGE_MS = 10 * 60_000L
        private const val KEY_SEQ = "lastSeq"
        private const val REMOTE_FAST_MS = 700L
        private const val REMOTE_IDLE_MS = 2000L
        private const val REMOTE_ACTIVE_MS = 3 * 60_000L
        private const val MAX_REMOTE_AGE_MS = 20_000L
        private const val REMOTE_GAP_MS = 250L
        private const val MAX_SHOT_AGE_MS = 60_000L

        @Volatile
        var state: String = "starting"
            private set
    }
}
