// Reglas de R8 para el SDK de Twilio (22-dic-2026). La versión de Android se compila con R8, que borra o renombra lo
// que cree que no se usa; la librería nativa de Twilio busca por su nombre clases Java del paquete `tvo.webrtc` (la
// WebRTC que lleva dentro) y, sin ellas, aborta al cargarse: la app se cerraba al segundo de pulsar «llamar»
// («Check failed: !clazz.is_null() tvo/webrtc/WebRtcClassLoader», en el Xiaomi de Micha y en el emulador). iOS no
// pasa por R8. Son las reglas que pide Twilio para su SDK de Android.
const fs = require('fs');
const path = require('path');
const { withDangerousMod } = require('expo/config-plugins');

const MARCA = '# Twilio Voice (plugins/proguard-twilio.js)';
const REGLAS = `
${MARCA}
-keep class com.twilio.** { *; }
-keep class tvo.webrtc.** { *; }
-dontwarn tvo.webrtc.**
-keepattributes InnerClasses
`;

module.exports = function conReglasDeTwilio(config) {
  return withDangerousMod(config, [
    'android',
    (cfg) => {
      const fichero = path.join(cfg.modRequest.platformProjectRoot, 'app', 'proguard-rules.pro');
      const actual = fs.existsSync(fichero) ? fs.readFileSync(fichero, 'utf8') : '';
      if (!actual.includes(MARCA)) fs.writeFileSync(fichero, actual + REGLAS);
      return cfg;
    },
  ]);
};
