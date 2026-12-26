import { query, withTransaction } from '../db.js';
import { registrarAuditoria } from '../security/auditoria.service.js';
import { ensureRetiroLeche, retirosEn } from '../helpers/leche-retiro.js';
import { referenciasRepro } from '../helpers/repro-referencias.js';
import { analizar } from './reproduccion.controller.js';
import { entero, esLeche, fallo, fechaValida, hoyISO, productoPropio } from './productos-venta.controller.js';

/**
 * Producción por vaca (lechería L8), dentro de «🥛 Mi Lechería»:
 *  - Control lechero mensual: un día al mes se anotan los litros de cada vaca (mañana y tarde).
 *  - Días en leche desde el último parto anotado en «🐄 Reproducción»; la vaca seca no cuenta.
 *  - Curva de la lactancia con los controles desde el parto, pico, promedio y la vaca que rinde poco.
 *  - Retiro por medicamento (días de retiro del gasto de salud): su leche no se vende y se propone como pérdida.
 * Solo el dueño de la finca y solo sus propias vacas («Mis …» = solo datos propios).
 */

export const TURNO_MAX = 60;           // litros por vaca y por ordeño
export const CONTROL_CADA_DIAS = 30;   // control lechero mensual
const RINDE_POCO = 0.7;                // menos del 70 % del promedio de sus vacas
const CONTROL_RECIENTE_DIAS = 45;      // un control más viejo no entra en el promedio del hato

const auditar = (req, evento, descripcion) =>
  registrarAuditoria({ idUsuario: req.userId, evento, descripcion, ip: req.ip, userAgent: req.headers?.['user-agent'] }).catch(() => {});
const responder = (error, res, next) => (error?.status ? res.status(error.status).json({ message: error.message }) : next(error));
const dias = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400000);
const sumarDias = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const r1 = (n) => (n == null ? null : Math.round(n * 10) / 10);
const r2 = (n) => Math.round(Number(n) * 100) / 100;
const numero = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });

