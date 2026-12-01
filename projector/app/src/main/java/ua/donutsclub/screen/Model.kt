package ua.donutsclub.screen

enum class Mode(val key: String) {
    IDLE("idle"),
    PS("ps"),
    KINO("kino");

    companion object {
        fun from(key: String): Mode? = values().firstOrNull { it.key == key }
    }
}

enum class Ps4State(val key: String) {
    AWAKE("awake"),
    STANDBY("standby"),
    OFFLINE("offline"),
    UNKNOWN("unknown")
}
