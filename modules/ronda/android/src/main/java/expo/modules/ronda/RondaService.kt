package expo.modules.ronda

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat

/**
 * La ronda automática en marcha (29-dic-2026): mantiene la app viva y con micrófono aunque se esté en otra app, con su
 * aviso fijo. Se enciende con la app delante (Android no deja coger el micrófono desde el fondo) y dura toda la ronda.
 * No toca el audio: la música de otra app sigue entre llamadas.
 */
class RondaService : Service() {
  private var despierto: PowerManager.WakeLock? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    try {
      val nm = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        nm.createNotificationChannel(NotificationChannel(CANAL, "Ronda automática", NotificationManager.IMPORTANCE_LOW))
      }
      val abrir = packageManager.getLaunchIntentForPackage(packageName)?.let {
        PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
      }
      val aviso = NotificationCompat.Builder(this, CANAL)
        .setSmallIcon(android.R.drawable.sym_action_call)
        .setContentTitle("Ronda automática en marcha")
        .setContentText("Sigue llamando aunque salgas. Toca para volver y pararla.")
        .setOngoing(true)
        .setContentIntent(abrir)
        .build()
      val tipo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE else 0
      ServiceCompat.startForeground(this, ID, aviso, tipo)
      if (despierto == null) {
        // Con la pantalla apagada, la CPU no se duerme entre llamadas. Tope de 5 h por si nunca llega el final.
        despierto = (getSystemService(POWER_SERVICE) as PowerManager)
          .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "crm:ronda")
          .also {
            it.setReferenceCounted(false)
            it.acquire(5 * 60 * 60 * 1000L)
          }
      }
      Log.i("Ronda", "servicio en marcha")
    } catch (e: RuntimeException) {
      Log.w("Ronda", "sin servicio en primer plano", e)
      stopSelf()
    }
    return START_NOT_STICKY
  }

  /** Han quitado la app de recientes: se acabó la ronda. */
  override fun onTaskRemoved(rootIntent: Intent?) {
    stopSelf()
  }

  override fun onDestroy() {
    despierto?.let { if (it.isHeld) it.release() }
    despierto = null
    super.onDestroy()
  }

  companion object {
    private const val CANAL = "ronda"
    private const val ID = 7301
  }
}