export async function ensureLecheVacas() {
  await ensureRetiroLeche();
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS public.res_pesajes_leche (
        id serial PRIMARY KEY,
        id_res bigint NOT NULL REFERENCES public.reses(id_res) ON DELETE CASCADE,
        id_finca_producto bigint NOT NULL REFERENCES public.finca_productos(id) ON DELETE CASCADE,
        fecha date NOT NULL,
        manana numeric(6,2) CHECK (manana >= 0 AND manana <= ${TURNO_MAX}),
        tarde numeric(6,2) CHECK (tarde >= 0 AND tarde <= ${TURNO_MAX}),
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now(),
        UNIQUE (id_res, fecha)
      )`);
    await query('CREATE INDEX IF NOT EXISTS res_pesajes_leche_fp_idx ON public.res_pesajes_leche (id_finca_producto, fecha)');
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar el control lechero por vaca:', error.message);
  }
}

/** Leche de una finca propia, o error 404. */
async function lecheDe(req, idFP) {
  const p = await productoPropio(req, entero(idFP));
  if (!p || !esLeche(p.producto)) throw fallo(404, 'Leche no encontrada en sus fincas.');
  return p;
}

/**
 * Vacas propias de la finca de esa leche: hembras activas que son vaca, ya parieron o tienen un control anotado.
 * Con su estado (reproducción), días en leche, controles de la lactancia y retiro vigente en la fecha.
 */
export async function vacasDeLeche(p, idUsuario, fecha = hoyISO()) {
  const vacas = (await query(
    `SELECT r.id_res, r.arete, r.nombre, r.categoria
     FROM public.reses r
     WHERE r.id_finca = $1 AND r.id_propietario = $2 AND r.sexo = 'H' AND r.estado = 'activa'
       AND (r.categoria = 'vaca'
            OR EXISTS (SELECT 1 FROM public.res_reproduccion e WHERE e.id_res = r.id_res AND e.tipo = 'parto')
            OR EXISTS (SELECT 1 FROM public.res_pesajes_leche w WHERE w.id_res = r.id_res))
     ORDER BY r.arete NULLS LAST, r.nombre NULLS LAST, r.id_res LIMIT 1500`, [p.finca_id, idUsuario])).rows;
  if (!vacas.length) return [];
  const ids = vacas.map(v => Number(v.id_res));
  const [ev, pes, retiros, refs] = await Promise.all([
    query(`SELECT id, id_res, tipo, to_char(fecha, 'YYYY-MM-DD') AS fecha, resultado, id_toro, toro_texto
           FROM public.res_reproduccion WHERE id_res = ANY($1::int[]) AND fecha <= $2::date`, [ids, fecha]),
    query(`SELECT id_res, to_char(fecha, 'YYYY-MM-DD') AS fecha, manana::float AS manana, tarde::float AS tarde
           FROM public.res_pesajes_leche WHERE id_res = ANY($1::bigint[]) AND fecha <= $2::date AND fecha > $2::date - 730
           ORDER BY fecha`, [ids, fecha]),
    retirosEn(ids, fecha),
    referenciasRepro()
  ]);
  const evDe = new Map(), pesDe = new Map();
  for (const e of ev.rows) { const k = Number(e.id_res); evDe.set(k, [...(evDe.get(k) || []), e]); }
  for (const w of pes.rows) { const k = Number(w.id_res); pesDe.set(k, [...(pesDe.get(k) || []), { ...w, total: r2((w.manana || 0) + (w.tarde || 0)) }]); }

  return vacas.map(v => {
    const id = Number(v.id_res);
    const a = analizar(evDe.get(id) || [], fecha, refs);
    const seca = a.estado === 'seca';
    const parto = a.ultimo_parto;
    const todos = pesDe.get(id) || [];
    // Controles de la lactancia actual (desde el último parto); sin parto anotado, los del último año
    const desde = parto || sumarDias(fecha, -365);
    const controles = todos.filter(w => w.fecha >= desde).map(w => ({ fecha: w.fecha, total: w.total, del: parto ? dias(parto, w.fecha) : null }));
    const ultimo = controles.at(-1) || null;
    const anterior = controles.at(-2) || null;
    const pico = controles.reduce((m, c) => (!m || c.total > m.total ? c : m), null);
    const delHoy = parto && !seca ? dias(parto, fecha) : null;
    const reciente = todos.some(w => dias(w.fecha, fecha) <= 60);
    const delDia = todos.find(w => w.fecha === fecha) || null;
    return {
      id_res: id, arete: v.arete, nombre: v.nombre, categoria: v.categoria,
      estado: a.estado, ultimo_parto: parto, lactancia: a.partos, parto_probable: a.parto_probable, secar_el: a.secar_el,
      seca, en_ordeno: !seca && (!!parto || reciente),
      del: delHoy,
      retiro: retiros.get(id) || null,
      control_dia: delDia ? { manana: delDia.manana, tarde: delDia.tarde } : null,
      controles,
      ultimo, cambio: ultimo && anterior ? r2(ultimo.total - anterior.total) : null,
      promedio: controles.length ? r1(controles.reduce((s, c) => s + c.total, 0) / controles.length) : null,
      pico
    };
  });
}

/** Promedio del hato en el último control (solo controles recientes de vacas en ordeño) y quién rinde poco. */
function resumir(vacas, fecha) {
  const ordeno = vacas.filter(v => v.en_ordeno);
  const recientes = ordeno.filter(v => v.ultimo && dias(v.ultimo.fecha, fecha) <= CONTROL_RECIENTE_DIAS);
  const promedio = recientes.length ? r1(recientes.reduce((s, v) => s + v.ultimo.total, 0) / recientes.length) : null;
  for (const v of vacas) {
    v.rinde_poco = !!(promedio && recientes.length >= 3 && recientes.includes(v) && v.ultimo.total < promedio * RINDE_POCO);
  }
  const ultimoControl = vacas.reduce((m, v) => (v.ultimo && (!m || v.ultimo.fecha > m) ? v.ultimo.fecha : m), null);
  return {
    en_ordeno: ordeno.length, secas: vacas.filter(v => v.seca).length, en_retiro: vacas.filter(v => v.retiro).length,
    promedio_control: promedio, vacas_control: recientes.length, rinde_poco_bajo: promedio ? r1(promedio * RINDE_POCO) : null,
    ultimo_control: ultimoControl, proximo_control: ultimoControl ? sumarDias(ultimoControl, CONTROL_CADA_DIAS) : null,
    del_promedio: ordeno.filter(v => v.del != null).length
      ? Math.round(ordeno.filter(v => v.del != null).reduce((s, v) => s + v.del, 0) / ordeno.filter(v => v.del != null).length) : null
  };
}

/** Vacas en retiro en una fecha, con los litros que se estiman de su último control (para el día del ordeño). */
export async function retirosDelDia(p, idUsuario, fecha) {
  const vacas = await vacasDeLeche(p, idUsuario, fecha);
  return vacas.filter(v => v.retiro && !v.seca).map(v => ({
    id_res: v.id_res, arete: v.arete, nombre: v.nombre, hasta: v.retiro.hasta, producto: v.retiro.producto,
    litros: v.ultimo ? v.ultimo.total : null
  }));
}

/** GET /api/lecheria/:id/vacas?fecha= — vacas de la finca con sus controles y el resumen del hato. */
export const getVacasLeche = async (req, res, next) => {
  try {
    const p = await lecheDe(req, req.params.id);
    const fecha = fechaValida(String(req.query.fecha || '')) && String(req.query.fecha) <= hoyISO() ? String(req.query.fecha) : hoyISO();
    const vacas = await vacasDeLeche(p, req.userId, fecha);
    // Litros por vaca en ordeño, con el ordeño de los últimos 7 días anotados
    const o = (await query(
      `SELECT SUM(cantidad)::float AS litros, COUNT(DISTINCT fecha)::int AS dias FROM public.produccion_registros
       WHERE id_finca_producto = $1 AND NOT demo AND fecha BETWEEN $2::date - 6 AND $2::date`, [p.id_finca_producto, fecha])).rows[0];
    const resumen = resumir(vacas, fecha);
    resumen.ordeno_dia = o.dias ? r1(o.litros / o.dias) : null;
    resumen.litros_vaca_dia = o.dias && resumen.en_ordeno ? r1(o.litros / o.dias / resumen.en_ordeno) : null;
    // «📋 Controles anotados»: un renglón por fecha (solo vacas propias de esta leche)
    const controles = (await query(
      `SELECT to_char(w.fecha, 'YYYY-MM-DD') AS fecha, COUNT(*)::int AS vacas,
              SUM(COALESCE(w.manana, 0) + COALESCE(w.tarde, 0))::float AS litros
       FROM public.res_pesajes_leche w JOIN public.reses r ON r.id_res = w.id_res
       WHERE w.id_finca_producto = $1 AND r.id_propietario = $2
       GROUP BY w.fecha ORDER BY w.fecha DESC LIMIT 36`, [p.id_finca_producto, req.userId])).rows
      .map(c => ({ ...c, litros: r1(c.litros), promedio: c.vacas ? r1(c.litros / c.vacas) : null }));
    res.json({ fecha, turno_max: TURNO_MAX, resumen, vacas, controles });
  } catch (e) { responder(e, res, next); }
};

/**
 * POST /api/lecheria/:id/vacas/control { fecha, vacas: [{ id_res, manana, tarde }] }
 * Anota (o corrige) el control lechero de ese día. Una vaca con mañana y tarde vacías se quita del control.
 */
export const guardarControl = async (req, res, next) => {
  try {
    const p = await lecheDe(req, req.params.id);
    const b = req.body || {};
    const fecha = String(b.fecha || '').slice(0, 10);
    if (!fechaValida(fecha) || fecha > hoyISO()) return res.status(400).json({ message: 'La fecha no es válida o es futura.' });
    const lista = Array.isArray(b.vacas) ? b.vacas.slice(0, 1500) : [];
    if (!lista.length) return res.status(400).json({ message: 'Anote los litros de al menos una vaca.' });
    const litros = (v) => {
      if (v === undefined || v === null || v === '') return null;
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 && n <= TURNO_MAX ? r2(n) : NaN;
    };
    const filas = lista.map(x => ({ id: entero(x?.id_res), manana: litros(x?.manana), tarde: litros(x?.tarde) }));
    if (filas.some(f => !f.id)) return res.status(400).json({ message: 'Alguna vaca no es válida.' });
    if (filas.some(f => Number.isNaN(f.manana) || Number.isNaN(f.tarde))) {
      return res.status(400).json({ message: `Los litros de cada ordeño deben estar entre 0 y ${TURNO_MAX}.` });
    }
    const propias = new Set((await vacasDeLeche(p, req.userId, hoyISO())).map(v => v.id_res));
    const ajena = filas.find(f => !propias.has(f.id));
    if (ajena) return res.status(400).json({ message: 'Una de las vacas no es suya o no está en esta finca.' });

    let anotadas = 0, quitadas = 0, total = 0;
    await withTransaction(async (tx) => {
      for (const f of filas) {
        if (!f.manana && !f.tarde) {
          const d = await tx('DELETE FROM public.res_pesajes_leche WHERE id_res = $1 AND fecha = $2', [f.id, fecha]);
          quitadas += d.rowCount;
          continue;
        }
        await tx(
          `INSERT INTO public.res_pesajes_leche (id_res, id_finca_producto, fecha, manana, tarde, creado_por) VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (id_res, fecha) DO UPDATE SET id_finca_producto = EXCLUDED.id_finca_producto, manana = EXCLUDED.manana, tarde = EXCLUDED.tarde`,
          [f.id, p.id_finca_producto, fecha, f.manana, f.tarde, req.userId]);
        anotadas++;
        total += (f.manana || 0) + (f.tarde || 0);
      }
    });
    auditar(req, 'LECHE_CONTROL', `${p.producto} ${fecha}: control de ${anotadas} vaca(s), ${r2(total)} l${quitadas ? `; ${quitadas} quitada(s)` : ''}`);
    const partes = [];
    if (anotadas) partes.push(`Control anotado: ${anotadas} vaca${anotadas === 1 ? '' : 's'}, ${numero(total)} litros en total.`);
    if (quitadas) partes.push(`${quitadas === 1 ? 'Se quitó una vaca' : `Se quitaron ${quitadas} vacas`} del control.`);
    res.status(201).json({ message: partes.join(' ') || 'No había nada que cambiar.' });
  } catch (e) { responder(e, res, next); }
};
