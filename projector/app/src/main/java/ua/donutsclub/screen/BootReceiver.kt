package ua.donutsclub.screen

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        ControlService.start(context, ControlService.ACTION_BOOT)
    }
}
