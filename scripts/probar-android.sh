#!/bin/bash
# Abre la app en el emulador, espera, saca captura y comprueba que sigue viva. Uso: probar-android.sh <apk> <carpeta>
set -u
APK="$1"; OUT="$2"; mkdir -p "$OUT"
adb install -r "$APK" || exit 1
adb logcat -c || true
adb shell am start -n com.notarbot.crm/.MainActivity
sleep 30
adb exec-out screencap -p > "$OUT/android-1.png"
# El permiso del micrófono sale al abrir: se acepta para ver el CRM detrás.
adb shell input keyevent KEYCODE_ENTER || true
sleep 8
adb exec-out screencap -p > "$OUT/android-2.png"
adb logcat -d > "$OUT/logcat.txt" || true
if adb shell pidof com.notarbot.crm >/dev/null; then
  echo "La app sigue abierta tras 40 s."
else
  echo "::error::La app se ha cerrado al arrancar."
  grep -E "AndroidRuntime|FATAL|ReactNativeJS" "$OUT/logcat.txt" | tail -80
  exit 1
fi
