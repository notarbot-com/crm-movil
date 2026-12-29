Pod::Spec.new do |s|
  s.name           = 'Ronda'
  s.version        = '1.0.0'
  s.summary        = 'La ronda automática sigue con el CRM en segundo plano'
  s.description    = 'Tiempo de ejecución entre una llamada y la siguiente con la app en segundo plano'
  s.author         = 'NotarBot'
  s.homepage       = 'https://notarbot.com'
  s.license        = 'UNLICENSED'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = '**/*.{h,m,mm,swift}'
end
