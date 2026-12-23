package expo.modules.proximidad

import android.content.Context
import android.os.PowerManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Apaga la pantalla al acercar el móvil a la oreja durante una llamada, como la app de teléfono (Micha, 22-dic-2026:
 * «en medio de la llamada me ha colgado»: con la pantalla encendida, la oreja tocaba «Colgar»). El SDK de Twilio no
 * lo hace. `activar(true)` al empezar la llamada y `activar(false)` al acabar o con el altavoz puesto.
 */
class ProximidadModule : Module() {
  private var bloqueo: PowerManager.WakeLock? = null

  override fun definition() = ModuleDefinition {
    Name("Proximidad")

    Function("activar") { activo: Boolean ->
      val ctx = appContext.reactContext ?: return@Function false
      val pm = ctx.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return@Function false
      if (!pm.isWakeLockLevelSupported(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK)) return@Function false
      if (activo) {
        val b = bloqueo ?: pm.newWakeLock(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK, "crm:proximidad").also {
          it.setReferenceCounted(false)
          bloqueo = it
        }
        // Tope de 3 h por si nunca llega el «false» (la app se cierra a media llamada).
        if (!b.isHeld) b.acquire(3 * 60 * 60 * 1000L)
      } else {
        bloqueo?.let { if (it.isHeld) it.release(PowerManager.RELEASE_FLAG_WAIT_FOR_NO_PROXIMITY) }
      }
      true
    }

    OnDestroy {
      bloqueo?.let { if (it.isHeld) it.release() }
    }
  }
}
