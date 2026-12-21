import { query } from '../db.js';

/**
 * Sanidad y crecimiento de aves (globales; los edita el superadmin en «Razas de aves»).
 *  - Plan de vacunas: cada vacuna tiene el DÍA DE VIDA en que se aplica y cómo se da (vía).
 *    Si los pollitos llegan con más días, las vacunas anteriores a su llegada no se cuentan.
 *  - Peso esperado por semana de vida (en libras), una sola tabla para todas las razas.
 *  - Aplicaciones y pesajes del lote: tablas aves_aplicaciones y aves_pesajes (aves.controller.js).
 */
export const VIAS = ['agua', 'ojo', 'inyeccion', 'alimento', 'aspersion', 'otra'];

const PLAN_INICIAL = [
  { nombre: 'Newcastle y Bronquitis', dia: 7, via: 'ojo', descripcion: 'En el ojo (gota) o en el agua de bebida.' },
  { nombre: 'Gumboro', dia: 14, via: 'agua', descripcion: 'En el agua de bebida, sin cloro.' },
  { nombre: 'Refuerzo de Newcastle', dia: 21, via: 'agua', descripcion: 'En el agua de bebida, sin cloro.' }
];
/** Peso esperado (lb) al cumplir cada semana de vida. */
const PESO_INICIAL = [[1, 0.4], [2, 1], [3, 2], [4, 3.3], [5, 4.6], [6, 6]];

let cachePlan = null, cachePlanEn = 0;
let cachePeso = null, cachePesoEn = 0;

export const ensureAvesSanidad = async () => {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS public.aves_sanidad_plan (
        id_plan serial PRIMARY KEY,
        nombre varchar(100) NOT NULL,
        dia integer NOT NULL CHECK (dia >= 0 AND dia <= 600),
        via varchar(12) NOT NULL DEFAULT 'agua' CHECK (via IN ('agua', 'ojo', 'inyeccion', 'alimento', 'aspersion', 'otra')),
        descripcion varchar(200),
        activo boolean NOT NULL DEFAULT true,
        actualizado_por bigint,
        actualizado_en timestamptz NOT NULL DEFAULT now()
      )`);
    const n = await query('SELECT COUNT(*)::int AS n FROM public.aves_sanidad_plan');
    if (n.rows[0].n === 0) {
      for (const p of PLAN_INICIAL) {
        await query('INSERT INTO public.aves_sanidad_plan (nombre, dia, via, descripcion) VALUES ($1, $2, $3, $4)', [p.nombre, p.dia, p.via, p.descripcion]);
      }
    }
    await query(`
      CREATE TABLE IF NOT EXISTS public.aves_peso_esperado (
        semana integer PRIMARY KEY CHECK (semana >= 1 AND semana <= 30),
        peso_lb numeric(6,2) NOT NULL CHECK (peso_lb > 0),
        actualizado_por bigint,
        actualizado_en timestamptz NOT NULL DEFAULT now()
      )`);
    const m = await query('SELECT COUNT(*)::int AS n FROM public.aves_peso_esperado');
    if (m.rows[0].n === 0) {
      for (const [semana, lb] of PESO_INICIAL) await query('INSERT INTO public.aves_peso_esperado (semana, peso_lb) VALUES ($1, $2)', [semana, lb]);
    }
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar la sanidad de aves:', error.message);
  }
};

/** Plan de vacunas completo (activas e inactivas), por día. Caché de 5 minutos. */
export async function planAves() {
  if (cachePlan && Date.now() - cachePlanEn < 300000) return cachePlan;
  const r = await query('SELECT id_plan, nombre, dia, via, descripcion, activo FROM public.aves_sanidad_plan ORDER BY dia, id_plan');
  cachePlan = r.rows;
  cachePlanEn = Date.now();
  return cachePlan;
}
export const olvidarPlanAves = () => { cachePlan = null; };

/** [{ semana, peso_lb }] ordenado. Caché de 5 minutos. */
export async function pesoEsperado() {
  if (cachePeso && Date.now() - cachePesoEn < 300000) return cachePeso;
  try {
    const r = await query('SELECT semana, peso_lb::float AS peso_lb FROM public.aves_peso_esperado ORDER BY semana');
    cachePeso = r.rows.length ? r.rows : PESO_INICIAL.map(([semana, peso_lb]) => ({ semana, peso_lb }));
  } catch {
    cachePeso = PESO_INICIAL.map(([semana, peso_lb]) => ({ semana, peso_lb }));
  }
  cachePesoEn = Date.now();
  return cachePeso;
}
export const olvidarPesoEsperado = () => { cachePeso = null; };

/** Peso esperado (lb) a una edad en días: interpola entre semanas (día 0 ≈ 0.09 lb, pollito de 42 g). */
export function esperadoEnDia(tabla, dias) {
  const puntos = [[0, 0.09], ...tabla.map(t => [t.semana * 7, t.peso_lb])];
  if (dias <= 0) return puntos[0][1];
  for (let i = 1; i < puntos.length; i++) {
    const [d1, p1] = puntos[i];
    if (dias <= d1) {
      const [d0, p0] = puntos[i - 1];
      return Math.round((p0 + ((p1 - p0) * (dias - d0)) / (d1 - d0)) * 100) / 100;
    }
  }
  return null; // más allá de la tabla: sin comparación
}

const sumarDias = (iso, n) => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);

/**
 * Calendario de vacunas de un lote. La fecha sale del día de vida: llegada + (día − edad al llegar).
 * Vacunas de días anteriores a la llegada: 'antes' (no se cuentan).
 */
export function calendarioAves(lote, plan, hechas, hoy) {
  const edadLlegada = Number(lote.edad_ingreso_dias) || 0;
  const activo = lote.estado === 'activo';
  return plan
    .filter(p => p.activo)
    .map(p => {
      const fecha = sumarDias(lote.fecha_ingreso, p.dia - edadLlegada);
      const hecha = hechas.includes(p.id_plan);
      const estado = hecha ? 'hecha' : p.dia < edadLlegada ? 'antes' : !activo ? 'no_aplicada' : fecha < hoy ? 'atrasada' : fecha === hoy ? 'hoy' : 'proxima';
      return { id_plan: p.id_plan, nombre: p.nombre, dia: p.dia, via: p.via, descripcion: p.descripcion, fecha, estado };
    });
}
