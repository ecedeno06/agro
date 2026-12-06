import { query } from '../db.js';

/**
 * Política de contraseñas global (tabla singleton public.politica_password, id = 1), como en ISE.
 * La edita el superadmin en Configuración › Política de contraseñas.
 * Se guarda en memoria para validar sin consultar la BD; se recarga al guardar y cada 5 minutos.
 * Si la tabla aún no existe o falla la lectura, usa las variables de entorno (PASSWORD_*).
 */
export const RANGOS = { minLength: [8, 64], hintMaxSimilarity: [30, 100] };

function desdeEntorno() {
  return {
    minLength: Math.max(8, parseInt(process.env.PASSWORD_LENGTH || '12', 10)),
    upper: process.env.PASSWORD_REQUIRE_UPPERCASE === 'true',
    numbers: process.env.PASSWORD_REQUIRE_NUMBERS === 'true',
    special: process.env.PASSWORD_REQUIRE_SPECIAL === 'true',
    hintMaxSimilarity: Number(process.env.PASSWORD_HINT_MAX_SIMILARITY) || 70,
    actualizadoEn: null,
    actualizadoPor: null,
  };
}

let actual = desdeEntorno();

/** Política vigente (síncrona). */
export function politica() { return actual; }

export async function cargarPolitica() {
  try {
    const r = await query(
      `SELECT p.longitud_minima, p.requiere_mayuscula, p.requiere_numero, p.requiere_especial, p.pista_similitud_maxima,
              p.actualizado_en, u.nombre AS actualizado_por
       FROM public.politica_password p LEFT JOIN public.usuarios u ON u."idUsuario" = p.actualizado_por
       WHERE p.id = 1`
    );
    const f = r.rows[0];
    if (f) {
      actual = {
        minLength: Math.max(8, Number(f.longitud_minima)),
        upper: !!f.requiere_mayuscula,
        numbers: !!f.requiere_numero,
        special: !!f.requiere_especial,
        hintMaxSimilarity: Number(f.pista_similitud_maxima),
        actualizadoEn: f.actualizado_en,
        actualizadoPor: f.actualizado_por || null,
      };
    }
  } catch (e) {
    console.error('[Política de contraseñas] No se pudo leer de la BD; se usan las variables de entorno:', e.message);
  }
  return actual;
}

setInterval(() => { cargarPolitica(); }, 5 * 60 * 1000).unref();

/** Valida y guarda. Devuelve { error } o { politica }. */
export async function guardarPolitica(b, idUsuario) {
  const entero = (v, [min, max], nombre) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${nombre} debe ser un número entero entre ${min} y ${max}.`);
    return n;
  };
  let minLength, hintMaxSimilarity;
  try {
    minLength = entero(b.minLength, RANGOS.minLength, 'La longitud mínima');
    hintMaxSimilarity = entero(b.hintMaxSimilarity, RANGOS.hintMaxSimilarity, 'El parecido máximo de la pista');
  } catch (e) { return { error: e.message }; }
  await query(
    `UPDATE public.politica_password SET longitud_minima = $1, requiere_mayuscula = $2, requiere_numero = $3, requiere_especial = $4,
            pista_similitud_maxima = $5, actualizado_en = now(), actualizado_por = $6 WHERE id = 1`,
    [minLength, b.upper === true, b.numbers === true, b.special === true, hintMaxSimilarity, idUsuario]
  );
  return { politica: await cargarPolitica() };
}

/** Crea la tabla (una sola fila) con los valores actuales de las variables de entorno y la carga. */
export async function ensurePoliticaPassword() {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS public.politica_password (
        id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        longitud_minima integer NOT NULL DEFAULT 12 CHECK (longitud_minima BETWEEN 8 AND 64),
        requiere_mayuscula boolean NOT NULL DEFAULT false,
        requiere_numero boolean NOT NULL DEFAULT false,
        requiere_especial boolean NOT NULL DEFAULT false,
        pista_similitud_maxima integer NOT NULL DEFAULT 70 CHECK (pista_similitud_maxima BETWEEN 30 AND 100),
        actualizado_en timestamptz NOT NULL DEFAULT now(),
        actualizado_por bigint
      )`);
    const e = desdeEntorno();
    await query(
      `INSERT INTO public.politica_password (id, longitud_minima, requiere_mayuscula, requiere_numero, requiere_especial, pista_similitud_maxima)
       VALUES (1, $1, $2, $3, $4, $5) ON CONFLICT (id) DO NOTHING`,
      [Math.min(64, e.minLength), e.upper, e.numbers, e.special, Math.min(100, Math.max(30, e.hintMaxSimilarity))]
    );
    await cargarPolitica();
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar la política de contraseñas:', error.message);
  }
}
