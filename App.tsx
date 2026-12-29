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
 *   web → app   window.ReactNativeWebView.postMessage(JSON)  {tipo: hola | llamar | colgar | mudo | digitos | altavoz | pantalla | ronda}
 *   app → web   evento «crm-app» en window                    {tipo: 'estado', estado, numero, nombre, …, ronda, error?}
 * La web reconoce la app por «NotarBotCRM/N» en el agente de usuario (2: la ronda sigue en segundo plano).
 *
 * La ronda automática (29-dic-2026, Ignacio: «hasta que no la pare, eso es lo que manda»): con la app delante la lleva la
 * web. Al salir de la app el sistema duerme la web, así que la web deja aquí la cola (`ronda`) y, en segundo plano, la
 * siguiente llamada la lanza la app. Al volver, la web recibe cómo acabó cada una (`ronda.hechas`) y sigue ella.
 */
import { useCallback, useEffect, useRef, useState, type ComponentType, type ReactElement, type Ref } from 'react';
import {
  ActivityIndicator,
  AppState,
  BackHandler,
  Linking,
  Platform,
  Pressable,
  Settings,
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
import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from 'expo-audio';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { requireOptionalNativeModule } from 'expo-modules-core';

const CRM = 'https://notarbotddbb.vercel.app';
const HOST_CRM = new URL(CRM).host;
/** Versión del protocolo con la web: si cambia lo que se manda, sube y la web puede distinguir. */
const AGENTE = 'NotarBotCRM/2';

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

/** Segundo plano (modules/ronda): el servicio de Android, el margen de iPhone entre llamadas y una espera del sistema. */
const Ronda = requireOptionalNativeModule<{
  activar(activa: boolean): boolean;
  aguantar(si: boolean): void;
  esperar(ms: number): Promise<void>;
}>('Ronda');
/** Una de las que quedan por llamar. `desde` y `hasta` (ms): cuándo se la puede llamar (que esté abierta). */
interface Pendiente {
  id: string;
  notarioId: string | null;
  numero: string;
  nombre: string | null;
  desde?: number | null;
  hasta?: number | null;
}
interface ColaRonda {
  token: string;
  /** Hasta cuándo vale el token (ms). */
  caduca: number;
  espera: number;
  cola: Pendiente[];
}
interface Hecha {
  id: string | null;
  notarioId: string | null;
  numero: string | null;
  contestada: boolean;
  fin: number;
}
const TELEFONO = /^\+\d{6,15}$/;
/** La misma no se repite antes de esto, aunque la cola que tenemos sea la de antes de llamarla. */
const SIN_REPETIR = 5 * 60_000;
const enSegundoPlano = () => AppState.currentState === 'background';

const LIBRE: Info = { estado: 'libre', numero: null, nombre: null, notarioId: null, inicio: null, mudo: false, altavoz: false };

type Mensaje =
  | { tipo: 'hola' }
  | { tipo: 'llamar'; token: string; numero: string; nombre?: string | null; notarioId?: string | null }
  | { tipo: 'colgar' }
  | { tipo: 'mudo'; valor: boolean }
  | { tipo: 'digitos'; valor: string }
  | { tipo: 'altavoz'; valor: boolean }
  | { tipo: 'pantalla'; valor: boolean }
  | ({ tipo: 'ronda' } & Partial<ColaRonda>);

const voice = new Voice();

/**
 * Prueba de la integración continua (scripts/probar-android.sh, 22-dic-2026): `crmnotarbot://probar-llamada` intenta
 * una llamada con este token, que Twilio rechaza (firma falsa), para comprobar en el emulador que el camino nativo
 * de la llamada no cierra la app. No llama a nadie: sin un token bueno Twilio no deja salir la llamada.
 */
const ENLACE_PRUEBA = 'crmnotarbot://probar-llamada';
/** Lo mismo con la ronda: deja dos en la cola; al salir de la app tienen que intentarse las dos. */
const ENLACE_PRUEBA_RONDA = 'crmnotarbot://probar-ronda';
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

  // La ronda: la cola que dejó la web, lo que ha llamado la app por su cuenta y por qué se paró, si se paró sola.
  const ronda = useRef<ColaRonda | null>(null);
  const hechas = useRef<Hecha[]>([]);
  const parada = useRef<{ motivo: string; at: number } | null>(null);
  const lanzadas = useRef(new Map<string, number>());
  /** La que está llamando la app por su cuenta. */
  const enRonda = useRef<{ id: string; at: number } | null>(null);
  const fallos = useRef(0);
  const turno = useRef(0);
  const seguirRef = useRef<(espera?: number) => Promise<void>>(async () => {});

  const avisarWeb = useCallback((extra?: { error?: string }) => {
    const detalle = JSON.stringify({ tipo: 'estado', ...info.current, ronda: { hechas: hechas.current, parada: parada.current }, ...extra });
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
    (error?: string, sinSalir = false) => {
      llamada.current = null;
      const { notarioId, numero, inicio, estado } = info.current;
      const mia = enRonda.current;
      if (mia) console.log(`[ronda] acaba: ${error ?? 'bien'}`);
      enRonda.current = null;
      // Con la web dormida, cómo acabó se lo cuenta la app cuando vuelva.
      const fondo = enSegundoPlano() && estado !== 'libre';
      if (fondo && sinSalir) {
        // No ha llegado a llamar a nadie (sin red, o el sistema no ha dejado): no se apunta y sigue la primera.
        if (mia) lanzadas.current.delete(mia.id);
        fallos.current++;
      } else if (fondo) {
        const fin = Date.now();
        hechas.current = [...hechas.current.slice(-300), { id: mia?.id ?? null, notarioId, numero, contestada: !!inicio, fin }];
        if (mia) fallos.current = !inicio && fin - mia.at < 4000 ? fallos.current + 1 : 0;
      }
      if (error) console.log(`[llamada] ${AppState.currentState}: ${error}`);
      publicar(LIBRE, error ? { error } : undefined);
      if (fondo) void seguirRef.current();
    },
    [publicar],
  );

  const pararRonda = useCallback((motivo?: string) => {
    if (motivo) parada.current = { motivo, at: Date.now() };
    ronda.current = null;
    turno.current++;
    fallos.current = 0;
    Ronda?.aguantar(false);
    Ronda?.activar(false);
  }, []);

  const llamar = useCallback(
    async (m: Extract<Mensaje, { tipo: 'llamar' }>) => {
      if (llamada.current || info.current.estado !== 'libre') {
        // En la ronda puede haberla lanzado la app mientras volvías: la web se pone con la que hay.
        avisarWeb(ronda.current ? undefined : { error: 'Ya hay una llamada en curso.' });
        return;
      }
      const nombre = m.nombre?.trim() || null;
      let haSonado = false;
      publicar({ ...LIBRE, estado: 'llamando', numero: m.numero, nombre, notarioId: m.notarioId ?? null });
      // Pedirlo abre una pantalla del sistema aunque ya esté dado, y en segundo plano Android la bloquea y no contesta.
      let permiso = await getRecordingPermissionsAsync().catch(() => null);
      if (!permiso?.granted && !enSegundoPlano()) permiso = await requestRecordingPermissionsAsync().catch(() => null);
      if (!permiso?.granted) {
        terminar('Da permiso al micrófono (Ajustes › CRM NotarBot) para poder llamar.', true);
        return;
      }
      try {
        if (enSegundoPlano()) console.log('[ronda] conectando');
        const c = await voice.connect(m.token, {
          // Los mismos parámetros que manda el navegador; «via» solo dice que la llamada salió de la app.
          params: { To: m.numero, notarioId: m.notarioId ?? '', via: 'app' },
          contactHandle: nombre ?? m.numero,
          notificationDisplayName: nombre ?? m.numero,
        });
        llamada.current = c;
        c.on(Call.Event.Ringing, () => {
          haSonado = true;
          Ronda?.aguantar(false);
        });
        c.on(Call.Event.Connected, () => publicar({ estado: 'en_curso', inicio: Date.now() }));
        c.on(Call.Event.ConnectFailure, (e) => terminar(`No se ha podido llamar: ${e.message}`, !haSonado));
        c.on(Call.Event.Disconnected, (e) => terminar(e ? `La llamada se ha cortado: ${e.message}` : undefined));
      } catch (e) {
        terminar(`No se ha podido llamar: ${mensajeDeError(e)}`, true);
      }
    },
    [avisarWeb, publicar, terminar],
  );

  /** La siguiente de la ronda, con la app en segundo plano. Con ella delante no hace nada: la lleva la web. */
  const seguir = useCallback(
    async (espera?: number) => {
      const r = ronda.current;
      if (!r || !Ronda || !enSegundoPlano()) return;
      const mio = ++turno.current;
      let ms = espera ?? r.espera;
      if (fallos.current >= 2) {
        // Dos seguidas que no salen. En Android se prueba cada minuto, por si era la red; en iPhone no hay margen para
        // esperar tanto: sigue la web en cuanto vuelvas a la app.
        if (fallos.current >= 12) {
          pararRonda('las llamadas no salen');
          return;
        }
        if (Platform.OS !== 'android') {
          console.log('[ronda] a la espera de volver a la app');
          Ronda.aguantar(false);
          return;
        }
        ms = Math.max(ms, 60_000);
      }
      Ronda.aguantar(true);
      console.log(`[ronda] espera ${ms}`);
      // El del sistema, que en segundo plano no se para; el de JavaScript, de respaldo.
      const gana = await Promise.race([
        Ronda.esperar(ms).then(
          () => 'sistema',
          (e) => `error: ${mensajeDeError(e)}`,
        ),
        new Promise<string>((ok) => setTimeout(() => ok('js'), ms + 250)),
      ]);
      console.log(`[ronda] espera hecha (${gana}); ${AppState.currentState}, ${info.current.estado}`);
      // Has vuelto a la app, la has parado o ya hay otra llamada.
      if (turno.current !== mio || !ronda.current) return;
      if (!enSegundoPlano() || llamada.current || info.current.estado !== 'libre') {
        Ronda.aguantar(false);
        return;
      }
      const ahora = Date.now();
      if (ahora > ronda.current.caduca) {
        pararRonda('llevaba horas en segundo plano');
        return;
      }
      const quedan = ronda.current.cola.filter((p) => ahora - (lanzadas.current.get(p.id) ?? 0) > SIN_REPETIR && !(p.hasta && ahora >= p.hasta));
      const p = quedan.find((x) => !x.desde || ahora >= x.desde);
      if (!p) {
        Ronda.aguantar(false);
        // Las que quedan abren más tarde: en Android se espera; en iPhone, al volver a la app.
        if (quedan.length && Platform.OS === 'android') void seguirRef.current(30_000);
        return;
      }
      lanzadas.current.set(p.id, ahora);
      enRonda.current = { id: p.id, at: ahora };
      console.log('[ronda] siguiente en segundo plano');
      void llamar({ tipo: 'llamar', token: ronda.current.token, numero: p.numero, nombre: p.nombre, notarioId: p.notarioId });
    },
    [llamar, pararRonda],
  );
  seguirRef.current = seguir;

  /** La cola que manda la web cada vez que cambia. Vacía: la ronda se ha parado o ha terminado. */
  const ponerRonda = useCallback(
    (m: Partial<ColaRonda>) => {
      const cola = (Array.isArray(m.cola) ? m.cola : []).filter((p) => !!p && typeof p.id === 'string' && typeof p.numero === 'string' && TELEFONO.test(p.numero)).slice(0, 500);
      if (typeof m.token !== 'string' || !cola.length) {
        pararRonda();
        return;
      }
      const nueva = !ronda.current;
      ronda.current = { token: m.token, caduca: Number(m.caduca) || Date.now() + 50 * 60_000, espera: Math.min(Math.max(Number(m.espera) || 3000, 1000), 20_000), cola };
      if (nueva) {
        fallos.current = 0;
        // Con la app delante: Android no deja encenderlo desde el fondo.
        Ronda?.activar(true);
      }
    },
    [pararRonda],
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
          if (typeof m.token === 'string' && typeof m.numero === 'string' && TELEFONO.test(m.numero)) void llamar(m);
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
        case 'ronda':
          ponerRonda(m);
          break;
      }
    },
    [altavoz, avisarWeb, llamar, ponerRonda, publicar, terminar],
  );

  // La prueba de la integración continua (ENLACE_PRUEBA): el camino nativo de una llamada, sin la web.
  useEffect(() => {
    const probar = (url?: string | null) => {
      if (url === ENLACE_PRUEBA) void llamar({ tipo: 'llamar', token: TOKEN_PRUEBA, numero: '+34600000000', nombre: 'Prueba' });
      if (url === ENLACE_PRUEBA_RONDA) {
        ponerRonda({
          token: TOKEN_PRUEBA,
          cola: ['1', '2'].map((n) => ({ id: `prueba-${n}`, notarioId: null, numero: `+3460000000${n}`, nombre: `Prueba ${n}` })),
        });
      }
    };
    Linking.getInitialURL().then(probar).catch(() => {});
    // En el simulador de iPhone, un enlace pide confirmación: allí se arranca con «-probarRonda 1» (scripts/probar-ios.sh).
    if (Platform.OS === 'ios' && Settings.get('probarRonda')) setTimeout(() => probar(ENLACE_PRUEBA_RONDA), 8000); // con la web ya cargada
    if (Platform.OS === 'ios' && Settings.get('probarLlamada')) setTimeout(() => probar(ENLACE_PRUEBA), 8000);
    const s = Linking.addEventListener('url', (e) => probar(e.url));
    return () => s.remove();
  }, [llamar, ponerRonda]);

  // Al volver a la app (o tras colgar desde la pantalla bloqueada) la web vuelve a saber cómo está la llamada.
  useEffect(() => {
    const s = AppState.addEventListener('change', (a) => {
      if (a === 'active') {
        // Vuelve a llevarla la web.
        turno.current++;
        fallos.current = 0;
        Ronda?.aguantar(false);
        avisarWeb();
      } else if (a === 'background' && ronda.current && !llamada.current && info.current.estado === 'libre') {
        // Has salido entre una llamada y la siguiente.
        void seguir();
      }
    });
    return () => s.remove();
  }, [avisarWeb, seguir]);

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
        // En segundo plano no se toca la ronda: el sistema ha recargado la web dormida y la lleva la app.
        onLoadStart={() => {
          pantallaEncendida(false);
          if (!enSegundoPlano()) pararRonda();
        }}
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
