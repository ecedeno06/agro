import { query } from '../db.js';

/**
 * Calidad de la leche en el pago (lechería L5): lo que trae el recibo de la planta.
 * Todo opcional. Las referencias son globales y las ajusta el superadmin
 * (valores iniciales de uso común; no son una norma oficial).
 */
export const CAMPOS_CALIDAD = [
  { clave: 'grasa', nombre: 'Grasa', bajo: 'baja', alto: 'alta', unidad: '%', min: 0, max: 15, decimales: 2 },
  { clave: 'solidos', nombre: 'Sólidos totales', bajo: 'bajos', alto: 'altos', unidad: '%', min: 0, max: 30, decimales: 2 },
  { clave: 'bacterias', nombre: 'Conteo bacteriano', bajo: 'bajo', alto: 'alto', unidad: 'UFC/ml', min: 0, max: 100000000, decimales: 0 },
  { clave: 'celulas', nombre: 'Células somáticas', bajo: 'bajas', alto: 'altas', unidad: 'células/ml', min: 0, max: 100000000, decimales: 0 },
  { clave: 'temperatura', nombre: 'Temperatura', bajo: 'baja', alto: 'alta', unidad: '°C', min: -5, max: 50, decimales: 1 }
];

export const REFERENCIAS_CALIDAD = [
  { clave: 'grasa_min', campo: 'grasa', tipo: 'min', nombre: 'Grasa, mínimo (%)', valor: 3.0,
    consejo: 'Revise la alimentación (pasto, fibra y suplemento) y la raza; la leche aguada también baja la grasa.' },
  { clave: 'solidos_min', campo: 'solidos', tipo: 'min', nombre: 'Sólidos totales, mínimo (%)', valor: 11.5,
    consejo: 'Revise la alimentación y que no entre agua a la leche (tanque, mangueras, lavado).' },
  { clave: 'bacterias_max', campo: 'bacterias', tipo: 'max', nombre: 'Conteo bacteriano, máximo (UFC/ml)', valor: 100000,
    consejo: 'Revise la limpieza del ordeño, de los utensilios y del tanque, y que la leche se enfríe pronto.' },
  { clave: 'celulas_max', campo: 'celulas', tipo: 'max', nombre: 'Células somáticas, máximo (células/ml)', valor: 400000,
    consejo: 'Puede haber mastitis: haga la prueba de California (CMT) a las vacas y consulte al veterinario.' },
  { clave: 'temperatura_max', campo: 'temperatura', tipo: 'max', nombre: 'Temperatura, máximo (°C)', valor: 10,
    consejo: 'Enfríe la leche apenas se ordeña y mantenga el tanque o los tarros a la sombra hasta la entrega.' }
];

let cache = null;
let cacheEn = 0;

export async function ensureLecheCalidad() {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS public.leche_calidad_referencias (
        clave varchar(40) PRIMARY KEY,
        valor numeric(14,2) NOT NULL,
        actualizado_por bigint,
        actualizado_en timestamptz NOT NULL DEFAULT now()
      )`);
    for (const r of REFERENCIAS_CALIDAD) {
      await query('INSERT INTO public.leche_calidad_referencias (clave, valor) VALUES ($1, $2) ON CONFLICT (clave) DO NOTHING', [r.clave, r.valor]);
    }
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar las referencias de calidad de la leche:', error.message);
  }
}

/** { clave: valor } guardados (o los iniciales). Caché de 5 minutos. */
export async function referenciasCalidad() {
  if (cache && Date.now() - cacheEn < 300000) return cache;
  const base = Object.fromEntries(REFERENCIAS_CALIDAD.map(r => [r.clave, r.valor]));
  try {
    const r = await query('SELECT clave, valor::float AS valor FROM public.leche_calidad_referencias');
    for (const f of r.rows) if (f.clave in base) base[f.clave] = f.valor;
  } catch { /* usa los iniciales */ }
  cache = base;
  cacheEn = Date.now();
  return base;
}

export const olvidarReferenciasCalidad = () => { cache = null; };

/**
 * Lee la calidad del cuerpo del pago: { grasa, solidos, bacterias, celulas, temperatura }.
 * Devuelve null si no trae nada; lanza { status: 400 } si un dato no es válido.
 */
export function leerCalidad(v) {
  if (!v || typeof v !== 'object') return null;
  const out = {};
  for (const c of CAMPOS_CALIDAD) {
    const crudo = v[c.clave];
    if (crudo === undefined || crudo === null || crudo === '') continue;
    const n = Number(String(crudo).replace(',', '.'));
    if (!Number.isFinite(n) || n < c.min || n > c.max) {
      const e = new Error(`${c.nombre}: escriba un número entre ${c.min} y ${c.max.toLocaleString('en-US')} ${c.unidad}.`);
      e.status = 400;
      throw e;
    }
    const f = 10 ** c.decimales;
    out[c.clave] = Math.round(n * f) / f;
  }
  return Object.keys(out).length ? out : null;
}

/** Datos fuera de referencia: [{ campo, nombre, texto, consejo }]. */
export function revisarCalidad(calidad, refs) {
  if (!calidad) return [];
  const fuera = [];
  for (const r of REFERENCIAS_CALIDAD) {
    const v = calidad[r.campo];
    const ref = refs[r.clave];
    if (v === undefined || v === null || ref === undefined) continue;
    const malo = r.tipo === 'min' ? v < ref : v > ref;
    if (!malo) continue;
    const c = CAMPOS_CALIDAD.find(x => x.clave === r.campo);
    const fmt = (n) => n.toLocaleString('es-PA', { maximumFractionDigits: c.decimales });
    fuera.push({
      campo: r.campo, nombre: c.nombre,
      texto: `${c.nombre} ${r.tipo === 'min' ? c.bajo : c.alto}: ${fmt(v)} ${c.unidad} (${r.tipo === 'min' ? 'mínimo' : 'máximo'} ${fmt(ref)})`,
      consejo: r.consejo
    });
  }
  return fuera;
}
