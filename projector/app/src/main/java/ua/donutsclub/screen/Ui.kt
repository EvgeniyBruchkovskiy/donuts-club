package ua.donutsclub.screen

import android.animation.ObjectAnimator
import android.animation.PropertyValuesHolder
import android.animation.ValueAnimator
import android.content.Context
import android.graphics.BitmapFactory
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView

object Brand {
    const val PINK = 0xFFF282B4.toInt()
    const val CREAM = 0xFFFFF1E0.toInt()
    const val MUTED = 0xFFB9A89A.toInt()
    const val INK = 0xFF1A0F0A.toInt()
    const val BLACK = 0xFF000000.toInt()
}

object Fonts {
    private val cache = HashMap<Int, Typeface>()

    fun get(context: Context, weight: Int): Typeface = synchronized(cache) {
        cache.getOrPut(weight) {
            try {
                Typeface.Builder(context.assets, "nunito.ttf")
                    .setFontVariationSettings("'wght' $weight")
                    .build() ?: Typeface.DEFAULT_BOLD
            } catch (_: Exception) {
                Typeface.DEFAULT_BOLD
            }
        }
    }
}

class Units(context: Context) {
    private val metrics = context.resources.displayMetrics
    private val base = minOf(metrics.widthPixels, metrics.heightPixels) / 100f

    fun px(u: Float): Int = (u * base).toInt()
    fun size(u: Float): Float = u * base
}

object Screens {
    private const val MATCH = ViewGroup.LayoutParams.MATCH_PARENT
    private const val WRAP = ViewGroup.LayoutParams.WRAP_CONTENT

