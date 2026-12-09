import { query } from '../db.js';
import { registrarAuditoria } from '../security/auditoria.service.js';
import { olvidarTerminosVigentes } from '../security/terminos.js';

/**
 * Administración de los términos y condiciones de uso (solo superadmin).
 *  - Se edita un BORRADOR; al PUBLICARLO pasa a ser la versión vigente y la
 *    anterior queda ARCHIVADA. Todos deben aceptar la nueva al entrar.
 *  - Lo publicado o archivado no se edita ni se borra: es la constancia de lo
 *    que cada usuario aceptó. Solo los borradores se pueden borrar.
 */

const auditar = (req, evento, descripcion) =>
  registrarAuditoria({ idUsuario: req.userId, evento, descripcion, ip: req.ip, userAgent: req.headers['user-agent'] }).catch(() => {});

const SELECT = `
  SELECT t.id, t.version, t.titulo, t.introduccion, t.secciones, t.estado,
         to_char(t.creado_en AT TIME ZONE 'America/Panama', 'DD/MM/YYYY HH24:MI') AS creado_en,
         to_char(t.editado_en AT TIME ZONE 'America/Panama', 'DD/MM/YYYY HH24:MI') AS editado_en,
         to_char(t.publicado_en AT TIME ZONE 'America/Panama', 'DD/MM/YYYY HH24:MI') AS publicado_en,
         TRIM(CONCAT(uc.nombre, ' ', COALESCE(uc.apellidos, ''))) AS creado_por,
         TRIM(CONCAT(up.nombre, ' ', COALESCE(up.apellidos, ''))) AS publicado_por,
         (SELECT COUNT(*)::int FROM public.consentimientos c WHERE c.tipo = 'terminos' AND c.version = t.version AND c.revocado_en IS NULL) AS aceptaciones
  FROM public.terminos_versiones t
  LEFT JOIN public.usuarios uc ON uc."idUsuario" = t.creado_por
  LEFT JOIN public.usuarios up ON up."idUsuario" = t.publicado_por`;

const entero = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };

/** Valida y limpia el contenido: { titulo, introduccion, secciones: [{ titulo, parrafos[], lista[] }] } */
function validar(b) {
  const limpio = (v, max) => String(v ?? '').replace(/[ \t]+/g, ' ').trim().slice(0, max);
  const titulo = limpio(b.titulo, 150);
  const introduccion = limpio(b.introduccion, 3000);
  if (titulo.length < 5) return { error: 'Escriba el título del documento.' };
  if (introduccion.length < 10) return { error: 'Escriba la introducción.' };
  if (!Array.isArray(b.secciones) || !b.secciones.length) return { error: 'Agregue al menos una sección.' };
  if (b.secciones.length > 40) return { error: 'Máximo 40 secciones.' };
  const secciones = [];
  for (const [i, s] of b.secciones.entries()) {
    const t = limpio(s?.titulo, 150);
    const parrafos = (Array.isArray(s?.parrafos) ? s.parrafos : []).map(p => limpio(p, 2000)).filter(Boolean);
    const lista = (Array.isArray(s?.lista) ? s.lista : []).map(p => limpio(p, 1000)).filter(Boolean);
    if (!t) return { error: `La sección ${i + 1} no tiene título.` };
    if (!parrafos.length && !lista.length) return { error: `La sección «${t}» no tiene texto.` };
    secciones.push({ titulo: t, ...(parrafos.length ? { parrafos } : {}), ...(lista.length ? { lista } : {}) });
  }
  return { titulo, introduccion, secciones };
}

/** GET /api/terminos — todas las versiones (vigente, borradores y archivadas). */
export const listar = async (req, res, next) => {
  try {
    const r = await query(`${SELECT} ORDER BY CASE t.estado WHEN 'borrador' THEN 0 WHEN 'publicada' THEN 1 ELSE 2 END, t.id DESC`);
    return res.status(200).json(r.rows);
  } catch (error) { next(error); }
};

