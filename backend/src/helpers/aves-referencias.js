import { query } from '../db.js';

/**
 * Referencias técnicas de aves (globales; las ajusta el superadmin).
 * Fase 1: galpones (densidad y vacío sanitario) y el ciclo de engorde. Fase 2: mortalidad.
 * Las fases siguientes agregan pesos por semana, conversión, mortalidad y presupuesto.
 */
export const REFERENCIAS_AVES = [
  { clave: 'aves_por_m2', nombre: 'Aves de engorde por m², hasta', valor: 10, grupo: 'galpones' },
  { clave: 'vacio_dias', nombre: 'Días de vacío sanitario de la galera', valor: 15, grupo: 'galpones' },
  { clave: 'dias_venta_min', nombre: 'Días a la venta, mínimo', valor: 42, grupo: 'engorde' },
  { clave: 'dias_venta_max', nombre: 'Días a la venta, máximo', valor: 49, grupo: 'engorde' },
  { clave: 'mortalidad_semana_pct', nombre: 'Mortalidad alta en una semana (%)', valor: 1, grupo: 'mortalidad' },
  { clave: 'mortalidad_lote_pct', nombre: 'Mortalidad aceptable del lote (%)', valor: 5, grupo: 'mortalidad' },
  { clave: 'peso_atraso_pct', nombre: 'Atraso de peso que avisa (%)', valor: 10, grupo: 'crecimiento' },
  { clave: 'dias_entre_pesajes', nombre: 'Días entre pesajes', valor: 7, grupo: 'crecimiento' }
];

let cache = null;
let cacheEn = 0;

export const ensureAvesReferencias = async () => {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS public.aves_referencias (
        clave varchar(40) PRIMARY KEY,
        valor numeric(10,2) NOT NULL,
        actualizado_por bigint,
        actualizado_en timestamptz NOT NULL DEFAULT now()
      )`);
    for (const r of REFERENCIAS_AVES) {
      await query('INSERT INTO public.aves_referencias (clave, valor) VALUES ($1, $2) ON CONFLICT (clave) DO NOTHING', [r.clave, r.valor]);
    }
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar las referencias de aves:', error.message);
  }
};

/** { clave: valor } con los valores guardados (o los iniciales). Caché de 5 minutos. */
export async function referenciasAves() {
  if (cache && Date.now() - cacheEn < 300000) return cache;
  const base = Object.fromEntries(REFERENCIAS_AVES.map(r => [r.clave, r.valor]));
  try {
    const r = await query('SELECT clave, valor::float AS valor FROM public.aves_referencias');
    for (const f of r.rows) if (f.clave in base) base[f.clave] = f.valor;
  } catch { /* usa los iniciales */ }
  cache = base;
  cacheEn = Date.now();
  return base;
}

export const olvidarReferenciasAves = () => { cache = null; };
