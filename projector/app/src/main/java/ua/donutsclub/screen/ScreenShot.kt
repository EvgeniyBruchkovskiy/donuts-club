package ua.donutsclub.screen

import android.accessibilityservice.AccessibilityService
import android.graphics.Bitmap
import android.os.Build
import android.view.Display
import java.io.ByteArrayOutputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class ScreenShot(val jpeg: ByteArray, val width: Int, val height: Int)

object ScreenCapture {
    private const val MAX_WIDTH = 1280
    private const val QUALITY = 72
    private const val TIMEOUT_S = 6L

    fun take(): Result<ScreenShot> {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return Result.failure(IllegalStateException("android too old"))
        val service = RemoteService.instance ?: return Result.failure(IllegalStateException("accessibility service off"))
        val latch = CountDownLatch(1)
        var outcome: Result<ScreenShot> = Result.failure(IllegalStateException("timeout"))
        service.takeScreenshot(Display.DEFAULT_DISPLAY, service.mainExecutor, object : AccessibilityService.TakeScreenshotCallback {
            override fun onSuccess(result: AccessibilityService.ScreenshotResult) {
                outcome = runCatching {
                    val buffer = result.hardwareBuffer
                    val hardware = Bitmap.wrapHardwareBuffer(buffer, result.colorSpace) ?: error("empty screenshot")
                    val bitmap = hardware.copy(Bitmap.Config.ARGB_8888, false)
                    buffer.close()
                    encode(bitmap)
                }
                latch.countDown()
            }

            override fun onFailure(errorCode: Int) {
                outcome = Result.failure(IllegalStateException("screenshot error $errorCode"))
                latch.countDown()
            }
        })
        latch.await(TIMEOUT_S, TimeUnit.SECONDS)
        return outcome
    }

    private fun encode(source: Bitmap): ScreenShot {
        val bitmap = if (source.width > MAX_WIDTH) {
            Bitmap.createScaledBitmap(source, MAX_WIDTH, source.height * MAX_WIDTH / source.width, true)
        } else {
            source
        }
        val out = ByteArrayOutputStream()
        bitmap.compress(Bitmap.CompressFormat.JPEG, QUALITY, out)
        return ScreenShot(out.toByteArray(), bitmap.width, bitmap.height)
    }
}