/** POST /api/terminos { desde? } — nuevo borrador, copia de la versión indicada o de la vigente. Uno a la vez. */
export const crearBorrador = async (req, res, next) => {
  try {
    const hay = await query("SELECT version FROM public.terminos_versiones WHERE estado = 'borrador' LIMIT 1");
    if (hay.rowCount) return res.status(409).json({ message: `Ya hay un borrador (${hay.rows[0].version}). Edítelo, publíquelo o bórrelo.` });
    const desde = entero(req.body?.desde);
    const base = await query(
      desde ? 'SELECT titulo, introduccion, secciones FROM public.terminos_versiones WHERE id = $1'
            : "SELECT titulo, introduccion, secciones FROM public.terminos_versiones WHERE estado = 'publicada' ORDER BY publicado_en DESC LIMIT 1",
      desde ? [desde] : []);
    if (!base.rowCount) return res.status(404).json({ message: 'No hay una versión de la cual copiar.' });
    // Siguiente número: t1, t2, t3…
    const max = await query(`SELECT COALESCE(MAX(NULLIF(regexp_replace(version, '\\D', '', 'g'), '')::int), 0) AS n FROM public.terminos_versiones`);
    const version = `t${max.rows[0].n + 1}`;
    const b = base.rows[0];
    const r = await query(
      `INSERT INTO public.terminos_versiones (version, titulo, introduccion, secciones, estado, creado_por)
       VALUES ($1, $2, $3, $4::jsonb, 'borrador', $5) RETURNING id`,
      [version, b.titulo, b.introduccion, JSON.stringify(b.secciones), req.userId]);
    auditar(req, 'TERMINOS_BORRADOR', `Borrador ${version} de los términos de uso`);
    return res.status(201).json({ message: `Borrador ${version} creado.`, id: r.rows[0].id });
  } catch (error) { next(error); }
};

/** PUT /api/terminos/:id — guarda el borrador (solo borradores). */
export const guardarBorrador = async (req, res, next) => {
  try {
    const id = entero(req.params.id);
    const t = (await query('SELECT id, version, estado FROM public.terminos_versiones WHERE id = $1', [id])).rows[0];
    if (!t) return res.status(404).json({ message: 'La versión no existe.' });
    if (t.estado !== 'borrador') return res.status(409).json({ message: 'Solo se edita un borrador. Para cambiar la versión vigente, cree un borrador nuevo.' });
    const v = validar(req.body || {});
    if (v.error) return res.status(400).json({ message: v.error });
    await query('UPDATE public.terminos_versiones SET titulo = $2, introduccion = $3, secciones = $4::jsonb, editado_en = now() WHERE id = $1',
      [id, v.titulo, v.introduccion, JSON.stringify(v.secciones)]);
    return res.status(200).json({ message: `Borrador ${t.version} guardado.` });
  } catch (error) { next(error); }
};

/** DELETE /api/terminos/:id — solo borradores. */
export const borrarBorrador = async (req, res, next) => {
  try {
    const id = entero(req.params.id);
    const r = await query("DELETE FROM public.terminos_versiones WHERE id = $1 AND estado = 'borrador' RETURNING version", [id]);
    if (!r.rowCount) return res.status(409).json({ message: 'Solo se puede borrar un borrador. Lo publicado queda como constancia.' });
    auditar(req, 'TERMINOS_BORRADOR_BORRADO', `Borrador ${r.rows[0].version} borrado`);
    return res.status(200).json({ message: `Borrador ${r.rows[0].version} borrado.` });
  } catch (error) { next(error); }
};

/** POST /api/terminos/:id/publicar — el borrador pasa a vigente; la vigente se archiva. Todos aceptan de nuevo. */
export const publicar = async (req, res, next) => {
  try {
    const id = entero(req.params.id);
    const t = (await query('SELECT id, version, estado, titulo, introduccion, secciones FROM public.terminos_versiones WHERE id = $1', [id])).rows[0];
    if (!t) return res.status(404).json({ message: 'La versión no existe.' });
    if (t.estado !== 'borrador') return res.status(409).json({ message: 'Solo se publica un borrador.' });
    const v = validar(t);
    if (v.error) return res.status(400).json({ message: `No se puede publicar: ${v.error}` });
    await query("UPDATE public.terminos_versiones SET estado = 'archivada' WHERE estado = 'publicada'");
    await query("UPDATE public.terminos_versiones SET estado = 'publicada', publicado_por = $2, publicado_en = now() WHERE id = $1", [id, req.userId]);
    olvidarTerminosVigentes();
    auditar(req, 'TERMINOS_PUBLICADOS', `Términos de uso ${t.version} publicados: todos deben aceptarlos de nuevo`);
    return res.status(200).json({ message: `Versión ${t.version} publicada. Al entrar, los usuarios deberán aceptarla de nuevo.` });
  } catch (error) { next(error); }
};
