import { query } from '../db.js';

/**
 * Referencias técnicas de cerdos (globales; las ajusta el superadmin).
 * Valores iniciales del documento «Flujo de costo y venta de cerdo».
 * Todos los pesos en kg; la pantalla los muestra en libras con los kg al lado.
 */
export const REFERENCIAS = [
  { clave: 'etapa_inicio_kg', nombre: 'Inicio desde (kg)', valor: 15, grupo: 'etapas' },
  { clave: 'etapa_crecimiento_kg', nombre: 'Crecimiento desde (kg)', valor: 30, grupo: 'etapas' },
  { clave: 'etapa_engorde_kg', nombre: 'Engorde desde (kg)', valor: 60, grupo: 'etapas' },
  { clave: 'venta_min_kg', nombre: 'Peso de venta mínimo (kg)', valor: 95, grupo: 'venta' },
  { clave: 'venta_max_kg', nombre: 'Peso de venta máximo (kg)', valor: 110, grupo: 'venta' },
  { clave: 'dias_min', nombre: 'Días al mercado, mínimo', valor: 115, grupo: 'venta' },
  { clave: 'dias_max', nombre: 'Días al mercado, máximo', valor: 130, grupo: 'venta' },
  { clave: 'rendimiento_min', nombre: 'Rendimiento en canal, mínimo (%)', valor: 75, grupo: 'venta' },
  { clave: 'rendimiento_max', nombre: 'Rendimiento en canal, máximo (%)', valor: 80, grupo: 'venta' },
  { clave: 'merma_max_pct', nombre: 'Merma por transporte aceptable (%)', valor: 3, grupo: 'venta' },
  { clave: 'ca_min', nombre: 'Conversión ideal, desde', valor: 2.6, grupo: 'alimento' },
  { clave: 'ca_max', nombre: 'Conversión ideal, hasta', valor: 2.9, grupo: 'alimento' },
  { clave: 'consumo_min_kg', nombre: 'Alimento por cerdo, mínimo (kg)', valor: 260, grupo: 'alimento' },
  { clave: 'consumo_max_kg', nombre: 'Alimento por cerdo, máximo (kg)', valor: 290, grupo: 'alimento' },
  { clave: 'm2_por_cerdo', nombre: 'Espacio por cerdo en engorde (m²)', valor: 1, grupo: 'corrales' },
  { clave: 'vacio_dias', nombre: 'Días de vacío sanitario', valor: 5, grupo: 'corrales' }
];

export const ETAPAS = ['preinicio', 'inicio', 'crecimiento', 'engorde'];
export const LB_POR_KG = 2.20462;

let cache = null;
let cacheEn = 0;

export const ensureCerdosReferencias = async () => {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS public.cerdos_referencias (
        clave varchar(40) PRIMARY KEY,
        valor numeric(10,2) NOT NULL,
        actualizado_por bigint,
        actualizado_en timestamptz NOT NULL DEFAULT now()
      )`);
    for (const r of REFERENCIAS) {
      await query('INSERT INTO public.cerdos_referencias (clave, valor) VALUES ($1, $2) ON CONFLICT (clave) DO NOTHING', [r.clave, r.valor]);
    }
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar las referencias de cerdos:', error.message);
  }
};

/** { clave: valor } con los valores guardados (o los iniciales). Caché de 5 minutos. */
export async function referenciasCerdos() {
  if (cache && Date.now() - cacheEn < 300000) return cache;
  const base = Object.fromEntries(REFERENCIAS.map(r => [r.clave, r.valor]));
  try {
    const r = await query('SELECT clave, valor::float AS valor FROM public.cerdos_referencias');
    for (const f of r.rows) if (f.clave in base) base[f.clave] = f.valor;
  } catch { /* usa los iniciales */ }
  cache = base;
  cacheEn = Date.now();
  return base;
}

export const olvidarReferenciasCerdos = () => { cache = null; };

/** Etapa según el peso promedio (kg). */
export function etapaDe(kg, ref) {
  if (!(kg > 0)) return null;
  if (kg < ref.etapa_inicio_kg) return 'preinicio';
  if (kg < ref.etapa_crecimiento_kg) return 'inicio';
  if (kg < ref.etapa_engorde_kg) return 'crecimiento';
  return 'engorde';
}
