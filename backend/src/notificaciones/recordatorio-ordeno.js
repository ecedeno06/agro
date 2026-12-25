import { query } from '../db.js';
import { crearNotificaciones } from './notificaciones.service.js';
import { esLeche } from '../controllers/productos-venta.controller.js';

/**
 * Recordatorio del ordeño (lechería L3): un aviso al día, a la hora que elija el
 * asociado (6:00 p. m. por omisión), si ese día no anotó el ordeño en una leche
 * activa de sus fincas. Solo a quien anotó ordeño en los últimos 14 días (lleva la
 * lechería en la app). El ajuste vive en leche_recordatorio (sin fila = encendido
 * a las 18:00); recordatorio_ordeno_enviado evita repetirlo el mismo día.
 */
export const HORA_POR_OMISION = '18:00';
const HORA_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
/** Horas que se pueden elegir: de 10:00 a. m. a 10:00 p. m. */
export const horaValida = (h) => HORA_RE.test(h) && h >= '10:00' && h <= '22:00';

/** Fecha y hora de Panamá (UTC−5 todo el año), sin depender del reloj del servidor. */
function ahoraPanama() {
  const iso = new Date(Date.now() - 5 * 3600000).toISOString();
  return { fecha: iso.slice(0, 10), hora: iso.slice(11, 16) };
}
const restarDias = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };

export async function ensureRecordatorioOrdeno() {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS public.leche_recordatorio (
        id_usuario bigint PRIMARY KEY,
        activo boolean NOT NULL DEFAULT true,
        hora varchar(5) NOT NULL DEFAULT '18:00',
        actualizado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query(`
      CREATE TABLE IF NOT EXISTS public.recordatorio_ordeno_enviado (
        id_usuario bigint NOT NULL,
        fecha date NOT NULL,
        creado_en timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (id_usuario, fecha)
      )`);
    if (tarea) return;
    tarea = setInterval(() => { void revisar(); }, 10 * 60 * 1000);
    tarea.unref();
    setTimeout(() => { void revisar(); }, 90 * 1000).unref();
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar el recordatorio del ordeño:', error.message);
  }
}

let tarea = null;
let ocupado = false;

async function revisar() {
  if (ocupado) return;
  ocupado = true;
  try {
    const n = await revisarOrdenos();
    if (n) console.log(`[Recordatorio del ordeño] ${n} aviso(s) enviados.`);
  } catch (e) {
    console.error('[Recordatorio del ordeño]', e.message);
  } finally {
    ocupado = false;
  }
}

/**
 * Busca las leches activas sin ordeño hoy cuyo dueño ya pasó su hora y aún no
 * recibió el aviso de hoy. Devuelve cuántos avisos se crearon.
 * @param {{ fecha?: string, hora?: string }} [ahora] — para pruebas
 */
export async function revisarOrdenos(ahora = ahoraPanama()) {
  const { fecha, hora } = ahora;
  if (hora < '10:00') return 0;
  const r = await query(
    `SELECT fp.id AS id_finca_producto, f.nombre_finca, f.id_propietario AS id_usuario,
            COALESCE(cp.nombre, c.nombre, 'Producto') AS producto
     FROM public.finca_productos fp
     JOIN public.fincas f ON f.id_finca = fp.finca_id
     LEFT JOIN public.categorias c ON c.id = fp.categoria_producto
     LEFT JOIN public.catalogo_productos cp ON cp.id = COALESCE(fp.subproducto_id, fp.producto_id)
     LEFT JOIN public.leche_recordatorio lr ON lr.id_usuario = f.id_propietario
     WHERE fp.activo AND f.id_propietario IS NOT NULL
       AND COALESCE(lr.activo, true) AND COALESCE(lr.hora, $3) <= $2
       AND NOT EXISTS (SELECT 1 FROM public.recordatorio_ordeno_enviado e WHERE e.id_usuario = f.id_propietario AND e.fecha = $1::date)
       AND NOT EXISTS (SELECT 1 FROM public.produccion_registros pr WHERE pr.id_finca_producto = fp.id AND pr.fecha = $1::date AND NOT pr.demo)
       AND EXISTS (SELECT 1 FROM public.produccion_registros pr WHERE pr.id_finca_producto = fp.id AND NOT pr.demo
                   AND pr.fecha BETWEEN $4::date AND $1::date - 1)
     ORDER BY f.nombre_finca`,
    [fecha, hora, HORA_POR_OMISION, restarDias(fecha, 14)]);
  const porUsuario = new Map();
  for (const x of r.rows.filter(x => esLeche(x.producto))) {
    const l = porUsuario.get(String(x.id_usuario)) || [];
    l.push(x);
    porUsuario.set(String(x.id_usuario), l);
  }
  const filas = [];
  for (const [idUsuario, leches] of porUsuario) {
    const ok = await query(
      'INSERT INTO public.recordatorio_ordeno_enviado (id_usuario, fecha) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING id_usuario', [idUsuario, fecha]);
    if (!ok.rowCount) continue;
    const nombres = [...new Set(leches.map(l => l.nombre_finca))];
    const donde = nombres.length === 1 ? `en ${nombres[0]}` : `en ${nombres.slice(0, -1).join(', ')} y ${nombres[nombres.length - 1]}`;
    filas.push({
      idUsuario: Number(idUsuario), tipo: 'lecheria', titulo: '🥛 Falta anotar el ordeño de hoy',
      mensaje: `Hoy no ha anotado el ordeño ${donde}. Anótelo en la pestaña «Leche» de la app o en Mi Lechería.`,
      enlace: `/dashboard/mi-lecheria?producto=${leches[0].id_finca_producto}`,
    });
  }
  return filas.length ? crearNotificaciones(filas) : 0;
}

/** GET /api/lecheria/recordatorio — el ajuste del asociado de la sesión. */
export const getRecordatorio = async (req, res, next) => {
  try {
    const r = await query('SELECT activo, hora FROM public.leche_recordatorio WHERE id_usuario = $1', [req.userId]);
    res.json(r.rows[0] || { activo: true, hora: HORA_POR_OMISION });
  } catch (e) { next(e); }
};

/** PUT /api/lecheria/recordatorio { activo, hora: 'HH:MM' } */
export const guardarRecordatorio = async (req, res, next) => {
  try {
    const activo = req.body?.activo !== false;
    const hora = String(req.body?.hora || HORA_POR_OMISION).slice(0, 5);
    if (!horaValida(hora)) return res.status(400).json({ message: 'Elija una hora entre las 10:00 a. m. y las 10:00 p. m.' });
    await query(
      `INSERT INTO public.leche_recordatorio (id_usuario, activo, hora) VALUES ($1, $2, $3)
       ON CONFLICT (id_usuario) DO UPDATE SET activo = EXCLUDED.activo, hora = EXCLUDED.hora, actualizado_en = now()`,
      [req.userId, activo, hora]);
    res.json({ activo, hora, message: activo ? `Recordatorio del ordeño a las ${hora12(hora)}` : 'Recordatorio del ordeño apagado.' });
  } catch (e) { next(e); }
};

export function hora12(h) {
  const [hh, mm] = h.split(':').map(Number);
  return `${((hh + 11) % 12) + 1}:${String(mm).padStart(2, '0')} ${hh < 12 ? 'a. m.' : 'p. m.'}`;
}
