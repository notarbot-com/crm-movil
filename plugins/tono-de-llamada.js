// El tono de llamada mientras suena al otro lado (20-dic-2026, Ignacio: «cuando llamo no me da tonos y me pone un
// poco nervioso»). El CRM llama con <Dial answerOnBridge>: hasta que descuelgan no llega audio. El SDK de Twilio en
// iOS pone él solo un tono al empezar a sonar (callDidStartRinging → playRingback), pero solo si la app lleva un
// «ringtone.wav» en el bundle; sin él, silencio. Este plugin lo mete: recursos/ringtone.wav (425 Hz, 1,5 s sonando y
// 3 s de pausa, el de España). Android ya trae el suyo dentro del SDK.
const fs = require('fs');
const path = require('path');
const { withXcodeProject, IOSConfig } = require('expo/config-plugins');

module.exports = function conTonoDeLlamada(config) {
  return withXcodeProject(config, (cfg) => {
    const nombre = cfg.modRequest.projectName;
    const origen = path.join(cfg.modRequest.projectRoot, 'recursos', 'ringtone.wav');
    const destino = path.join(cfg.modRequest.platformProjectRoot, nombre, 'ringtone.wav');
    fs.copyFileSync(origen, destino);
    const relativo = path.join(nombre, 'ringtone.wav');
    if (!cfg.modResults.hasFile(relativo)) {
      IOSConfig.XcodeUtils.addResourceFileToGroup({
        filepath: relativo,
        groupName: nombre,
        project: cfg.modResults,
        isBuildFile: true,
      });
    }
    return cfg;
  });
};
