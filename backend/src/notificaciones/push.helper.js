import fs from 'node:fs';
import { query } from '../db.js';

/**
 * Notificaciones push con Firebase Cloud Messaging (PLAN-PUSH-NOTIFICACIONES.md), adaptado de ISE.
 * La cuenta de servicio se lee de FIREBASE_SERVICE_ACCOUNT_PATH (local) o del Secret File de Render
 * (/etc/secrets/firebase-service-account.json). Sin ella el push queda apagado y la campana sigue igual.
 * Nunca rompe la operación que originó el aviso.
 */
const RUTAS = [process.env.FIREBASE_SERVICE_ACCOUNT_PATH, '/etc/secrets/firebase-service-account.json'].filter(Boolean);
const INVALIDOS = ['messaging/registration-token-not-registered', 'messaging/invalid-registration-token', 'messaging/invalid-argument'];
let mensajeria; // undefined: sin iniciar; null: apagado
let iniciando = null;

export async function iniciarPush() {
  if (mensajeria !== undefined) return mensajeria;
  if (iniciando) return iniciando;
  iniciando = (async () => {
    mensajeria = null;
    try {
      const ruta = RUTAS.find((r) => fs.existsSync(r));
      if (!ruta) { console.log('[Push] Sin cuenta de servicio de Firebase: push apagado (la campana funciona igual).'); return null; }
      const { initializeApp, getApps, cert } = await import('firebase-admin/app');
      const { getMessaging } = await import('firebase-admin/messaging');
      const cuenta = JSON.parse(fs.readFileSync(ruta, 'utf8'));
      const app = getApps()[0] ?? initializeApp({ credential: cert(cuenta) });
      mensajeria = getMessaging(app);
      console.log(`[Push] Firebase listo (proyecto ${cuenta.project_id}).`);
    } catch (err) {
      console.error('[Push] No se pudo iniciar Firebase:', err.message);
    }
    return mensajeria;
  })();
  return iniciando;
}

export const pushActivo = () => !!mensajeria;

const recortar = (t, n) => (t && t.length > n ? t.slice(0, n - 1) + '…' : t ?? '');

/** filas: [{ idUsuario, tipo, titulo, mensaje, enlace }] (las mismas de la campana). */
async function enviar(filas) {
  const validas = (filas ?? []).filter((f) => f?.idUsuario);
  if (!validas.length) return 0;
  const m = await iniciarPush();
  if (!m) return 0;
  const ids = [...new Set(validas.map((f) => Number(f.idUsuario)))];
  const d = await query('SELECT id_usuario, token FROM public.dispositivos_push WHERE id_usuario = ANY($1::bigint[])', [ids]);
  if (!d.rowCount) return 0;
  let enviados = 0;
  for (const f of validas) {
    const tokens = d.rows.filter((x) => Number(x.id_usuario) === Number(f.idUsuario)).map((x) => x.token);
    if (!tokens.length) continue;
    const r = await m.sendEachForMulticast({
      tokens,
      notification: { title: recortar(f.titulo, 120), body: recortar(f.mensaje ?? '', 200) },
      data: { enlace: f.enlace ?? '', tipo: f.tipo ?? '' },
      android: { priority: 'high', notification: { channelId: 'avisos', sound: 'default' } },
    });
    enviados += r.successCount ?? 0;
    const malos = (r.responses ?? []).map((x, i) => (!x.success && INVALIDOS.includes(x.error?.code) ? tokens[i] : null)).filter(Boolean);
    if (malos.length) await query('DELETE FROM public.dispositivos_push WHERE token = ANY($1::text[])', [malos]);
    if (r.successCount) await query('UPDATE public.dispositivos_push SET ultimo_uso_en = now() WHERE token = ANY($1::text[])', [tokens.filter((t) => !malos.includes(t))]);
  }
  return enviados;
}

/**
 * Push silencioso (solo datos, sin aviso visible) para que la campana de la app se actualice
 * cuando el usuario lee avisos en otro dispositivo. Solo a teléfonos con app 1.3.1 o superior
 * (la 1.3 mostraría un aviso vacío): las que informan su versión al registrarse.
 */
export function enviarSincronizacion(idUsuario, noLeidas) {
  enviarSilencioso([idUsuario], { accion: 'sincronizar', noLeidas: String(noLeidas) });
}

/** Push silencioso a los teléfonos (1.3.1+) de varios usuarios; data: solo textos. */
export function enviarSilencioso(idsUsuario, data) {
  (async () => {
    const ids = [...new Set((idsUsuario ?? []).map(Number).filter(Boolean))];
    if (!ids.length) return;
    const m = await iniciarPush();
    if (!m) return;
    const d = await query('SELECT token FROM public.dispositivos_push WHERE id_usuario = ANY($1::bigint[]) AND app_version IS NOT NULL', [ids]);
    for (let i = 0; i < d.rows.length; i += 500) { // FCM: máximo 500 tokens por envío
      const tokens = d.rows.slice(i, i + 500).map((x) => x.token);
      const r = await m.sendEachForMulticast({ tokens, data, android: { priority: 'normal' } });
      const malos = (r.responses ?? []).map((x, j) => (!x.success && INVALIDOS.includes(x.error?.code) ? tokens[j] : null)).filter(Boolean);
      if (malos.length) await query('DELETE FROM public.dispositivos_push WHERE token = ANY($1::text[])', [malos]);
    }
  })().catch((err) => console.error('[Push] Error en push silencioso:', err.message));
}

/** En segundo plano: no demora la respuesta ni rompe nada si falla. */
export function enviarPush(filas) {
  enviar(filas).catch((err) => console.error('[Push] Error al enviar:', err.message));
}
