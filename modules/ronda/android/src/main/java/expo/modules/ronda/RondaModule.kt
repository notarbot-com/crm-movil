package expo.modules.ronda

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.core.content.ContextCompat
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Enciende y apaga el servicio de la ronda, y espera sin depender de JavaScript (que se para en segundo plano). */
class RondaModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("Ronda")

    Function("activar") { activa: Boolean ->
      val ctx = appContext.reactContext ?: return@Function false
      val servicio = Intent(ctx, RondaService::class.java)
      if (!activa) {
        ctx.stopService(servicio)
        return@Function true
      }
      if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
        return@Function false
      }
      try {
        // startService (no startForegroundService): se llama con la app delante, y si algo falla no cierra la app.
        ctx.startService(servicio) != null
      } catch (e: RuntimeException) {
        Log.w("Ronda", "no se ha podido encender el servicio", e)
        false
      }
    }

    // Solo hace falta en iPhone; aquí lo hace el servicio.
    Function("aguantar") { _: Boolean -> }

    AsyncFunction("esperar") { ms: Double, promise: Promise ->
      Handler(Looper.getMainLooper()).postDelayed({ promise.resolve(null) }, ms.toLong())
    }
  }
}
