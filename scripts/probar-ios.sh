#!/bin/bash
# Abre la app en un iPhone simulado (en español), saca capturas y comprueba que sigue viva. Uso: probar-ios.sh <.app> <carpeta>
set -u
APP="$1"; OUT="$2"; mkdir -p "$OUT"
DEV=$(xcrun simctl list devices available -j | python3 -c "
import json,sys
d=json.load(sys.stdin)['devices']
c=[x for k,v in d.items() if 'iOS' in k for x in v if x['name'].startswith('iPhone') and 'Pro' in x['name'] and 'Max' not in x['name']]
print(c[-1]['udid'])")
xcrun simctl boot "$DEV" || true
xcrun simctl bootstatus "$DEV" -b
xcrun simctl spawn "$DEV" defaults write -g AppleLanguages -array es-ES es
xcrun simctl spawn "$DEV" defaults write -g AppleLocale -string es_ES
xcrun simctl install "$DEV" "$APP"
xcrun simctl privacy "$DEV" grant microphone com.notarbot.crm || true
xcrun simctl launch "$DEV" com.notarbot.crm
sleep 25
xcrun simctl io "$DEV" screenshot "$OUT/iphone-1.png"
sleep 10
xcrun simctl io "$DEV" screenshot "$OUT/iphone-2.png"
NOMBRE=$(basename "$APP" .app)
xcrun simctl spawn "$DEV" log show --last 2m --style compact \
  --predicate "process == \"$NOMBRE\" AND (messageType == error OR messageType == fault OR category == \"javascript\")" > "$OUT/iphone.log" 2>&1 || true
if xcrun simctl spawn "$DEV" launchctl list | grep -q "UIKitApplication:com.notarbot.crm"; then
  echo "La app sigue abierta tras 35 s."
else
  echo "::error::La app se ha cerrado al arrancar."
  xcrun simctl spawn "$DEV" log show --last 3m --predicate "process == \"$NOMBRE\"" --style compact | tail -150 || true
  exit 1
fi

# La ronda en segundo plano, a título informativo: el simulador no hace llamadas de verdad.
# Aquí solo se mira si, al pasar a otra app, se lanzan las dos de prueba.
xcrun simctl terminate "$DEV" com.notarbot.crm || true
xcrun simctl launch "$DEV" com.notarbot.crm -probarRonda 1 || true
sleep 15
xcrun simctl io "$DEV" screenshot "$OUT/iphone-ronda.png" || true
xcrun simctl launch "$DEV" com.apple.mobilesafari || true
sleep 25
xcrun simctl spawn "$DEV" log show --last 1m --style compact --predicate "process == \"$NOMBRE\"" > "$OUT/iphone-ronda.log" 2>&1 || true
echo "Ronda en segundo plano en el simulador: $(grep -c '\[ronda\] siguiente' "$OUT/iphone-ronda.log" || true) de 2 lanzadas."
grep -iE "\[ronda\]|StartCallAction|CallKit" "$OUT/iphone-ronda.log" | head -20 || true
