import { query } from '../db.js';

/**
 * Referencias de la reproducción de la vaca (lechería L7): días de celo, gestación, secado,
 * diagnóstico, aviso de parto, vaca vacía y edad de la novilla para servirla.
 * Globales: solo el superadmin las cambia (tabla repro_referencias). Caché de 5 minutos.
 */
export const REFERENCIAS_REPRO = [
  { clave: 'celo_dias', nombre: 'Ciclo de celo', unidad: 'días', valor: 21, min: 17, max: 25,
    ayuda: 'Días entre un celo y el siguiente. Se vigila si la vaca servida repite celo.' },
  { clave: 'gestacion_dias', nombre: 'Gestación', unidad: 'días', valor: 283, min: 270, max: 300,
    ayuda: 'Días del servicio al parto. Da la fecha del parto probable.' },
  { clave: 'secado_antes_dias', nombre: 'Secar antes del parto', unidad: 'días', valor: 60, min: 30, max: 90,
    ayuda: 'Días antes del parto para dejar de ordeñarla.' },
  { clave: 'diagnostico_desde', nombre: 'Diagnóstico desde', unidad: 'días', valor: 35, min: 25, max: 60,
    ayuda: 'Días después del servicio para confirmar la preñez.' },
  { clave: 'diagnostico_hasta', nombre: 'Diagnóstico hasta', unidad: 'días', valor: 45, min: 30, max: 90,
    ayuda: 'Después de estos días sin diagnóstico, se marca como atrasado.' },
  { clave: 'parto_aviso_dias', nombre: 'Avisar el parto', unidad: 'días antes', valor: 7, min: 1, max: 30,
    ayuda: 'Cuántos días antes del parto probable se avisa.' },
  { clave: 'vacia_dias', nombre: 'Vacía después del parto', unidad: 'días', valor: 90, min: 45, max: 200,
    ayuda: 'Si sigue vacía estos días después del parto, se avisa para revisarla o servirla.' },
  { clave: 'novilla_meses', nombre: 'Novilla para servir', unidad: 'meses', valor: 15, min: 10, max: 30,
    ayuda: 'Edad a la que la novilla sin partos entra en edad de servicio.' }
];

export const REFS_INICIALES = Object.fromEntries(REFERENCIAS_REPRO.map(r => [r.clave, r.valor]));

let cache = null;
let cacheEn = 0;

export async function ensureReproReferencias() {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS public.repro_referencias (
        clave varchar(40) PRIMARY KEY,
        valor numeric NOT NULL,
        actualizado_por bigint,
        actualizado_en timestamptz NOT NULL DEFAULT now()
      )`);
    for (const r of REFERENCIAS_REPRO) {
      await query('INSERT INTO public.repro_referencias (clave, valor) VALUES ($1, $2) ON CONFLICT (clave) DO NOTHING', [r.clave, r.valor]);
    }
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar las referencias de reproducción:', error.message);
  }
}

export async function referenciasRepro() {
  if (cache && Date.now() - cacheEn < 300000) return cache;
  const base = { ...REFS_INICIALES };
  try {
    const r = await query('SELECT clave, valor::float AS valor FROM public.repro_referencias');
    for (const f of r.rows) if (f.clave in base && Number.isFinite(f.valor)) base[f.clave] = f.valor;
  } catch { /* se usan las iniciales */ }
  cache = base;
  cacheEn = Date.now();
  return base;
}

export const olvidarReferenciasRepro = () => { cache = null; };

/** Valida un PUT { clave: valor }. Devuelve { nuevos } o { error }. */
export function leerReferenciasRepro(b, actuales) {
  const nuevos = {};
  for (const r of REFERENCIAS_REPRO) {
    const v = b?.[r.clave];
    if (v === undefined || v === null || v === '') continue;
    const n = Number(v);
    if (!Number.isInteger(n) || n < r.min || n > r.max) return { error: `${r.nombre}: escriba un número entero entre ${r.min} y ${r.max}.` };
    nuevos[r.clave] = n;
  }
  const desde = nuevos.diagnostico_desde ?? actuales.diagnostico_desde;
  const hasta = nuevos.diagnostico_hasta ?? actuales.diagnostico_hasta;
  if (hasta < desde) return { error: '«Diagnóstico hasta» no puede ser menor que «Diagnóstico desde».' };
  return { nuevos };
}
