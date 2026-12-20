import { query } from '../db.js';

/**
 * Plan sanitario de cerdos.
 *  - Calendario sugerido (global; lo edita el superadmin): cada aplicación tiene un día
 *    contado desde el inicio del lote (nacimiento en camadas, ingreso en compras) y a qué
 *    lotes aplica (camada, compra o ambos). Arranca con el del documento
 *    «Flujo de costo y venta de cerdo».
 *  - Aplicaciones del lote: tabla cerdos_aplicaciones (ver cerdos.controller.js).
 */
export const APLICA = ['camada', 'compra', 'ambos'];

const INICIAL = [
  { nombre: 'Hierro', dia: 2, aplica: 'camada', descripcion: 'Entre el día 1 y el 3 de nacidos.' },
  { nombre: 'Mycoplasma y Circovirus (PCV2), 1.ª dosis', dia: 7, aplica: 'camada', descripcion: '' },
  { nombre: 'Mycoplasma y Circovirus (PCV2), 2.ª dosis', dia: 21, aplica: 'camada', descripcion: '' },
  { nombre: 'Desparasitante y vitaminas al ingreso', dia: 0, aplica: 'compra', descripcion: 'El día que llegan a la finca.' },
  { nombre: 'Segunda desparasitación', dia: 90, aplica: 'ambos', descripcion: '' }
];

let cache = null;
let cacheEn = 0;

export const ensureCerdosSanidad = async () => {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS public.cerdos_sanidad_plan (
        id_plan serial PRIMARY KEY,
        nombre varchar(100) NOT NULL,
        dia integer NOT NULL CHECK (dia >= 0 AND dia <= 400),
        aplica varchar(8) NOT NULL DEFAULT 'ambos' CHECK (aplica IN ('camada', 'compra', 'ambos')),
        descripcion varchar(200),
        activo boolean NOT NULL DEFAULT true,
        actualizado_por bigint,
        actualizado_en timestamptz NOT NULL DEFAULT now()
      )`);
    const n = await query('SELECT COUNT(*)::int AS n FROM public.cerdos_sanidad_plan');
    if (n.rows[0].n === 0) {
      for (const p of INICIAL) {
        await query('INSERT INTO public.cerdos_sanidad_plan (nombre, dia, aplica, descripcion) VALUES ($1, $2, $3, $4)', [p.nombre, p.dia, p.aplica, p.descripcion || null]);
      }
    }
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar el plan sanitario de cerdos:', error.message);
  }
};

/** Calendario completo (activos e inactivos), ordenado por día. Caché de 5 minutos. */
export async function planSanitario() {
  if (cache && Date.now() - cacheEn < 300000) return cache;
  const r = await query('SELECT id_plan, nombre, dia, aplica, descripcion, activo FROM public.cerdos_sanidad_plan ORDER BY dia, id_plan');
  cache = r.rows;
  cacheEn = Date.now();
  return cache;
}
export const olvidarPlanSanitario = () => { cache = null; };

const sumarDias = (iso, n) => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);

/**
 * Calendario de un lote: cada aplicación del plan que le toca, con su fecha y su estado
 * (hecha, atrasada, hoy, próxima). `hechas`: ids del plan ya anotados en el lote.
 */
export function calendarioLote(lote, plan, hechas, hoy) {
  const origen = lote.origen || 'compra';
  const activo = lote.estado === 'activo';
  return plan
    .filter(p => p.activo && (p.aplica === 'ambos' || p.aplica === origen))
    .map(p => {
      const fecha = sumarDias(lote.fecha_compra, p.dia);
      const hecha = hechas.includes(p.id_plan);
      const estado = hecha ? 'hecha' : !activo ? 'no_aplicada' : fecha < hoy ? 'atrasada' : fecha === hoy ? 'hoy' : 'proxima';
      return { id_plan: p.id_plan, nombre: p.nombre, dia: p.dia, descripcion: p.descripcion, fecha, estado };
    });
}
