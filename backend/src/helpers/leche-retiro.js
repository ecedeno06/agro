import { query } from '../db.js';
import { tiposGasto } from './tipos-gasto.js';

/**
 * Retiro de la leche por medicamento (lechería L8).
 * Se anota en el gasto de salud de la res (o en el gasto compartido): «Días de retiro de la leche».
 * La leche no se vende desde la fecha del gasto hasta el día anterior a `hasta` (fecha + días).
 */
export const MAX_DIAS_RETIRO = 90;

export async function ensureRetiroLeche() {
  try {
    for (const t of ['res_gastos', 'gastos_compartidos']) {
      await query(`ALTER TABLE public.${t} ADD COLUMN IF NOT EXISTS dias_retiro_leche smallint CHECK (dias_retiro_leche BETWEEN 0 AND ${MAX_DIAS_RETIRO})`);
    }
    await query('CREATE INDEX IF NOT EXISTS res_gastos_retiro_idx ON public.res_gastos (id_res, fecha) WHERE dias_retiro_leche > 0');
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar el retiro de la leche:', error.message);
  }
}

/** Días de retiro del cuerpo: null si no viene; NaN si no es válido. */
export function leerDiasRetiro(v) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= MAX_DIAS_RETIRO ? n : NaN;
}

export const MSG_RETIRO = `Los días de retiro de la leche deben ser un número entero entre 0 y ${MAX_DIAS_RETIRO}.`;

/** ¿El tipo de gasto de reses es de salud? (solo esos llevan retiro). */
export async function esTipoSalud(codigo) {
  return (await tiposGasto()).some(t => t.ambito === 'res' && t.codigo === codigo && t.grupo === 'salud');
}

/**
 * Retiro vigente de cada res en una fecha: Map id_res → { hasta, producto, desde }.
 * `hasta` es el primer día en que la leche se puede vender otra vez.
 */
export async function retirosEn(ids, fecha) {
  const m = new Map();
  if (!ids.length) return m;
  const r = await query(
    `SELECT DISTINCT ON (g.id_res) g.id_res, to_char(g.fecha, 'YYYY-MM-DD') AS desde,
            to_char(g.fecha + g.dias_retiro_leche, 'YYYY-MM-DD') AS hasta,
            COALESCE(NULLIF(TRIM(g.descripcion), ''), t.nombre, g.tipo) AS producto
     FROM public.res_gastos g
     LEFT JOIN public.tipos_gasto t ON t.ambito = 'res' AND t.codigo = g.tipo
     WHERE g.id_res = ANY($1::bigint[]) AND g.dias_retiro_leche > 0
       AND g.fecha <= $2::date AND g.fecha + g.dias_retiro_leche > $2::date
     ORDER BY g.id_res, g.fecha + g.dias_retiro_leche DESC`,
    [ids.map(Number), fecha]);
  for (const x of r.rows) m.set(Number(x.id_res), { desde: x.desde, hasta: x.hasta, producto: x.producto });
  return m;
}

/** Retiros que terminan en una fecha (para avisar que ya se puede vender): Map id_res → { hasta, producto }. */
export async function retirosQueTerminan(ids, fecha) {
  const m = new Map();
  if (!ids.length) return m;
  const r = await query(
    `SELECT DISTINCT ON (g.id_res) g.id_res, COALESCE(NULLIF(TRIM(g.descripcion), ''), t.nombre, g.tipo) AS producto
     FROM public.res_gastos g
     LEFT JOIN public.tipos_gasto t ON t.ambito = 'res' AND t.codigo = g.tipo
     WHERE g.id_res = ANY($1::bigint[]) AND g.dias_retiro_leche > 0 AND g.fecha + g.dias_retiro_leche = $2::date
       AND NOT EXISTS (SELECT 1 FROM public.res_gastos o WHERE o.id_res = g.id_res AND o.dias_retiro_leche > 0
                       AND o.fecha <= $2::date AND o.fecha + o.dias_retiro_leche > $2::date)
     ORDER BY g.id_res, g.fecha DESC`,
    [ids.map(Number), fecha]);
  for (const x of r.rows) m.set(Number(x.id_res), { hasta: fecha, producto: x.producto });
  return m;
}
