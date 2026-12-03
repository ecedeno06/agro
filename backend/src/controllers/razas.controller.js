import { query } from '../db.js';
import { registrarAuditoria } from '../security/auditoria.service.js';

/** Catálogo de razas bovinas (public.cat_raza). Lectura: cualquier sesión. Escritura: superadmin. */

const auditar = (req, evento, descripcion) =>
  registrarAuditoria({
    idUsuario: req.userId,
    evento,
    descripcion,
    ip: req.ip,
    userAgent: req.headers['user-agent']
  }).catch(() => {});

const SELECT_RAZAS = `
  SELECT cr.id, cr.nombre, cr.activo,
         (SELECT COUNT(*) FROM public.reses r WHERE r.id_raza = cr.id)::int AS total_reses
  FROM public.cat_raza cr`;

export const getRazas = async (req, res, next) => {
  try {
    const soloActivas = req.query.activas === '1';
    const r = await query(`${SELECT_RAZAS} ${soloActivas ? 'WHERE cr.activo = true' : ''} ORDER BY cr.nombre`);
    return res.status(200).json(r.rows);
  } catch (error) {
    next(error);
  }
};

const leer = (body) => ({
  nombre: String(body?.nombre || '').trim().slice(0, 80),
  activo: body?.activo !== false
});

export const crearRaza = async (req, res, next) => {
  try {
    const datos = leer(req.body);
    if (!datos.nombre) return res.status(400).json({ message: 'El nombre de la raza es obligatorio.' });
    const dup = await query('SELECT 1 FROM public.cat_raza WHERE lower(nombre) = lower($1)', [datos.nombre]);
    if (dup.rowCount > 0) return res.status(409).json({ message: `Ya existe la raza "${datos.nombre}".` });
    const r = await query('INSERT INTO public.cat_raza (nombre, activo) VALUES ($1, $2) RETURNING id', [datos.nombre, datos.activo]);
    auditar(req, 'RAZA_CREADA', `Raza #${r.rows[0].id} "${datos.nombre}" creada`);
    return res.status(201).json({ message: 'Raza creada.', id: r.rows[0].id });
  } catch (error) {
    next(error);
  }
};

export const actualizarRaza = async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const datos = leer(req.body);
    if (!Number.isInteger(id)) return res.status(400).json({ message: 'Id inválido.' });
    if (!datos.nombre) return res.status(400).json({ message: 'El nombre de la raza es obligatorio.' });
    const dup = await query('SELECT 1 FROM public.cat_raza WHERE lower(nombre) = lower($1) AND id <> $2', [datos.nombre, id]);
    if (dup.rowCount > 0) return res.status(409).json({ message: `Ya existe la raza "${datos.nombre}".` });
    const r = await query('UPDATE public.cat_raza SET nombre = $1, activo = $2 WHERE id = $3', [datos.nombre, datos.activo, id]);
    if (r.rowCount === 0) return res.status(404).json({ message: 'Raza no encontrada.' });
    auditar(req, 'RAZA_ACTUALIZADA', `Raza #${id} "${datos.nombre}" actualizada (activo=${datos.activo})`);
    return res.status(200).json({ message: 'Raza actualizada.' });
  } catch (error) {
    next(error);
  }
};

export const eliminarRaza = async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ message: 'Id inválido.' });
    const uso = await query('SELECT COUNT(*)::int AS n FROM public.reses WHERE id_raza = $1', [id]);
    if (uso.rows[0].n > 0) {
      return res.status(409).json({ message: `No se puede eliminar: ${uso.rows[0].n} res(es) usan esta raza. Desactívela.` });
    }
    const r = await query('DELETE FROM public.cat_raza WHERE id = $1 RETURNING nombre', [id]);
    if (r.rowCount === 0) return res.status(404).json({ message: 'Raza no encontrada.' });
    auditar(req, 'RAZA_ELIMINADA', `Raza #${id} "${r.rows[0].nombre}" eliminada`);
    return res.status(200).json({ message: 'Raza eliminada.' });
  } catch (error) {
    next(error);
  }
};
