/**
 * CRM NotarBot para el móvil: abre el CRM de siempre (notarbotddbb.vercel.app) y, cuando en él se pulsa
 * «Llamar», la llamada sale por el SDK nativo de Twilio con el número del CRM. Así aguanta con la pantalla
 * bloqueada o en otra app (CallKit en iPhone, notificación de llamada en Android), que es lo que el navegador
 * del móvil no hace.
 *
 * La llamada es la misma que la del navegador del ordenador: la TwiML app del CRM marca, graba y, al colgar,
 * deja el resumen en la ficha. Aquí solo se habla.
 *
 * Mensajes con la web (src/components/telefono/telefono-provider.tsx del CRM):
 *   web → app   window.ReactNativeWebView.postMessage(JSON)  {tipo: hola | llamar | colgar | mudo | digitos | altavoz | pantalla}
 *   app → web   evento «crm-app» en window                    {tipo: 'estado', estado, numero, nombre, …, error?}
 * La web reconoce la app por «NotarBotCRM/1» en el agente de usuario.
 */
import { useCallback, useEffect, useRef, useState, type ComponentType, type ReactElement, type Ref } from 'react';
import {
  ActivityIndicator,
  AppState,
  BackHandler,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import RNWebView, { type WebViewMessageEvent } from 'react-native-webview';
import type { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes';
import { AudioDevice, Call, Voice } from '@twilio/voice-react-native-sdk';
import { requestRecordingPermissionsAsync } from 'expo-audio';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { requireOptionalNativeModule } from 'expo-modules-core';

const CRM = 'https://notarbotddbb.vercel.app';
const HOST_CRM = new URL(CRM).host;
/** Versión del protocolo con la web: si cambia lo que se manda, sube y la web puede distinguir. */
const AGENTE = 'NotarBotCRM/1';

type EstadoLlamada = 'libre' | 'llamando' | 'en_curso';
interface Info {
  estado: EstadoLlamada;
  numero: string | null;
  nombre: string | null;
  notarioId: string | null;
  /** Cuándo contestaron (ms), para el reloj de la web. */
  inicio: number | null;
  mudo: boolean;
  altavoz: boolean;
}
/** Pantalla apagada con el móvil en la oreja durante la llamada (modules/proximidad, solo Android; en iPhone, null). */
const Proximidad = requireOptionalNativeModule<{ activar(activo: boolean): boolean }>('Proximidad');
function proximidad(activo: boolean) {
  try {
    Proximidad?.activar(activo);
  } catch {
    // Sin sensor de proximidad: la llamada sigue igual.
  }
}

/**
 * La pantalla encendida mientras la ronda automática llama (lo pide la web; Ignacio, 28-dic-2026): si se apaga, el
 * móvil duerme la web y no sale la siguiente llamada.
 */
const RONDA = 'ronda';
function pantallaEncendida(valor: boolean) {
  (valor ? activateKeepAwakeAsync(RONDA) : deactivateKeepAwake(RONDA)).catch(() => {});
}

const LIBRE: Info = { estado: 'libre', numero: null, nombre: null, notarioId: null, inicio: null, mudo: false, altavoz: false };

type Mensaje =
  | { tipo: 'hola' }
  | { tipo: 'llamar'; token: string; numero: string; nombre?: string | null; notarioId?: string | null }
  | { tipo: 'colgar' }
  | { tipo: 'mudo'; valor: boolean }
  | { tipo: 'digitos'; valor: string }
  | { tipo: 'altavoz'; valor: boolean }
  | { tipo: 'pantalla'; valor: boolean };

const voice = new Voice();

/**
 * Prueba de la integración continua (scripts/probar-android.sh, 22-dic-2026): `crmnotarbot://probar-llamada` intenta
 * una llamada con este token, que Twilio rechaza (firma falsa), para comprobar en el emulador que el camino nativo
 * de la llamada no cierra la app. No llama a nadie: sin un token bueno Twilio no deja salir la llamada.
 */
const ENLACE_PRUEBA = 'crmnotarbot://probar-llamada';
// En trozos: entero, el escáner de secretos de GitHub lo toma por un token de verdad.
const TOKEN_PRUEBA = [
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCIsImN0eSI6InR3aWxpby1mcGE7dj0xIn0',
  'eyJqdGkiOiJTSzAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwLTEiLCJncmFudHMiOnsiaWRlbnRpdHkiOiJwcnVlYmFfY2kiLCJ2b2ljZSI6eyJvdXRnb2luZyI6eyJhcHBsaWNhdGlvbl9zaWQiOiJBUDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwIn19fSwiaWF0IjoxNzY2MDAwMDAwLCJleHAiOjQxMDI0NDQ4MDAsImlzcyI6IlNLMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAiLCJzdWIiOiJBQzAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwIn0',
  'ZmlybWEtZmFsc2E',
].join('.');

/**
 * Los tipos de react-native-webview 14.0.1 se quedan en `never` con React 19.3 / TypeScript 6 (la intersección
 * de las props de iOS, Android y Windows choca): se declaran aquí solo las que se usan.
 */
interface ControlesWebView {
  injectJavaScript: (js: string) => void;
  reload: () => void;
  goBack: () => void;
}
interface PropsWebView {
  ref?: Ref<ControlesWebView>;
  source: { uri: string };
  style?: StyleProp<ViewStyle>;
  applicationNameForUserAgent?: string;
  onMessage?: (e: WebViewMessageEvent) => void;
  onShouldStartLoadWithRequest?: (r: ShouldStartLoadRequest) => boolean;
  onOpenWindow?: (e: { nativeEvent: { targetUrl: string } }) => void;
  onNavigationStateChange?: (n: { canGoBack: boolean }) => void;
  onLoadStart?: () => void;
  onLoadEnd?: () => void;
  onContentProcessDidTerminate?: () => void;
  onRenderProcessGone?: () => void;
  sharedCookiesEnabled?: boolean;
  allowsBackForwardNavigationGestures?: boolean;
  pullToRefreshEnabled?: boolean;
  allowsInlineMediaPlayback?: boolean;
  setSupportMultipleWindows?: boolean;
  textZoom?: number;
  startInLoadingState?: boolean;
  renderLoading?: () => ReactElement;
  renderError?: () => ReactElement;
}
const WebView = RNWebView as unknown as ComponentType<PropsWebView>;

/** Del CRM (o de Supabase, por si el acceso redirige): se queda dentro. Lo demás, fuera (WhatsApp, correo, teléfono…). */
function esDelCrm(url: string): boolean {
  if (url.startsWith('about:') || url.startsWith('blob:') || url.startsWith('data:')) return true;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && (u.host === HOST_CRM || u.host.endsWith('.supabase.co'));
  } catch {
    return false;
  }
}

function mensajeDeError(e: unknown): string {
  return e instanceof Error && e.message ? e.message : 'error desconocido';
}

export default function App() {
  return (
    <SafeAreaProvider>
      <Pantalla />
    </SafeAreaProvider>
  );
}

function Pantalla() {
  const web = useRef<ControlesWebView>(null);
  const llamada = useRef<Call | null>(null);
  const info = useRef<Info>(LIBRE);
  const atras = useRef(false);
  const [clave, setClave] = useState(0);

  const avisarWeb = useCallback((extra?: { error?: string }) => {
    const detalle = JSON.stringify({ tipo: 'estado', ...info.current, ...extra });
    web.current?.injectJavaScript(`window.dispatchEvent(new CustomEvent('crm-app',{detail:${detalle}}));true;`);
  }, []);

  const publicar = useCallback(
    (cambios: Partial<Info>, extra?: { error?: string }) => {
      info.current = { ...info.current, ...cambios };
      // Llamando o hablando sin altavoz: la oreja apaga la pantalla (Micha, 22-dic-2026: la oreja colgaba).
      proximidad(info.current.estado !== 'libre' && !info.current.altavoz);
      avisarWeb(extra);
    },
    [avisarWeb],
  );

  const terminar = useCallback(
    (error?: string) => {
      llamada.current = null;
      publicar(LIBRE, error ? { error } : undefined);
    },
    [publicar],
  );

  const llamar = useCallback(
    async (m: Extract<Mensaje, { tipo: 'llamar' }>) => {
      if (llamada.current || info.current.estado !== 'libre') {
        avisarWeb({ error: 'Ya hay una llamada en curso.' });
        return;
      }
      const nombre = m.nombre?.trim() || null;
      publicar({ ...LIBRE, estado: 'llamando', numero: m.numero, nombre, notarioId: m.notarioId ?? null });
      const permiso = await requestRecordingPermissionsAsync().catch(() => null);
      if (!permiso?.granted) {
        terminar('Da permiso al micrófono (Ajustes › CRM NotarBot) para poder llamar.');
        return;
      }
      try {
        const c = await voice.connect(m.token, {
          // Los mismos parámetros que manda el navegador; «via» solo dice que la llamada salió de la app.
          params: { To: m.numero, notarioId: m.notarioId ?? '', via: 'app' },
          contactHandle: nombre ?? m.numero,
          notificationDisplayName: nombre ?? m.numero,
        });
        llamada.current = c;
        c.on(Call.Event.Connected, () => publicar({ estado: 'en_curso', inicio: Date.now() }));
        c.on(Call.Event.ConnectFailure, (e) => terminar(`No se ha podido llamar: ${e.message}`));
        c.on(Call.Event.Disconnected, (e) => terminar(e ? `La llamada se ha cortado: ${e.message}` : undefined));
      } catch (e) {
        terminar(`No se ha podido llamar: ${mensajeDeError(e)}`);
      }
    },
    [avisarWeb, publicar, terminar],
  );

  const altavoz = useCallback(
    async (valor: boolean) => {
      try {
        const { audioDevices } = await voice.getAudioDevices();
        const tipo = valor ? AudioDevice.Type.Speaker : AudioDevice.Type.Earpiece;
        const destino = audioDevices.find((d) => d.type === tipo);
        if (destino) await destino.select();
        publicar({ altavoz: valor && !!destino });
      } catch (e) {
        avisarWeb({ error: `No se ha podido cambiar el altavoz: ${mensajeDeError(e)}` });
      }
    },
    [avisarWeb, publicar],
  );

  const alMensaje = useCallback(
    (ev: WebViewMessageEvent) => {
      // Solo hace caso a la página del CRM.
      if (!esDelCrm(ev.nativeEvent.url) || ev.nativeEvent.url.startsWith('about:')) return;
      let m: Mensaje;
      try {
        m = JSON.parse(ev.nativeEvent.data) as Mensaje;
      } catch {
        return;
      }
      const c = llamada.current;
      switch (m?.tipo) {
        case 'hola':
          avisarWeb();
          break;
        case 'llamar':
          if (typeof m.token === 'string' && typeof m.numero === 'string' && /^\+\d{6,15}$/.test(m.numero)) void llamar(m);
          break;
        case 'colgar':
          if (c) c.disconnect().catch(() => terminar());
          else terminar();
          break;
        case 'mudo':
          if (c)
            c.mute(!!m.valor)
              .then(() => publicar({ mudo: !!m.valor }))
              .catch(() => avisarWeb());
          break;
        case 'digitos':
          if (c && typeof m.valor === 'string' && /^[0-9*#]{1,32}$/.test(m.valor)) c.sendDigits(m.valor).catch(() => {});
          break;
        case 'altavoz':
          if (c) void altavoz(!!m.valor);
          break;
        case 'pantalla':
          pantallaEncendida(!!m.valor);
          break;
      }
    },
    [altavoz, avisarWeb, llamar, publicar, terminar],
  );

  // La prueba de la integración continua (ENLACE_PRUEBA): el camino nativo de una llamada, sin la web.
  useEffect(() => {
    const probar = (url?: string | null) => {
      if (url === ENLACE_PRUEBA) void llamar({ tipo: 'llamar', token: TOKEN_PRUEBA, numero: '+34600000000', nombre: 'Prueba' });
    };
    Linking.getInitialURL().then(probar).catch(() => {});
    const s = Linking.addEventListener('url', (e) => probar(e.url));
    return () => s.remove();
  }, [llamar]);

  // Al volver a la app (o tras colgar desde la pantalla bloqueada) la web vuelve a saber cómo está la llamada.
  useEffect(() => {
    const s = AppState.addEventListener('change', (a) => {
      if (a === 'active') avisarWeb();
    });
    return () => s.remove();
  }, [avisarWeb]);

  useEffect(() => {
    const h = (_lista: AudioDevice[], elegido?: AudioDevice) => {
      if (llamada.current) publicar({ altavoz: elegido?.type === AudioDevice.Type.Speaker });
    };
    voice.on(Voice.Event.AudioDevicesUpdated, h);
    return () => {
      voice.off(Voice.Event.AudioDevicesUpdated, h);
    };
  }, [publicar]);

  // Android: el botón «atrás» vuelve en el CRM antes de salir de la app.
  useEffect(() => {
    const s = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!atras.current) return false;
      web.current?.goBack();
      return true;
    });
    return () => s.remove();
  }, []);

  const abrirFuera = useCallback((url: string) => {
    Linking.openURL(url).catch(() => {});
  }, []);

  const alNavegar = useCallback(
    (req: ShouldStartLoadRequest) => {
      if (req.isTopFrame === false) return true;
      if (esDelCrm(req.url)) return true;
      abrirFuera(req.url);
      return false;
    },
    [abrirFuera],
  );

  return (
    <SafeAreaView style={estilos.fondo} edges={['top', 'bottom', 'left', 'right']}>
      <StatusBar style="light" />
      <WebView
        key={clave}
        ref={web}
        source={{ uri: CRM }}
        style={estilos.fondo}
        applicationNameForUserAgent={AGENTE}
        onMessage={alMensaje}
        onShouldStartLoadWithRequest={alNavegar}
        onOpenWindow={(e) => {
          const url = e.nativeEvent.targetUrl;
          // Un enlace del CRM que abre pestaña (p. ej. la grabación) se abre aquí, que es donde está la sesión.
          if (esDelCrm(url)) web.current?.injectJavaScript(`window.location.href=${JSON.stringify(url)};true;`);
          else abrirFuera(url);
        }}
        onNavigationStateChange={(n) => {
          atras.current = n.canGoBack;
        }}
        // Página nueva o recargada: si sigue la ronda, la web lo vuelve a pedir.
        onLoadStart={() => pantallaEncendida(false)}
        onLoadEnd={() => avisarWeb()}
        onContentProcessDidTerminate={() => web.current?.reload()}
        onRenderProcessGone={() => setClave((k) => k + 1)}
        sharedCookiesEnabled
        allowsBackForwardNavigationGestures
        pullToRefreshEnabled
        allowsInlineMediaPlayback
        setSupportMultipleWindows
        textZoom={100}
        startInLoadingState
        renderLoading={() => (
          <View style={estilos.centro}>
            <ActivityIndicator color="#d4a64a" size="large" />
          </View>
        )}
        renderError={() => (
          <View style={estilos.centro}>
            <Text style={estilos.texto}>No hay conexión con el CRM.</Text>
            <Pressable style={estilos.boton} onPress={() => setClave((k) => k + 1)}>
              <Text style={estilos.textoBoton}>Volver a intentarlo</Text>
            </Pressable>
          </View>
        )}
      />
    </SafeAreaView>
  );
}

const estilos = StyleSheet.create({
  fondo: { flex: 1, backgroundColor: '#000' },
  centro: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: '#000', gap: 16 },
  texto: { color: '#e5e5e5', fontSize: 16 },
  boton: { backgroundColor: '#d4a64a', borderRadius: 10, paddingHorizontal: 18, paddingVertical: 10 },
  textoBoton: { color: '#000', fontWeight: '600', fontSize: 15 },
});
