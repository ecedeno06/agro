import { query } from '../db.js';

/**
 * Catálogo de tipos de gasto (tabla public.tipos_gasto), global para todos los capítulos.
 *  - ambito 'res': gastos de una res y gastos compartidos.
 *  - ambito 'produccion': gastos de producción (por ciclo).
 *  - ambito 'cerdo': gastos de un lote de Mis Cerdos.
 *  - ambito 'ave': gastos de un lote de Mis Aves.
 * Los gastos guardan el CÓDIGO del tipo (texto), así que el código nunca cambia.
 * Los tipos no se borran: se desactivan (los gastos viejos siguen mostrándolos).
 */

export const AMBITOS = ['res', 'produccion', 'cerdo', 'ave'];
export const GRUPOS = ['alimento', 'salud', 'transporte', 'labores', 'insumos', 'otro'];
export const REPARTOS = ['iguales', 'peso', 'ua'];

const TTL_MS = 60 * 1000;
let cache = null;
let cacheEn = 0;

/** Todos los tipos (activos e inactivos), con caché corta. */
export async function tiposGasto() {
  if (cache && Date.now() - cacheEn < TTL_MS) return cache;
  const r = await query(
    `SELECT id, ambito, codigo, nombre, icono, grupo, unidad_sugerida, reparto_sugerido, usa_jornales, sistema, orden, activo
     FROM public.tipos_gasto ORDER BY ambito, orden, nombre`
  );
  cache = r.rows;
  cacheEn = Date.now();
  return cache;
}

/** Se llama al crear o editar un tipo. */
export function olvidarTiposGasto() {
  cache = null;
}

/**
 * ¿Se puede usar este código al registrar un gasto?
 * Debe existir y estar activo en su ámbito. Al corregir un gasto se acepta además
 * el tipo que ya tenía, aunque se haya desactivado después.
 */
export async function tipoGastoValido(ambito, codigo, tipoActual = null) {
  if (!codigo) return false;
  if (tipoActual && codigo === tipoActual) return true;
  let lista = [];
  try { lista = await tiposGasto(); } catch (e) { console.error('[tipos-gasto] No se pudo leer el catálogo:', e.message); }
  // Respaldo: si el catálogo no se pudo leer o está vacío, valen los tipos de siempre
  if (!lista.length) return TIPOS_INICIALES.some(t => t.ambito === ambito && t.codigo === codigo);
  return lista.some(t => t.ambito === ambito && t.codigo === codigo && t.activo);
}

/** { codigo: nombre } de un ámbito, para reportes y avisos (activos e inactivos; respaldo: la lista de siempre). */
export async function nombresTiposGasto(ambito) {
  let lista = [];
  try { lista = await tiposGasto(); } catch (e) { console.error('[tipos-gasto] No se pudo leer el catálogo:', e.message); }
  if (!lista.length) lista = TIPOS_INICIALES;
  return Object.fromEntries(lista.filter(t => t.ambito === ambito).map(t => [t.codigo, t.nombre]));
}

