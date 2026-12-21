package ua.donutsclub.screen

import android.content.Context

object Channels {
    private val HOMOGLYPHS = mapOf(
        'а' to 'a', 'в' to 'b', 'е' to 'e', 'і' to 'i', 'к' to 'k', 'м' to 'm', 'н' to 'h',
        'о' to 'o', 'р' to 'p', 'с' to 'c', 'т' to 't', 'у' to 'y', 'х' to 'x'
    )
    private val HD = Regex("\\b(hd|fhd|uhd|4k)\\b")
    private val NOISE = Regex("[^\\p{L}\\p{N}+]")
    private val BUSINESS = Regex("[.,]\\s*(Бізнес|Business)\\s*$", RegexOption.IGNORE_CASE)

    @Volatile
    private var allowed: Set<String> = emptySet()

    fun init(context: Context) {
        if (allowed.isNotEmpty()) return
        allowed = try {
            context.assets.open("horeca_channels.txt").bufferedReader().readLines().map(::normalize).filter { it.isNotEmpty() }.toSet()
        } catch (_: Exception) {
            emptySet()
        }
    }

    fun isAllowed(name: String): Boolean = BUSINESS.containsMatchIn(name) || normalize(name) in allowed

    fun normalize(name: String): String {
        val lower = name.lowercase().replace('ё', 'е').replace('’', '\'')
        return NOISE.replace(HD.replace(lower, ""), "").map { HOMOGLYPHS[it] ?: it }.joinToString("")
    }
}
