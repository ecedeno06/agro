import { query } from '../db.js';
import { registrarAuditoria } from '../security/auditoria.service.js';

/** Catálogo de pastos (public.cat_pasto). Lectura: cualquier sesión. Escritura: superadmin. */

const auditar = (req, evento, descripcion) =>
  registrarAuditoria({
    idUsuario: req.userId,
    evento,
    descripcion,
    ip: req.ip,
    userAgent: req.headers['user-agent']
  }).catch(() => {});

const SELECT_PASTOS = `
  SELECT cp.id, cp.nombre, cp.carga_ua_ha::float AS carga_ua_ha, cp.dias_descanso, cp.calidad,
         cp.apto_leche, cp.activo,
         (SELECT COUNT(*) FROM public.finca_pastos fp WHERE fp.id_pasto = cp.id)::int AS total_fincas
  FROM public.cat_pasto cp`;

export const getPastos = async (req, res, next) => {
  try {
    const soloActivos = req.query.activos === '1';
    const r = await query(`${SELECT_PASTOS} ${soloActivos ? 'WHERE cp.activo = true' : ''} ORDER BY cp.nombre`);
    return res.status(200).json(r.rows);
  } catch (error) {
    next(error);
  }
};

function leer(body) {
  const datos = {
    nombre: String(body?.nombre || '').trim().slice(0, 80),
    carga_ua_ha: Number(body?.carga_ua_ha),
    dias_descanso: Number(body?.dias_descanso),
    calidad: Number(body?.calidad),
    apto_leche: body?.apto_leche === true,
    activo: body?.activo !== false
  };
  if (!datos.nombre) return { error: 'El nombre del pasto es obligatorio.' };
  if (!Number.isFinite(datos.carga_ua_ha) || datos.carga_ua_ha <= 0 || datos.carga_ua_ha > 50) return { error: 'La carga (UA/ha) debe ser mayor que 0 y menor que 50.' };
  if (!Number.isInteger(datos.dias_descanso) || datos.dias_descanso < 0 || datos.dias_descanso > 365) return { error: 'Los días de descanso deben estar entre 0 y 365.' };
  if (![1, 2, 3].includes(datos.calidad)) return { error: 'La calidad debe ser 1 (baja), 2 (media) o 3 (alta).' };
  return { datos };
}

export const crearPasto = async (req, res, next) => {
  try {
    const { datos, error } = leer(req.body);
    if (error) return res.status(400).json({ message: error });
    const dup = await query('SELECT 1 FROM public.cat_pasto WHERE lower(nombre) = lower($1)', [datos.nombre]);
    if (dup.rowCount > 0) return res.status(409).json({ message: `Ya existe el pasto "${datos.nombre}".` });
    const r = await query(
      `INSERT INTO public.cat_pasto (nombre, carga_ua_ha, dias_descanso, calidad, apto_leche, activo)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [datos.nombre, datos.carga_ua_ha, datos.dias_descanso, datos.calidad, datos.apto_leche, datos.activo]
    );
    auditar(req, 'PASTO_CREADO', `Pasto #${r.rows[0].id} "${datos.nombre}" creado`);
    return res.status(201).json({ message: 'Pasto creado.', id: r.rows[0].id });
  } catch (error) {
    next(error);
  }
};

export const actualizarPasto = async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ message: 'Id inválido.' });
    const { datos, error } = leer(req.body);
    if (error) return res.status(400).json({ message: error });
    const dup = await query('SELECT 1 FROM public.cat_pasto WHERE lower(nombre) = lower($1) AND id <> $2', [datos.nombre, id]);
    if (dup.rowCount > 0) return res.status(409).json({ message: `Ya existe el pasto "${datos.nombre}".` });
    const r = await query(
      `UPDATE public.cat_pasto SET nombre = $1, carga_ua_ha = $2, dias_descanso = $3, calidad = $4, apto_leche = $5, activo = $6
       WHERE id = $7`,
      [datos.nombre, datos.carga_ua_ha, datos.dias_descanso, datos.calidad, datos.apto_leche, datos.activo, id]
    );
    if (r.rowCount === 0) return res.status(404).json({ message: 'Pasto no encontrado.' });
    auditar(req, 'PASTO_ACTUALIZADO', `Pasto #${id} "${datos.nombre}" actualizado`);
    return res.status(200).json({ message: 'Pasto actualizado.' });
  } catch (error) {
    next(error);
  }
};

export const eliminarPasto = async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ message: 'Id inválido.' });
    const uso = await query('SELECT COUNT(*)::int AS n FROM public.finca_pastos WHERE id_pasto = $1', [id]);
    if (uso.rows[0].n > 0) {
      return res.status(409).json({ message: `No se puede eliminar: ${uso.rows[0].n} finca(s) usan este pasto. Desactívelo.` });
    }
    const r = await query('DELETE FROM public.cat_pasto WHERE id = $1 RETURNING nombre', [id]);
    if (r.rowCount === 0) return res.status(404).json({ message: 'Pasto no encontrado.' });
    auditar(req, 'PASTO_ELIMINADO', `Pasto #${id} "${r.rows[0].nombre}" eliminado`);
    return res.status(200).json({ message: 'Pasto eliminado.' });
  } catch (error) {
    next(error);
  }
};
