# CRM NotarBot para iPhone y Android

App que abre el CRM de siempre (https://notarbotddbb.vercel.app) y, al pulsar **Llamar**, llama desde el móvil con
el número del CRM (930 34 73 72) por el SDK nativo de Twilio. Como Ringover: la llamada sigue con la pantalla
bloqueada o en otra app (pantalla de llamada del iPhone con CallKit; notificación de llamada en Android).

La llamada es la misma que la del ordenador: la TwiML app del CRM marca, graba y, al colgar, deja el resumen en la
ficha (seguimiento, móvil a WhatsApp, «No contesta»…). Un cambio del CRM llega solo a la app con el despliegue; solo
el envoltorio (icono, permisos, código nativo) pide versión nueva.

- Identificador: `com.notarbot.crm` en iPhone y Android. Cuenta de Apple: **Lexnova** (la misma clave de API que
  NoveLista y Postfirma).
- Privada: iPhone por **TestFlight, grupo interno** (sin revisión de Apple; solo usuarios de App Store Connect de
  Lexnova). Android por el APK de la Release «android».
- La web reconoce la app por `NotarBotCRM/2` al final del agente de usuario y `window.ReactNativeWebView`. Mensajes
  entre las dos: cabecera de `App.tsx` y `src/components/telefono/telefono-provider.tsx` del CRM.
- Los enlaces que no son del CRM (WhatsApp, correo, teléfono, webs) se abren fuera, en su app.
- Durante la llamada, el sensor de proximidad apaga la pantalla con el móvil en la oreja (`modules/proximidad`,
  solo Android; 22-dic-2026: la oreja tocaba «Colgar»). Con el altavoz puesto, no.
- Mientras la ronda automática llama, la pantalla no se apaga: la web manda `pantalla` (`expo-keep-awake`, desde la
  1.0.2).
- La ronda automática sigue en segundo plano (`modules/ronda`, desde la 1.1.0): la web deja la cola con `ronda` y, con la
  app en el fondo, la siguiente llamada la lanza la app. En Android, un servicio con aviso fijo encendido durante la
  ronda; en iPhone, el margen que da iOS entre llamadas. No usa el audio: Spotify suena entre llamadas y se para solo
  durante cada una. En segundo plano no hay voz de presentación.
- Llamadas entrantes: todavía no suenan en la app (hace falta el certificado VoIP de Apple y Firebase en Android);
  suenan en el ordenador y, si nadie coge, buzón con aviso.

## Compilar y publicar

Todo en GitHub Actions (`.github/workflows/movil.yml`): el Mac no tiene Xcode ni Java, y el repositorio es público
(no gasta minutos; no lleva claves ni datos).

| Cuándo | Qué pasa |
| --- | --- |
| PR o `main` | Tipos; Android en un emulador e iPhone en un simulador, con capturas (artefactos) |
| `gh workflow run movil.yml -R notarbot-com/crm-movil` o etiqueta `vX.Y.Z` | Además: APK firmado a la Release «android» e iPhone a TestFlight |

- APK: https://github.com/notarbot-com/crm-movil/releases/download/android/CRM-NotarBot.apk
- TestFlight: la ficha «CRM NotarBot» (`com.notarbot.crm`) en App Store Connect de Lexnova se crea a mano (la API no
  deja). Sin ella, la subida falla con «Cannot determine the Apple ID from Bundle ID»: cuando exista, repetir el
  trabajo `testflight` de esa ejecución (`gh run rerun <id> --failed`).
- El número de build lo pone el flujo (número de la ejecución). Una versión nueva del envoltorio sube `version` en
  `app.json`.

## Claves (fuera del repositorio)

- Apple (Lexnova): `~/dev/novelista/_claves/app-store-connect-lexnova.env`, `AuthKey_<KeyID>.p8` y
  `ios-distribucion-lexnova.key`. En GitHub: `ASC_LEXNOVA_KEY_ID`, `ASC_LEXNOVA_ISSUER_ID`, `ASC_LEXNOVA_KEY_P8`,
  `IOS_LEXNOVA_CERT_KEY` y la variable `IOS_LEXNOVA_TEAM_ID`.
- Android: `~/.config/crm-movil/crm-android.p12` (PKCS12, alias `crm`), contraseña en `clave.txt` y en el Llavero
  («CRM NotarBot clave Android»). En GitHub: `ANDROID_KEYSTORE_B64` y `ANDROID_KEYSTORE_PASSWORD`. Si se pierde, los
  APK instalados no se pueden actualizar encima: habría que desinstalar y volver a instalar.
