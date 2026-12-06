import { query } from '../db.js';
import { enviarSincronizacion } from './push.helper.js';

/**
 * Campana en tiempo real: cuando cambian los avisos de un usuario (llega uno nuevo, marca uno
 * como leído o todos), sus pestañas abiertas en la web se enteran al instante por un flujo SSE
 * (GET /api/notificaciones/flujo) y sus teléfonos por un push silencioso (sin aviso visible).
 * Un solo proceso en Render: la lista de suscriptores vive en memoria.
 */
const suscriptores = new Map(); // idUsuario -> Set<res>
const capituloDe = new WeakMap(); // res -> id del capítulo de la sesión (la cinta de anuncios es por capítulo)
const LATIDO_MS = 25_000;
const DURACION_MAX_MS = 30 * 60_000; // el navegador se vuelve a conectar (y se revalida la sesión)

async function contarNoLeidas(idUsuario) {
  const r = await query('SELECT COUNT(*)::int AS n FROM public.notificaciones WHERE id_usuario = $1 AND leida_en IS NULL', [idUsuario]);
  return r.rows[0].n;
}

function escribir(res, evento, datos) {
  try { res.write(`event: ${evento}\ndata: ${JSON.stringify(datos)}\n\n`); } catch { /* conexión cerrada */ }
}

/** GET /api/notificaciones/flujo — mantiene la conexión abierta y envía "cambio" con el número de no leídas. */
export async function suscribir(req, res) {
  const id = Number(req.userId);
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform', // no-transform: que compression no lo retenga
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 10000\n\n');
  if (!suscriptores.has(id)) suscriptores.set(id, new Set());
  const grupo = suscriptores.get(id);
  grupo.add(res);
  capituloDe.set(res, req.userCapituloId ?? null);

  const latido = setInterval(() => { try { res.write(': latido\n\n'); } catch { /* cerrada */ } }, LATIDO_MS);
  const fin = setTimeout(() => res.end(), DURACION_MAX_MS);
  req.on('close', () => {
    clearInterval(latido);
    clearTimeout(fin);
    grupo.delete(res);
    if (!grupo.size) suscriptores.delete(id);
  });
  escribir(res, 'cambio', { noLeidas: await contarNoLeidas(id).catch(() => 0) });
}

/**
 * Avisa a las pestañas abiertas del usuario (y, si se pide, a sus teléfonos con un push silencioso).
 * telefonos: true cuando el cambio NO trae ya su propio push visible (p. ej. marcar como leído).
 */
export async function avisarCambio(idUsuario, { telefonos = false } = {}) {
  try {
    const id = Number(idUsuario);
    const grupo = suscriptores.get(id);
    if (!grupo?.size && !telefonos) return;
    const noLeidas = await contarNoLeidas(id);
    if (grupo?.size) for (const res of grupo) escribir(res, 'cambio', { noLeidas });
    if (telefonos) enviarSincronizacion(id, noLeidas);
  } catch (e) {
    console.error('[Tiempo real]', e.message);
  }
}

/** Evento a todas las pestañas abiertas con sesión en ese capítulo (p. ej. "anuncios": recargar la cinta). */
export function emitirCapitulo(idCapitulo, evento, datos = {}) {
  const cap = idCapitulo == null ? null : Number(idCapitulo);
  for (const grupo of suscriptores.values()) {
    for (const res of grupo) {
      const c = capituloDe.get(res);
      if ((c == null ? null : Number(c)) === cap) escribir(res, evento, datos);
    }
  }
}
