#!/usr/bin/env bash
# Prueba de la app en el emulador de la integración continua: arranca, no se cierra y, desde el 22-dic-2026,
# una llamada tampoco la cierra (en el Xiaomi de Micha la app se cerraba al segundo de pulsar «llamar»).
# La llamada va con el token falso de App.tsx (ENLACE_PRUEBA): Twilio la rechaza, pero pasa por todo el camino nativo.
set -u
APK="$1"; OUT="$2"; mkdir -p "$OUT"
PKG=com.notarbot.crm
adb install -r "$APK" || exit 1
adb logcat -c || true
adb shell am start -n $PKG/.MainActivity
sleep 30
adb exec-out screencap -p > "$OUT/android-1.png"
adb shell input keyevent KEYCODE_ENTER || true
sleep 8
adb exec-out screencap -p > "$OUT/android-2.png"
adb logcat -d > "$OUT/logcat.txt" || true
if adb shell pidof $PKG >/dev/null; then
  echo "La app sigue abierta tras 40 s."
else
  echo "::error::La app se ha cerrado al arrancar."
  grep -E "AndroidRuntime|FATAL|ReactNativeJS" "$OUT/logcat.txt" | tail -80
  exit 1
fi

fallos=0
# $1: nombre del caso; $2…: permisos que se conceden antes (el resto, sin conceder).
llamar() {
  local caso="$1"; shift
  adb shell am force-stop $PKG
  adb shell pm revoke $PKG android.permission.RECORD_AUDIO 2>/dev/null || true
  adb shell pm revoke $PKG android.permission.POST_NOTIFICATIONS 2>/dev/null || true
  adb shell pm revoke $PKG android.permission.BLUETOOTH_CONNECT 2>/dev/null || true
  for p in "$@"; do adb shell pm grant $PKG "android.permission.$p" || true; done
  adb shell am start -n $PKG/.MainActivity
  sleep 20
  adb logcat -c || true
  adb shell am start -a android.intent.action.VIEW -d "crmnotarbot://probar-llamada" $PKG
  sleep 20
  adb exec-out screencap -p > "$OUT/llamada-$caso.png"
  adb logcat -d > "$OUT/logcat-llamada-$caso.txt" || true
  echo "----- Llamada ($caso): lo que dice el registro -----"
  grep -E "AndroidRuntime|FATAL|ReactNativeJS|twilio|Twilio|VoiceService|CallListener|ForegroundService|SecurityException|Exception" \
    "$OUT/logcat-llamada-$caso.txt" | grep -v -E "^--------- beginning" | head -120
  if adb shell pidof $PKG >/dev/null; then
    echo "Llamada ($caso): la app sigue abierta."
    grep -i -E "20101|31204|AccessToken|onConnectFailure|connectFailure" "$OUT/logcat-llamada-$caso.txt" | head -5 || true
  else
    echo "::error::Llamada ($caso): la app se ha cerrado al llamar."
    fallos=$((fallos + 1))
  fi
}
llamar todos-los-permisos RECORD_AUDIO POST_NOTIFICATIONS BLUETOOTH_CONNECT
llamar solo-microfono RECORD_AUDIO
[ "$fallos" -eq 0 ] || exit 1
