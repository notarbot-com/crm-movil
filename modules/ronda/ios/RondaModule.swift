import ExpoModulesCore
import UIKit

/// Lo que la ronda automática necesita con la app en segundo plano (29-dic-2026). En llamada, iOS mantiene viva la app
/// (CallKit y audio). Entre una llamada y la siguiente la dormiría en segundos: `aguantar(true)` pide el margen que da
/// el sistema (unos 30 s), de sobra para los 3 s de espera. No suena nada, así que la música de otra app sigue.
public class RondaModule: Module {
  private var tarea: UIBackgroundTaskIdentifier = .invalid
  private let cola = DispatchQueue(label: "ronda.espera", qos: .userInteractive)

  public func definition() -> ModuleDefinition {
    Name("Ronda")

    // En iPhone no hay servicio que encender: basta con `aguantar`.
    Function("activar") { (_: Bool) -> Bool in
      return true
    }

    Function("aguantar") { (si: Bool) in
      DispatchQueue.main.async {
        self.soltar()
        if si {
          self.tarea = UIApplication.shared.beginBackgroundTask(withName: "ronda") { [weak self] in
            self?.soltar()
          }
        }
      }
    }

    // Los temporizadores de JavaScript no son de fiar en segundo plano. Este es del sistema y estricto: con uno normal,
    // el sistema agrupa los avisos de las apps que no se ven y los 3 s no llegaban nunca.
    AsyncFunction("esperar") { (ms: Double, promise: Promise) in
      let inicio = Date()
      let actividad = ProcessInfo.processInfo.beginActivity(
        options: [.userInitiatedAllowingIdleSystemSleep, .latencyCritical], reason: "ronda")
      let reloj = DispatchSource.makeTimerSource(flags: .strict, queue: self.cola)
      reloj.schedule(deadline: .now() + ms / 1000, leeway: .nanoseconds(0))
      reloj.setEventHandler {
        NSLog("[ronda] esperar %.0f: hecho en %.1f s", ms, Date().timeIntervalSince(inicio))
        reloj.cancel()
        ProcessInfo.processInfo.endActivity(actividad)
        promise.resolve(nil)
      }
      reloj.resume()
    }
  }

  private func soltar() {
    guard tarea != .invalid else { return }
    UIApplication.shared.endBackgroundTask(tarea)
    tarea = .invalid
  }
}