    fun idle(context: Context): View {
        val u = Units(context)
        val root = FrameLayout(context).apply { setBackgroundColor(Brand.BLACK) }

        val row = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(u.px(8f), u.px(6f), u.px(8f), u.px(6f))
        }
        val side = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
        }
        side.addView(logo(context), LinearLayout.LayoutParams(WRAP, u.px(66f)))
        side.addView(popcornBlock(context, u))
        row.addView(side, LinearLayout.LayoutParams(0, MATCH, 0.42f))

        val column = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(u.px(6f), 0, 0, 0)
        }
        column.addView(label(context, "Хочете пограти\nабо подивитися ТБ?", u.size(6.6f), Brand.PINK, 900))
        column.addView(
            label(context, "Підійдіть до баристи —\nвона допоможе обрати та все увімкне", u.size(3.6f), Brand.CREAM, 600),
            topMargin(u.px(3f))
        )

        val pills = LinearLayout(context).apply { orientation = LinearLayout.HORIZONTAL }
        pills.addView(pill(context, u, "🎮  PlayStation 4"))
        pills.addView(
            pill(context, u, "📺  Телебачення"),
            LinearLayout.LayoutParams(WRAP, WRAP).apply { marginStart = u.px(2.4f) }
        )
        column.addView(pills, topMargin(u.px(5f)))
        column.addView(
            label(context, "Сподобається — скоро купимо PS5 😉", u.size(2.6f), Brand.CREAM, 600),
            topMargin(u.px(3f))
        )
        column.addView(
            label(context, "Безкоштовно для гостей Donuts Club", u.size(2.4f), Brand.MUTED, 600),
            topMargin(u.px(2f))
        )
        column.addView(pultBlock(context, u), topMargin(u.px(4f)))
        row.addView(column, LinearLayout.LayoutParams(0, MATCH, 0.58f))

        root.addView(row, FrameLayout.LayoutParams(MATCH, MATCH))
        pulse(pills, PropertyValuesHolder.ofFloat(View.ALPHA, 1f, 0.72f), 1600L)
        return root
    }

    fun kinoWait(context: Context, error: Boolean): View {
        val u = Units(context)
        val root = FrameLayout(context).apply { setBackgroundColor(Brand.BLACK) }
        val column = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
        }
        val donut = logo(context)
        column.addView(donut, LinearLayout.LayoutParams(u.px(34f), u.px(34f)))
        val title = if (error) "Щось пішло не так" else "Вмикаємо ТБ…"
        val hint = if (error) "Попросіть баристу допомогти —\nвона вже бачить, що сталося" else "Зачекайте кілька секунд"
        column.addView(
            label(context, title, u.size(7f), Brand.PINK, 900).apply { gravity = Gravity.CENTER },
            topMargin(u.px(4f))
        )
        column.addView(
            label(context, hint, u.size(3.8f), Brand.CREAM, 600).apply { gravity = Gravity.CENTER },
            topMargin(u.px(2.5f))
        )
        root.addView(column, FrameLayout.LayoutParams(WRAP, WRAP, Gravity.CENTER))
        if (!error) {
            pulse(donut, PropertyValuesHolder.ofFloat(View.SCALE_X, 1f, 1.06f), 900L, PropertyValuesHolder.ofFloat(View.SCALE_Y, 1f, 1.06f))
        }
        return root
    }

    fun channelBlocked(context: Context, full: Boolean): View {
        val u = Units(context)
        val root = FrameLayout(context).apply { setBackgroundColor(Brand.BLACK) }
        val column = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
        }
        if (full) column.addView(logo(context), LinearLayout.LayoutParams(u.px(26f), u.px(26f)))
        column.addView(
            label(context, "Цей канал не входить у ТБ кафе", u.size(if (full) 6f else 5f), Brand.PINK, 900).apply { gravity = Gravity.CENTER },
            topMargin(if (full) u.px(4f) else 0)
        )
        column.addView(
            label(context, if (full) "Увімкніть канал з позначкою «Бізнес» — вони в списку «Бізнес ТБ»" else "Оберіть канал з позначкою «Бізнес»", u.size(3.6f), Brand.CREAM, 600).apply { gravity = Gravity.CENTER },
            topMargin(u.px(2f))
        )
        root.addView(column, FrameLayout.LayoutParams(WRAP, WRAP, Gravity.CENTER))
        return root
    }

    fun psHint(context: Context): View {
        val u = Units(context)
        val root = FrameLayout(context).apply { setBackgroundColor(Brand.BLACK) }

        val row = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(u.px(6f), u.px(6f), u.px(8f), u.px(6f))
        }
        row.addView(GamepadView(context), LinearLayout.LayoutParams(0, MATCH, 0.52f))

        val column = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(u.px(5f), 0, 0, 0)
        }
        column.addView(label(context, "Увімкніть\nPlayStation", u.size(7.4f), Brand.PINK, 900))
        column.addView(
            label(context, "Натисніть кнопку PS на геймпаді —\nкругла кнопка в центрі, між стіками", u.size(3.6f), Brand.CREAM, 600),
            topMargin(u.px(3.5f))
        )
        column.addView(
            label(context, "Гра з’явиться на екрані за кілька секунд", u.size(2.8f), Brand.MUTED, 600),
            topMargin(u.px(4f))
        )
        column.addView(
            label(context, "Не вмикається? Підійдіть до баристи", u.size(2.6f), Brand.MUTED, 600),
            topMargin(u.px(2f))
        )
        row.addView(column, LinearLayout.LayoutParams(0, MATCH, 0.48f))

        root.addView(row, FrameLayout.LayoutParams(MATCH, MATCH))
        return root
    }

    private fun popcornBlock(context: Context, u: Units): View {
        val block = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
        }
        block.addView(label(context, "Попкорн до фільму 🍿", u.size(4.2f), Brand.PINK, 900), topMargin(0))
        block.addView(
            label(context, "Можна купити в баристи", u.size(3f), Brand.CREAM, 600),
            topMargin(u.px(1.2f))
        )
        return block
    }

    private fun pultBlock(context: Context, u: Units): View {
        val block = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        block.addView(QrView(context, PultQr.ROWS), LinearLayout.LayoutParams(u.px(24f), u.px(24f)))
        val text = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(u.px(3f), 0, 0, 0)
        }
        text.addView(label(context, "Пульт для ТБ 📱", u.size(3.4f), Brand.PINK, 900))
        text.addView(
            label(context, "Скануйте код камерою телефона —\nперемикайте й шукайте самі", u.size(2.5f), Brand.CREAM, 600),
            topMargin(u.px(1.4f))
        )
        text.addView(label(context, PultQr.LABEL, u.size(2.2f), Brand.MUTED, 700), topMargin(u.px(1.4f)))
        block.addView(text, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        return block
    }

    private fun logo(context: Context): ImageView = ImageView(context).apply {
        context.assets.open("logo.png").use { setImageBitmap(BitmapFactory.decodeStream(it)) }
        scaleType = ImageView.ScaleType.FIT_CENTER
        adjustViewBounds = true
    }

    private fun label(context: Context, value: String, sizePx: Float, color: Int, weight: Int): TextView =
        TextView(context).apply {
            text = value
            setTextSize(TypedValue.COMPLEX_UNIT_PX, sizePx)
            setTextColor(color)
            typeface = Fonts.get(context, weight)
            includeFontPadding = false
            setLineSpacing(0f, 1.08f)
        }

    private fun pill(context: Context, u: Units, value: String): TextView =
        label(context, value, u.size(3.5f), Brand.INK, 800).apply {
            background = GradientDrawable().apply {
                cornerRadius = u.size(6f)
                setColor(Brand.PINK)
            }
            setPadding(u.px(4f), u.px(2.2f), u.px(4f), u.px(2.2f))
        }

    private fun topMargin(px: Int) = LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.WRAP_CONTENT,
        ViewGroup.LayoutParams.WRAP_CONTENT
    ).apply { topMargin = px }

    private fun pulse(view: View, first: PropertyValuesHolder, duration: Long, vararg rest: PropertyValuesHolder) {
        val animator = ObjectAnimator.ofPropertyValuesHolder(view, first, *rest).apply {
            this.duration = duration
            repeatMode = ValueAnimator.REVERSE
            repeatCount = ValueAnimator.INFINITE
        }
        view.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
            override fun onViewAttachedToWindow(v: View) {
                animator.start()
            }

            override fun onViewDetachedFromWindow(v: View) {
                animator.cancel()
            }
        })
    }
}
