import { query } from '../db.js';

/**
 * Parámetros por capítulo (tabla capitulo_parametros: clave → valor).
 * Cada parámetro se declara aquí con su tipo, su valor por defecto (cuando el
 * capítulo no tiene uno guardado) y el texto que ve el superadmin.
 */
export const PARAMETROS_CAPITULO = {
  terminos_activos: {
    tipo: 'boolean',
    defecto: true,
    titulo: 'Exigir términos y condiciones de uso',
    descripcion: 'Al entrar, los usuarios de este capítulo deben aceptar el aviso de privacidad y los términos de uso y firmar con su nombre completo. Si se apaga, solo aceptan el aviso de privacidad.'
  }
};

const CACHE_MS = 60 * 1000;
const cache = new Map(); // `${idCapitulo}:${clave}` → { valor, hasta }

const convertir = (def, v) => (def.tipo === 'boolean' ? String(v).toLowerCase() === 'true' : v);

/** Valor del parámetro para el capítulo (o su valor por defecto). */
export async function parametroCapitulo(idCapitulo, clave) {
  const def = PARAMETROS_CAPITULO[clave];
  if (!def) throw new Error(`Parámetro desconocido: ${clave}`);
  if (idCapitulo == null) return def.defecto;
  const k = `${idCapitulo}:${clave}`;
  const c = cache.get(k);
  if (c && c.hasta > Date.now()) return c.valor;
  const r = await query('SELECT valor FROM public.capitulo_parametros WHERE id_capitulo = $1 AND clave = $2', [idCapitulo, clave]);
  const valor = r.rowCount ? convertir(def, r.rows[0].valor) : def.defecto;
  cache.set(k, { valor, hasta: Date.now() + CACHE_MS });
  return valor;
}

/** Todos los parámetros del capítulo con su definición y su valor actual. */
export async function parametrosDeCapitulo(idCapitulo) {
  const r = await query(
    `SELECT p.clave, p.valor, to_char(p.actualizado_en AT TIME ZONE 'America/Panama', 'DD/MM/YYYY HH24:MI') AS actualizado_en,
            TRIM(CONCAT(u.nombre, ' ', COALESCE(u.apellidos, ''))) AS actualizado_por
     FROM public.capitulo_parametros p LEFT JOIN public.usuarios u ON u."idUsuario" = p.actualizado_por
     WHERE p.id_capitulo = $1`, [idCapitulo]);
  return Object.entries(PARAMETROS_CAPITULO).map(([clave, def]) => {
    const g = r.rows.find(x => x.clave === clave);
    return { clave, ...def, valor: g ? convertir(def, g.valor) : def.defecto, guardado: !!g, actualizado_en: g?.actualizado_en || null, actualizado_por: g?.actualizado_por || null };
  });
}

/** Guarda el valor (validado según su tipo). Devuelve el valor guardado. */
export async function guardarParametroCapitulo(idCapitulo, clave, valor, idUsuario) {
  const def = PARAMETROS_CAPITULO[clave];
  if (!def) throw Object.assign(new Error('Parámetro desconocido.'), { status: 400 });
  if (def.tipo === 'boolean' && typeof valor !== 'boolean') throw Object.assign(new Error('El valor debe ser sí o no.'), { status: 400 });
  await query(
    `INSERT INTO public.capitulo_parametros (id_capitulo, clave, valor, actualizado_por, actualizado_en)
     VALUES ($1, $2, $3, $4, now())
     ON CONFLICT (id_capitulo, clave) DO UPDATE SET valor = EXCLUDED.valor, actualizado_por = EXCLUDED.actualizado_por, actualizado_en = now()`,
    [idCapitulo, clave, String(valor), idUsuario]);
  cache.delete(`${idCapitulo}:${clave}`);
  return valor;
}

/** SQL: ¿el capítulo (columna o expresión dada) exige los términos? Usa el valor por defecto si no hay fila. */
export const sqlTerminosRequeridos = (columnaCapitulo) =>
  `(${columnaCapitulo} IS NOT NULL AND COALESCE((SELECT cp.valor FROM public.capitulo_parametros cp
     WHERE cp.id_capitulo = ${columnaCapitulo} AND cp.clave = 'terminos_activos'), '${PARAMETROS_CAPITULO.terminos_activos.defecto}') = 'true')`;
