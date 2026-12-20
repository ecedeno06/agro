import { query } from '../db.js';
import { crearNotificaciones } from './notificaciones.service.js';
import { planSanitario, calendarioLote } from '../helpers/cerdos-sanidad.js';

/**
 * Recordatorio del plan sanitario de cerdos, una vez al día entre las 8:00 y las 18:59 de Panamá:
 *  - el día que toca una aplicación del calendario y no está anotada;
 *  - otra vez a los 3 días si sigue sin anotarse.
 * Solo lotes activos con cerdos en pie. La tabla avisos_cerdos evita repetir el mismo aviso.
 */
const DIAS_ATRASO = 3;
let ultimoDia = null;
let tarea = null;

const hoyPanama = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Panama' }).format(new Date());
const horaPanama = () => Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Panama', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
const restarDias = (iso, n) => new Date(Date.parse(iso) - n * 86400000).toISOString().slice(0, 10);

async function reservar(idLote, idPlan, tipo) {
  const r = await query(
    'INSERT INTO public.avisos_cerdos (id_lote, id_plan, tipo) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING id_lote', [idLote, idPlan, tipo]);
  return r.rowCount > 0;
}

export async function revisarSanidadCerdos() {
  const hoy = hoyPanama();
  const atraso = restarDias(hoy, DIAS_ATRASO);
  const plan = (await planSanitario()).filter(p => p.activo);
  if (!plan.length) return 0;
  const lotes = await query(`
    SELECT l.id_lote, l.id_propietario, l.nombre, l.origen, l.estado, l.fecha_compra::text AS fecha_compra,
           COALESCE((SELECT array_agg(DISTINCT id_plan) FROM public.cerdos_aplicaciones a WHERE a.id_lote = l.id_lote AND a.id_plan IS NOT NULL), '{}') AS hechas
    FROM public.cerdos_lotes l
    WHERE l.estado = 'activo'
      AND l.cabezas > COALESCE((SELECT SUM(cabezas) FROM public.cerdos_ventas WHERE id_lote = l.id_lote), 0)
                    + COALESCE((SELECT SUM(cabezas) FROM public.cerdos_bajas WHERE id_lote = l.id_lote), 0)`);
  const filas = [];
  for (const l of lotes.rows) {
    const cal = calendarioLote(l, plan, l.hechas.map(Number), hoy);
    for (const c of cal) {
      if (c.estado === 'hecha') continue;
      const enlace = `/dashboard/mis-cerdos?lote=${l.id_lote}`;
      if (c.fecha === hoy && await reservar(l.id_lote, c.id_plan, 'hoy')) {
        filas.push({ idUsuario: l.id_propietario, tipo: 'ganado', titulo: `💉 ${l.nombre}: hoy toca ${c.nombre}`,
          mensaje: `Según el calendario sanitario (día ${c.dia} del lote). Anótela en Mis Cerdos cuando la aplique.`, enlace });
      } else if (c.fecha === atraso && await reservar(l.id_lote, c.id_plan, 'atraso')) {
        filas.push({ idUsuario: l.id_propietario, tipo: 'ganado', titulo: `⚠️ ${l.nombre}: ${c.nombre} está atrasada`,
          mensaje: `Tocaba hace ${DIAS_ATRASO} días y no está anotada. Si ya la aplicó, anótela en Mis Cerdos.`, enlace });
      }
    }
  }
  return crearNotificaciones(filas);
}

export async function ensureAvisosCerdos() {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS public.avisos_cerdos (
        id_lote bigint NOT NULL,
        id_plan integer NOT NULL,
        tipo varchar(10) NOT NULL,
        creado_en timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (id_lote, id_plan, tipo)
      )`);
    if (tarea) return;
    const revisar = async () => {
      const hoy = hoyPanama();
      const h = horaPanama();
      if (ultimoDia === hoy || h < 8 || h > 18) return;
      ultimoDia = hoy;
      try {
        const n = await revisarSanidadCerdos();
        if (n) console.log(`[Avisos de cerdos] ${n} aviso(s) enviados.`);
      } catch (e) {
        ultimoDia = null;
        console.error('[Avisos de cerdos]', e.message);
      }
    };
    tarea = setInterval(revisar, 10 * 60 * 1000);
    tarea.unref();
    setTimeout(revisar, 90 * 1000).unref();
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar los avisos de cerdos:', error.message);
  }
}