/** Tipos con los que arranca el catálogo (los mismos que estaban escritos en el código). */
export const TIPOS_INICIALES = [
  // ---- Reses ----
  { ambito: 'res', codigo: 'vacuna', nombre: 'Vacuna', icono: '💉', grupo: 'salud', unidad: 'dosis', reparto: 'iguales' },
  { ambito: 'res', codigo: 'vitamina', nombre: 'Vitamina', icono: '🧪', grupo: 'salud', unidad: 'dosis', reparto: 'iguales' },
  { ambito: 'res', codigo: 'desparasitante', nombre: 'Desparasitante', icono: '🪱', grupo: 'salud', unidad: 'dosis', reparto: 'iguales' },
  { ambito: 'res', codigo: 'medicamento', nombre: 'Medicamento', icono: '💊', grupo: 'salud', unidad: 'dosis', reparto: 'iguales' },
  { ambito: 'res', codigo: 'veterinario', nombre: 'Veterinario', icono: '🩺', grupo: 'salud', reparto: 'iguales' },
  { ambito: 'res', codigo: 'alimento', nombre: 'Alimento', icono: '🌾', grupo: 'alimento', unidad: 'kg', reparto: 'peso' },
  { ambito: 'res', codigo: 'suplemento', nombre: 'Suplemento / Sal', icono: '🧂', grupo: 'alimento', unidad: 'kg', reparto: 'peso' },
  { ambito: 'res', codigo: 'inseminacion', nombre: 'Inseminación', icono: '🧬', grupo: 'salud', reparto: 'iguales' },
  { ambito: 'res', codigo: 'transporte', nombre: 'Transporte', icono: '🚚', grupo: 'transporte', reparto: 'iguales' },
  // Lo crea el cobro de Alquiler de pasto y sirve para saber si una res ya se cobró
  { ambito: 'res', codigo: 'alquiler', nombre: 'Alquiler de pasto', icono: '🏷️', grupo: 'otro', reparto: 'iguales', sistema: true },
  { ambito: 'res', codigo: 'otro', nombre: 'Otro', icono: '📦', grupo: 'otro', reparto: 'iguales', sistema: true },
  // ---- Producción ----
  { ambito: 'produccion', codigo: 'terreno', nombre: 'Preparación del terreno', icono: '🚜', grupo: 'labores' },
  { ambito: 'produccion', codigo: 'semilla', nombre: 'Semilla o plantones', icono: '🌱', grupo: 'insumos' },
  { ambito: 'produccion', codigo: 'siembra', nombre: 'Siembra', icono: '🌾', grupo: 'labores' },
  { ambito: 'produccion', codigo: 'abono', nombre: 'Abono o fertilizante', icono: '🧪', grupo: 'insumos' },
  { ambito: 'produccion', codigo: 'fumigacion', nombre: 'Fumigación', icono: '💨', grupo: 'insumos' },
  { ambito: 'produccion', codigo: 'riego', nombre: 'Riego', icono: '💧', grupo: 'labores' },
  { ambito: 'produccion', codigo: 'maleza', nombre: 'Control de maleza', icono: '🌿', grupo: 'labores' },
  { ambito: 'produccion', codigo: 'cultivo', nombre: 'Labores de cultivo', icono: '🧤', grupo: 'labores' },
  { ambito: 'produccion', codigo: 'cosecha', nombre: 'Cosecha', icono: '🧺', grupo: 'labores' },
  // Activa los jornales (jornales × pago por día)
  { ambito: 'produccion', codigo: 'mano_obra', nombre: 'Mano de obra (general)', icono: '👷', grupo: 'labores', jornales: true, sistema: true },
  { ambito: 'produccion', codigo: 'maquinaria', nombre: 'Maquinaria y combustible', icono: '⛽', grupo: 'insumos' },
  { ambito: 'produccion', codigo: 'alquiler', nombre: 'Alquiler de tierra', icono: '🏷️', grupo: 'otro' },
  { ambito: 'produccion', codigo: 'alimento', nombre: 'Alimento, sal y melaza', icono: '🌽', grupo: 'alimento' },
  { ambito: 'produccion', codigo: 'medicina', nombre: 'Medicinas y veterinario', icono: '💉', grupo: 'salud' },
  { ambito: 'produccion', codigo: 'ordeno', nombre: 'Ordeño', icono: '🥛', grupo: 'labores' },
  { ambito: 'produccion', codigo: 'otro', nombre: 'Otro', icono: '📌', grupo: 'otro', sistema: true },
  // ---- Cerdos (los mismos códigos que ya usaban los lotes) ----
  { ambito: 'cerdo', codigo: 'alimento', nombre: 'Alimento', icono: '🌽', grupo: 'alimento', unidad: 'sacos' },
  { ambito: 'cerdo', codigo: 'medicina', nombre: 'Vacunas y medicinas', icono: '💉', grupo: 'salud', unidad: 'dosis' },
  { ambito: 'cerdo', codigo: 'veterinario', nombre: 'Veterinario', icono: '🩺', grupo: 'salud' },
  { ambito: 'cerdo', codigo: 'mano_obra', nombre: 'Mano de obra', icono: '👷', grupo: 'labores' },
  { ambito: 'cerdo', codigo: 'transporte', nombre: 'Transporte', icono: '🚚', grupo: 'transporte' },
  { ambito: 'cerdo', codigo: 'instalaciones', nombre: 'Instalaciones y equipo', icono: '🏗️', grupo: 'insumos' },
  { ambito: 'cerdo', codigo: 'servicios', nombre: 'Servicios y mantenimiento', icono: '🔧', grupo: 'insumos' },
  { ambito: 'cerdo', codigo: 'otro', nombre: 'Otro', icono: '📦', grupo: 'otro', sistema: true },
  // ---- Aves ----
  { ambito: 'ave', codigo: 'alimento', nombre: 'Alimento', icono: '🌽', grupo: 'alimento', unidad: 'sacos' },
  { ambito: 'ave', codigo: 'cama', nombre: 'Cama o viruta', icono: '🪵', grupo: 'insumos', unidad: 'sacos' },
  { ambito: 'ave', codigo: 'gas', nombre: 'Gas y calefacción', icono: '🔥', grupo: 'insumos' },
  { ambito: 'ave', codigo: 'medicina', nombre: 'Vacunas y medicinas', icono: '💉', grupo: 'salud', unidad: 'dosis' },
  { ambito: 'ave', codigo: 'servicios', nombre: 'Luz y agua', icono: '💡', grupo: 'insumos' },
  { ambito: 'ave', codigo: 'mano_obra', nombre: 'Mano de obra', icono: '👷', grupo: 'labores' },
  { ambito: 'ave', codigo: 'matanza', nombre: 'Matanza y pelado', icono: '🔪', grupo: 'labores' },
  { ambito: 'ave', codigo: 'transporte', nombre: 'Transporte', icono: '🚚', grupo: 'transporte' },
  { ambito: 'ave', codigo: 'otro', nombre: 'Otro', icono: '📦', grupo: 'otro', sistema: true }
];
