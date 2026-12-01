package ua.donutsclub.screen

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.Shader
import android.view.View
import android.view.animation.LinearInterpolator
import kotlin.math.min
import kotlin.math.sin

class GamepadView(context: Context) : View(context) {
    private val body = Path().apply {
        moveTo(52f, 18f)
        lineTo(148f, 18f)
        cubicTo(170f, 18f, 182f, 26f, 188f, 48f)
        cubicTo(196f, 78f, 200f, 104f, 190f, 118f)
        cubicTo(182f, 130f, 164f, 128f, 156f, 116f)
        cubicTo(148f, 104f, 140f, 92f, 128f, 90f)
        lineTo(72f, 90f)
        cubicTo(60f, 92f, 52f, 104f, 44f, 116f)
        cubicTo(36f, 128f, 18f, 130f, 10f, 118f)
        cubicTo(0f, 104f, 4f, 78f, 12f, 48f)
        cubicTo(18f, 26f, 30f, 18f, 52f, 18f)
        close()
    }
    private val fill = Paint(Paint.ANTI_ALIAS_FLAG)
    private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
    private val text = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        textAlign = Paint.Align.CENTER
        typeface = Fonts.get(context, 900)
    }
    private val emoji = Paint(Paint.ANTI_ALIAS_FLAG).apply { textAlign = Paint.Align.CENTER }
    private val glow = Paint(Paint.ANTI_ALIAS_FLAG)
    private var phase = 0f

    private val animator = ValueAnimator.ofFloat(0f, 1f).apply {
        duration = CYCLE_MS
        repeatCount = ValueAnimator.INFINITE
        interpolator = LinearInterpolator()
        addUpdateListener {
            phase = it.animatedValue as Float
            invalidate()
        }
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        animator.start()
    }

    override fun onDetachedFromWindow() {
        animator.cancel()
        super.onDetachedFromWindow()
    }

    override fun onDraw(canvas: Canvas) {
        val scale = min(width / W, height / H)
        canvas.save()
        canvas.translate((width - W * scale) / 2f, (height - H * scale) / 2f)
        canvas.scale(scale, scale)

        fill.color = BODY
        canvas.drawPath(body, fill)
        stroke.color = EDGE
        stroke.strokeWidth = 1.6f
        canvas.drawPath(body, stroke)

        fill.color = PAD
        canvas.drawRoundRect(RectF(70f, 24f, 130f, 58f), 6f, 6f, fill)
        canvas.drawRoundRect(RectF(70f, 24f, 130f, 58f), 6f, 6f, stroke)

        fill.color = SMALL
        canvas.drawRoundRect(RectF(58f, 25f, 64f, 33f), 3f, 3f, fill)
        canvas.drawRoundRect(RectF(136f, 25f, 142f, 33f), 3f, 3f, fill)

        drawDpad(canvas, 42f, 50f)
        drawFaceButtons(canvas, 158f, 50f)
        drawStick(canvas, 74f, 74f)
        drawStick(canvas, 126f, 74f)
        drawPsButton(canvas, PS_X, PS_Y)
        drawFinger(canvas)

        canvas.restore()
    }

    private fun drawDpad(canvas: Canvas, cx: Float, cy: Float) {
        fill.color = KEY
        val arm = 10f
        val half = 4.2f
        canvas.drawRoundRect(RectF(cx - half, cy - arm - half, cx + half, cy + arm + half), 2f, 2f, fill)
        canvas.drawRoundRect(RectF(cx - arm - half, cy - half, cx + arm + half, cy + half), 2f, 2f, fill)
    }

    private fun drawFaceButtons(canvas: Canvas, cx: Float, cy: Float) {
        val r = 5.6f
        val spots = listOf(
            Triple(cx, cy - 12f, 0xFF6FD6B8.toInt()),
            Triple(cx + 12f, cy, 0xFFFF7A8A.toInt()),
            Triple(cx, cy + 12f, 0xFF8FB4FF.toInt()),
            Triple(cx - 12f, cy, 0xFFE59BE8.toInt())
        )
        spots.forEachIndexed { index, (x, y, color) ->
            fill.color = KEY
            canvas.drawCircle(x, y, r, fill)
            stroke.color = color
            stroke.strokeWidth = 1.1f
            when (index) {
                0 -> {
                    val p = Path().apply {
                        moveTo(x, y - 2.6f)
                        lineTo(x + 2.5f, y + 1.8f)
                        lineTo(x - 2.5f, y + 1.8f)
                        close()
                    }
                    canvas.drawPath(p, stroke)
                }
                1 -> canvas.drawCircle(x, y, 2.4f, stroke)
                2 -> {
                    canvas.drawLine(x - 2.2f, y - 2.2f, x + 2.2f, y + 2.2f, stroke)
                    canvas.drawLine(x - 2.2f, y + 2.2f, x + 2.2f, y - 2.2f, stroke)
                }
                else -> canvas.drawRect(x - 2.1f, y - 2.1f, x + 2.1f, y + 2.1f, stroke)
            }
        }
    }

    private fun drawStick(canvas: Canvas, cx: Float, cy: Float) {
        fill.color = KEY
        canvas.drawCircle(cx, cy, 11f, fill)
        fill.color = STICK
        canvas.drawCircle(cx, cy, 8f, fill)
        stroke.color = EDGE
        stroke.strokeWidth = 1f
        canvas.drawCircle(cx, cy, 8f, stroke)
    }

    private fun drawPsButton(canvas: Canvas, cx: Float, cy: Float) {
        for (offset in floatArrayOf(0f, 0.5f)) {
            val p = (phase + offset) % 1f
            stroke.color = Brand.PINK
            stroke.alpha = ((1f - p) * 220).toInt()
            stroke.strokeWidth = 2f
            canvas.drawCircle(cx, cy, 7f + 30f * p, stroke)
        }
        stroke.alpha = 255

        val press = pressAmount()
        glow.shader = RadialGradient(cx, cy, 18f, (Brand.PINK and 0x00FFFFFF) or (((0.35f + 0.5f * press) * 255).toInt() shl 24), 0x00000000, Shader.TileMode.CLAMP)
        canvas.drawCircle(cx, cy, 18f, glow)

        val r = 6.4f * (1f - 0.14f * press)
        fill.color = Brand.PINK
        canvas.drawCircle(cx, cy, r, fill)
        text.color = Brand.BLACK
        text.textSize = 6f * (1f - 0.14f * press)
        canvas.drawText("PS", cx, cy + text.textSize * 0.36f, text)
    }

    private fun drawFinger(canvas: Canvas) {
        val press = pressAmount()
        emoji.textSize = 22f
        val y = PS_Y + 30f - 9f * press
        canvas.drawText("👆", PS_X, y, emoji)
    }

    private fun pressAmount(): Float {
        val t = phase
        return if (t < 0.25f || t > 0.6f) 0f else sin(((t - 0.25f) / 0.35f) * Math.PI).toFloat()
    }

    private companion object {
        const val W = 200f
        const val H = 140f
        const val PS_X = 100f
        const val PS_Y = 72f
        const val CYCLE_MS = 1800L
        const val BODY = 0xFF2B2B31.toInt()
        const val EDGE = 0xFF4C4C56.toInt()
        const val PAD = 0xFF35353D.toInt()
        const val SMALL = 0xFF4A4A54.toInt()
        const val KEY = 0xFF1B1B20.toInt()
        const val STICK = 0xFF26262C.toInt()
    }
}
