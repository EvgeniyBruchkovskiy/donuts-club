package ua.donutsclub.screen

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.view.View
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.sin

class QrView(context: Context, private val rows: Array<String>) : View(context) {
    private val size = rows.size
    private val hole = 9
    private val holeStart = (size - hole) / 2
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
    private val rect = RectF()

    override fun onDraw(canvas: Canvas) {
        val side = min(width, height).toFloat()
        val quiet = 2f
        val cell = side / (size + quiet * 2)
        val ox = (width - side) / 2f + quiet * cell
        val oy = (height - side) / 2f + quiet * cell

        paint.color = WHITE
        rect.set((width - side) / 2f, (height - side) / 2f, (width + side) / 2f, (height + side) / 2f)
        canvas.drawRoundRect(rect, side * 0.08f, side * 0.08f, paint)

        paint.color = INK
        for (r in 0 until size) for (c in 0 until size) {
            if (rows[r][c] != '1' || inFinder(r, c) || inHole(r, c)) continue
            rect.set(ox + (c + 0.07f) * cell, oy + (r + 0.07f) * cell, ox + (c + 0.93f) * cell, oy + (r + 0.93f) * cell)
            canvas.drawRoundRect(rect, cell * 0.34f, cell * 0.34f, paint)
        }
        eye(canvas, ox, oy, cell, 0, 0)
        eye(canvas, ox, oy, cell, size - 7, 0)
        eye(canvas, ox, oy, cell, 0, size - 7)
        donut(canvas, ox + size / 2f * cell, oy + size / 2f * cell, cell)
    }

    private fun inFinder(r: Int, c: Int) = (r < 7 && c < 7) || (r < 7 && c >= size - 7) || (r >= size - 7 && c < 7)

    private fun inHole(r: Int, c: Int) = r >= holeStart && r < holeStart + hole && c >= holeStart && c < holeStart + hole

    private fun eye(canvas: Canvas, ox: Float, oy: Float, cell: Float, col: Int, row: Int) {
        stroke.color = INK
        stroke.strokeWidth = cell
        rect.set(ox + (col + 0.5f) * cell, oy + (row + 0.5f) * cell, ox + (col + 6.5f) * cell, oy + (row + 6.5f) * cell)
        canvas.drawRoundRect(rect, cell * 1.9f, cell * 1.9f, stroke)
        paint.color = PINK_DARK
        rect.set(ox + (col + 2f) * cell, oy + (row + 2f) * cell, ox + (col + 5f) * cell, oy + (row + 5f) * cell)
        canvas.drawRoundRect(rect, cell * 0.95f, cell * 0.95f, paint)
    }

    private fun donut(canvas: Canvas, cx: Float, cy: Float, cell: Float) {
        paint.color = WHITE
        canvas.drawCircle(cx, cy, (hole / 2f - 0.2f) * cell, paint)
        paint.color = DOUGH
        canvas.drawCircle(cx, cy, 3.75f * cell, paint)
        stroke.color = INK
        stroke.strokeWidth = 0.22f * cell
        canvas.drawCircle(cx, cy, 3.75f * cell, stroke)

        val glaze = Path()
        for (i in 0 until 12) {
            val a = i / 12.0 * Math.PI * 2
            val r = (if (i % 2 == 1) 3.33f else 3.0f) * cell
            val x = cx + (cos(a) * r).toFloat()
            val y = cy + (sin(a) * r).toFloat()
            if (i == 0) glaze.moveTo(x, y) else glaze.lineTo(x, y)
        }
        glaze.close()
        paint.color = Brand.PINK
        canvas.drawPath(glaze, paint)

        for ((dx, dy, color) in SPRINKLES) {
            paint.color = color
            rect.set(cx + (dx - 0.42f) * cell, cy + (dy - 0.14f) * cell, cx + (dx + 0.42f) * cell, cy + (dy + 0.14f) * cell)
            canvas.drawRoundRect(rect, 0.14f * cell, 0.14f * cell, paint)
        }

        paint.color = WHITE
        canvas.drawCircle(cx, cy, 1.25f * cell, paint)
        canvas.drawCircle(cx, cy, 1.25f * cell, stroke)
    }

    private companion object {
        const val INK = 0xFF3B2415.toInt()
        const val PINK_DARK = 0xFFE8336F.toInt()
        const val DOUGH = 0xFFE9B27A.toInt()
        const val WHITE = 0xFFFFFFFF.toInt()
        val SPRINKLES = listOf(
            Triple(-1.9f, -1.2f, 0xFFFFC93C.toInt()),
            Triple(1.7f, -1.6f, 0xFF63BFFF.toInt()),
            Triple(2.2f, 0.9f, 0xFFFFFFFF.toInt()),
            Triple(-0.4f, -2.3f, 0xFF57D4B6.toInt()),
            Triple(-2.1f, 1.2f, 0xFF5E3A24.toInt()),
            Triple(0.8f, 2.2f, 0xFFFFC93C.toInt()),
            Triple(-1.0f, 2.0f, 0xFF63BFFF.toInt()),
            Triple(2.3f, -0.4f, 0xFF5E3A24.toInt())
        )
    }
}
