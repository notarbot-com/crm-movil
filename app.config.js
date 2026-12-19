// El número de build lo pone el flujo de GitHub (BUILD_NUMBER = número de la ejecución): cada subida, uno mayor.
module.exports = ({ config }) => {
  const n = process.env.BUILD_NUMBER;
  if (!n) return config;
  return {
    ...config,
    ios: { ...config.ios, buildNumber: String(n) },
    android: { ...config.android, versionCode: Number(n) },
  };
};
