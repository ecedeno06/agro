import { query } from '../db.js';
import { crearNotificaciones } from './notificaciones.service.js';
import { NOMBRES_TOCA, tocaDeTodos } from '../controllers/reproduccion.controller.js';
import { ensureReproReferencias } from '../helpers/repro-referencias.js';

/**
 * Aviso reproductivo del día (lechería L7): un solo resumen por usuario a partir de las 6:00 a. m. de Panamá
 * (hasta las 11:59, por si el servidor estaba dormido), con lo que le toca hoy a sus vacas: vigilar celo,
 * confirmar preñez, secar, parto, vacía después del parto, novilla para servir.
 * Solo los pendientes que empiezan o vencen hoy (los demás siguen en «📌 Qué le toca» sin repetir el aviso).
 * La tabla avisos_reproduccion evita mandarlo dos veces el mismo día.
 */
const HORA_DESDE = 6;
const HORA_HASTA = 11;
let ultimoDia = null;
let tarea = null;

const hoyPanama = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Panama' }).format(new Date());
const horaPanama = () => Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Panama', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));

/** Texto del resumen: «Secar: 1 · Confirmar preñez: 2». */
export function resumenToca(items) {
  const n = {};
  for (const i of items) n[i.tipo] = (n[i.tipo] || 0) + 1;
  return Object.keys(NOMBRES_TOCA).filter(k => n[k]).map(k => `${NOMBRES_TOCA[k]}: ${n[k]}`).join(' · ');
}

export async function revisarReproduccion({ fecha = hoyPanama(), hora = horaPanama() } = {}) {
  if (hora < HORA_DESDE || hora > HORA_HASTA) return 0;
  const porDueno = await tocaDeTodos(fecha);
  const filas = [];
  for (const [idUsuario, items] of porDueno) {
    const hoy = items.filter(i => i.avisar);
    if (!hoy.length) continue;
    const r = await query(
      'INSERT INTO public.avisos_reproduccion (id_usuario, fecha) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING id_usuario', [idUsuario, fecha]);
    if (!r.rowCount) continue;
    const vacas = new Set(hoy.map(i => i.id_res)).size;
    filas.push({
      idUsuario, tipo: 'ganado',
      titulo: `📌 Sus vacas: ${vacas === 1 ? 'una le toca' : vacas + ' le tocan'} hoy`,
      mensaje: `${resumenToca(hoy)}. Toque para ver la lista.`,
      enlace: '/dashboard/mis-reses?repro=1'
    });
  }
  return filas.length ? crearNotificaciones(filas) : 0;
}

export async function ensureAvisosReproduccion() {
  try {
    await ensureReproReferencias();
    await query(`
      CREATE TABLE IF NOT EXISTS public.avisos_reproduccion (
        id_usuario bigint NOT NULL,
        fecha date NOT NULL,
        creado_en timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (id_usuario, fecha)
      )`);
    if (tarea) return;
    const revisar = async () => {
      const hoy = hoyPanama();
      const h = horaPanama();
      if (ultimoDia === hoy || h < HORA_DESDE || h > HORA_HASTA) return;
      ultimoDia = hoy;
      try {
        const n = await revisarReproduccion({ fecha: hoy, hora: h });
        if (n) console.log(`[Avisos de reproducción] ${n} aviso(s) enviados.`);
      } catch (e) {
        ultimoDia = null;
        console.error('[Avisos de reproducción]', e.message);
      }
    };
    tarea = setInterval(revisar, 10 * 60 * 1000);
    tarea.unref();
    setTimeout(revisar, 100 * 1000).unref();
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar los avisos de reproducción:', error.message);
  }
}
