import { query } from '../db.js';
import { registrarAuditoria } from '../security/auditoria.service.js';
import { AMBITOS, GRUPOS, REPARTOS, tiposGasto, olvidarTiposGasto } from '../helpers/tipos-gasto.js';

/**
 * Tipos de gasto (catálogo global).
 *  - GET  /api/tipos-gasto?ambito=res|produccion|cerdo|ave  → cualquier usuario con sesión (los formularios).
 *  - Crear, editar y activar/desactivar → solo superadmin.
 * No se borran: hay gastos que guardan su código.
 */

const auditar = (req, evento, descripcion) =>
  registrarAuditoria({ idUsuario: req.userId, evento, descripcion, ip: req.ip, userAgent: req.headers['user-agent'] }).catch(() => {});

const entero = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const texto = (v, max) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };

/** Código a partir del nombre: minúsculas, sin tildes, con guion bajo. */
function codigoDe(nombre) {
  return String(nombre || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
    .slice(0, 40);
}

/** Valida los campos editables. */
function normalizar(b, ambito) {
  const d = {
    nombre: texto(b.nombre, 80),
    icono: texto(b.icono, 16),
    grupo: String(b.grupo || 'otro'),
    unidad_sugerida: texto(b.unidad_sugerida, 20),
    reparto_sugerido: b.reparto_sugerido ? String(b.reparto_sugerido) : null,
    usa_jornales: b.usa_jornales === true,
    orden: b.orden === '' || b.orden == null ? null : Number(b.orden)
  };
  if (!d.nombre || d.nombre.length < 2) return { error: 'Escriba el nombre del tipo de gasto.' };
  if (!GRUPOS.includes(d.grupo)) return { error: 'Grupo inválido.' };
  if (d.reparto_sugerido && !REPARTOS.includes(d.reparto_sugerido)) return { error: 'Forma de reparto inválida.' };
  if (d.orden !== null && (!Number.isInteger(d.orden) || d.orden < 0 || d.orden > 9999)) return { error: 'El orden debe ser un número entre 0 y 9999.' };
  // El reparto sugerido solo aplica a reses; los jornales solo a producción
  if (ambito !== 'res') d.reparto_sugerido = null;
  if (ambito !== 'produccion') d.usa_jornales = false;
  return { d };
}

/** GET /api/tipos-gasto?ambito=&todos=1 — activos (o todos, para el superadmin y el historial). */
export const listar = async (req, res, next) => {
  try {
    const ambito = req.query.ambito ? String(req.query.ambito) : null;
    if (ambito && !AMBITOS.includes(ambito)) return res.status(400).json({ message: 'Ámbito inválido.' });
    const todos = req.query.todos === '1' || req.query.todos === 'true';
    const lista = (await tiposGasto()).filter(t => (!ambito || t.ambito === ambito) && (todos || t.activo));
    return res.status(200).json(lista);
  } catch (error) { next(error); }
};

/** GET /api/tipos-gasto/:id/uso — cuántos gastos lo usan (para avisar antes de desactivar). */
export const uso = async (req, res, next) => {
  try {
    const id = entero(req.params.id);
    const t = (await tiposGasto()).find(x => x.id === id);
    if (!t) return res.status(404).json({ message: 'Tipo de gasto no encontrado.' });
    const r = t.ambito === 'res'
      ? await query(`SELECT (SELECT COUNT(*) FROM public.res_gastos WHERE tipo = $1)::int AS gastos,
                            (SELECT COUNT(*) FROM public.gastos_compartidos WHERE tipo = $1)::int AS compras`, [t.codigo])
      : t.ambito === 'cerdo' || t.ambito === 'ave'
        ? await query(`SELECT (SELECT COUNT(*) FROM public.${t.ambito === 'ave' ? 'aves' : 'cerdos'}_gastos WHERE tipo = $1)::int AS gastos, 0 AS compras`, [t.codigo])
        : await query(`SELECT (SELECT COUNT(*) FROM public.produccion_gastos WHERE tipo = $1)::int AS gastos, 0 AS compras`, [t.codigo]);
    return res.status(200).json(r.rows[0]);
  } catch (error) { next(error); }
};

/** POST /api/tipos-gasto { ambito, nombre, icono, grupo, unidad_sugerida, reparto_sugerido, usa_jornales, orden, codigo? } */
export const crear = async (req, res, next) => {
  try {
    const b = req.body || {};
    const ambito = String(b.ambito || '');
    if (!AMBITOS.includes(ambito)) return res.status(400).json({ message: 'Indique si el tipo es para reses, producción, cerdos o aves.' });
    const { d, error } = normalizar(b, ambito);
    if (error) return res.status(400).json({ message: error });
    const codigo = codigoDe(b.codigo || d.nombre);
    if (!codigo) return res.status(400).json({ message: 'El nombre debe tener letras o números.' });

    const existe = await query('SELECT nombre FROM public.tipos_gasto WHERE ambito = $1 AND (codigo = $2 OR lower(nombre) = lower($3))', [ambito, codigo, d.nombre]);
    if (existe.rows.length) return res.status(409).json({ message: `Ya existe el tipo «${existe.rows[0].nombre}».` });

    const orden = d.orden ?? (await query('SELECT COALESCE(MAX(orden), 0) + 10 AS o FROM public.tipos_gasto WHERE ambito = $1', [ambito])).rows[0].o;
    const r = await query(
      `INSERT INTO public.tipos_gasto (ambito, codigo, nombre, icono, grupo, unidad_sugerida, reparto_sugerido, usa_jornales, orden, creado_por)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [ambito, codigo, d.nombre, d.icono, d.grupo, d.unidad_sugerida, d.reparto_sugerido, d.usa_jornales, orden, req.userId]
    );
    olvidarTiposGasto();
    auditar(req, 'TIPO_GASTO_CREADO', `Tipo de gasto #${r.rows[0].id} (${ambito}/${codigo}) «${d.nombre}»`);
    return res.status(201).json({ message: 'Tipo de gasto creado.', id: r.rows[0].id, codigo });
  } catch (error) { next(error); }
};

/** PUT /api/tipos-gasto/:id — el código y el ámbito no cambian. */
export const editar = async (req, res, next) => {
  try {
    const id = entero(req.params.id);
    const actual = (await query('SELECT id, ambito, codigo, sistema FROM public.tipos_gasto WHERE id = $1', [id])).rows[0];
    if (!actual) return res.status(404).json({ message: 'Tipo de gasto no encontrado.' });
    const { d, error } = normalizar(req.body || {}, actual.ambito);
    if (error) return res.status(400).json({ message: error });
    // Mano de obra mantiene los jornales: el formulario depende de eso
    if (actual.sistema && actual.codigo === 'mano_obra') d.usa_jornales = true;

    const dup = await query('SELECT nombre FROM public.tipos_gasto WHERE ambito = $1 AND lower(nombre) = lower($2) AND id <> $3', [actual.ambito, d.nombre, id]);
    if (dup.rows.length) return res.status(409).json({ message: `Ya existe el tipo «${dup.rows[0].nombre}».` });

    await query(
      `UPDATE public.tipos_gasto
       SET nombre = $2, icono = $3, grupo = $4, unidad_sugerida = $5, reparto_sugerido = $6, usa_jornales = $7,
           orden = COALESCE($8, orden), editado_en = now(), editado_por = $9
       WHERE id = $1`,
      [id, d.nombre, d.icono, d.grupo, d.unidad_sugerida, d.reparto_sugerido, d.usa_jornales, d.orden, req.userId]
    );
    olvidarTiposGasto();
    auditar(req, 'TIPO_GASTO_EDITADO', `Tipo de gasto #${id} (${actual.ambito}/${actual.codigo}) «${d.nombre}»`);
    return res.status(200).json({ message: 'Tipo de gasto actualizado.' });
  } catch (error) { next(error); }
};

/** PATCH /api/tipos-gasto/:id/estado { activo } — los de sistema no se desactivan. */
export const cambiarEstado = async (req, res, next) => {
  try {
    const id = entero(req.params.id);
    const activo = req.body?.activo === true;
    const actual = (await query('SELECT id, ambito, codigo, nombre, sistema FROM public.tipos_gasto WHERE id = $1', [id])).rows[0];
    if (!actual) return res.status(404).json({ message: 'Tipo de gasto no encontrado.' });
    if (actual.sistema && !activo) return res.status(409).json({ message: `«${actual.nombre}» lo usa el sistema y no se puede desactivar.` });
    await query('UPDATE public.tipos_gasto SET activo = $2, editado_en = now(), editado_por = $3 WHERE id = $1', [id, activo, req.userId]);
    olvidarTiposGasto();
    auditar(req, activo ? 'TIPO_GASTO_ACTIVADO' : 'TIPO_GASTO_DESACTIVADO', `Tipo de gasto #${id} (${actual.ambito}/${actual.codigo})`);
    return res.status(200).json({ message: activo ? 'Tipo de gasto activado.' : 'Tipo de gasto desactivado. Los gastos que ya lo usan no cambian.' });
  } catch (error) { next(error); }
};
