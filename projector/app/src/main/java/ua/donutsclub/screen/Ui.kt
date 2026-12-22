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
    const val CARD = 0xFF2A1A20.toInt()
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
        val root = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Brand.BLACK)
            setPadding(u.px(8f), u.px(6f), u.px(8f), u.px(7f))
        }

        val main = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        main.addView(logo(context), LinearLayout.LayoutParams(u.px(54f), u.px(54f)))
        val offer = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(u.px(7f), 0, 0, 0)
        }
        offer.addView(label(context, "PlayStation 4,\nкіно й телеканали\nбезкоштовно", u.size(9f), Brand.PINK, 900).apply { setLineSpacing(0f, 0.86f) }, topMargin(0))
        offer.addView(label(context, "Скажіть баристі, що увімкнути", u.size(5.4f), Brand.CREAM, 700), topMargin(u.px(3.5f)))
        offer.addView(label(context, "Сподобається — скоро купимо PS5 😉", u.size(3.4f), Brand.MUTED, 600), topMargin(u.px(2.6f)))
        main.addView(offer, LinearLayout.LayoutParams(0, WRAP, 1f))
        root.addView(main, LinearLayout.LayoutParams(MATCH, 0, 1f))

        val cards = LinearLayout(context).apply { orientation = LinearLayout.HORIZONTAL }
        val qr = QrView(context, PultQr.ROWS)
        cards.addView(card(context, u, qr, "Пульт у телефоні", "Скануйте й перемикайте\nтелеканали"), LinearLayout.LayoutParams(0, MATCH, 1f))
        val popcorn = label(context, "🍿", u.size(14f), Brand.CREAM, 600).apply { gravity = Gravity.CENTER }
        cards.addView(
            card(context, u, popcorn, "Попкорн", "Можна купити\nв баристи"),
            LinearLayout.LayoutParams(0, MATCH, 1f).apply { marginStart = u.px(4f) }
        )
        root.addView(cards, LinearLayout.LayoutParams(MATCH, u.px(28f)))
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

    private fun card(context: Context, u: Units, icon: View, title: String, hint: String): View {
        val block = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(u.px(3f), u.px(3f), u.px(3f), u.px(3f))
            background = GradientDrawable().apply {
                cornerRadius = u.size(4f)
                setColor(Brand.CARD)
            }
        }
        block.addView(icon, LinearLayout.LayoutParams(u.px(22f), u.px(22f)))
        val text = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(u.px(3.5f), 0, 0, 0)
        }
        text.addView(label(context, title, u.size(4.6f), Brand.PINK, 900), topMargin(0))
        text.addView(label(context, hint, u.size(3.2f), Brand.CREAM, 600), topMargin(u.px(1.2f)))
        block.addView(text, LinearLayout.LayoutParams(0, WRAP, 1f))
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
