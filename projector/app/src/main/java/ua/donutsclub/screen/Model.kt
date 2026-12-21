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

enum class MegogoScreen {
    NONE,
    LOADING,
    PROMO,
    SIGN_IN,
    PROFILES,
    MAIN_TV,
    MAIN_OTHER,
    MENU,
    TV_PLAYER,
    VOD_PLAYER,
    DETAIL,
    SEARCH,
    OTHER
}
