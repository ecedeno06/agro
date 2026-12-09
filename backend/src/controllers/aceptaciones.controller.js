import bcrypt from 'bcrypt';
import { query } from '../db.js';
import { registrarAuditoria } from '../security/auditoria.service.js';
import { resolverScope } from '../security/scope.helper.js';
import { AVISO_VERSION, versionConTerminos } from '../security/privacidad.js';
import { terminosVigentes } from '../security/terminos.js';
import { cacheSesiones } from '../security/cache-sesiones.js';

/**
 * Aceptaciones del aviso de privacidad y de los términos de uso (como en ISE):
 * quién aceptó la versión vigente, quién está pendiente, y el historial de cada
 * uno (también lo anulado: quién y cuándo).
 *  - Superadmin: todos los capítulos (o uno) y puede «Pedir de nuevo» con su contraseña.
 *  - Administración: solo consulta su capítulo.
 */

const auditar = (req, evento, descripcion) =>
  registrarAuditoria({ idUsuario: req.userId, evento, descripcion, ip: req.ip, userAgent: req.headers['user-agent'] }).catch(() => {});

const rol = (req) => String(req.userRol || '').trim().toLowerCase();

/** Alcance: superadmin (global) o administración de su capítulo; los demás no entran. */
function alcance(req, res) {
  const { esGlobal } = resolverScope(req);
  if (esGlobal) return { global: true, idCapitulo: Number(req.query.capitulo || req.body?.capitulo) || null };
  if (['adm', 'admin'].includes(rol(req)) && req.userCapituloId != null) return { global: false, idCapitulo: Number(req.userCapituloId) };
  res.status(403).json({ message: 'Solo el superadmin y la administración del capítulo ven las aceptaciones.' });
  return null;
}

/** GET /api/aceptaciones?capitulo= */
export const listar = async (req, res, next) => {
  try {
    const a = alcance(req, res);
    if (!a) return;
    const terminos = await terminosVigentes();
    const vigente = versionConTerminos(terminos);

    // Usuarios activos del capítulo (o todos los que tienen algún rol, si es global sin capítulo)
    const usuarios = await query(
      `SELECT u."idUsuario"::int AS id, TRIM(CONCAT(u.nombre, ' ', COALESCE(u.apellidos, ''))) AS nombre, u.email, u.activo,
              STRING_AGG(DISTINCT CONCAT(c.nombre_capitulo, ' · ', COALESCE(cr.descripcion, cr.codigo)), ' | ') AS capitulos
       FROM public.usuarios u
       JOIN public.usuario_rol ur ON ur.id_usuario = u."idUsuario" AND ur.activo = true
       LEFT JOIN public.catalogo_rol cr ON cr.idrol = ur.id_rol
       LEFT JOIN public.capitulo c ON c.id_capitulo = ur.id_capitulo
       WHERE ($1::bigint IS NULL OR ur.id_capitulo = $1::bigint)
       GROUP BY u."idUsuario", u.nombre, u.apellidos, u.email, u.activo
       ORDER BY nombre`,
      [a.idCapitulo]);
    const ids = usuarios.rows.map(u => u.id);
    const hist = ids.length ? await query(
      `SELECT c.id_usuario::int AS id_usuario, c.tipo, c.version, c.ip, c.user_agent, c.firma,
              to_char(c.aceptado_en AT TIME ZONE 'America/Panama', 'YYYY-MM-DD HH24:MI') AS aceptado_en,
              to_char(c.revocado_en AT TIME ZONE 'America/Panama', 'YYYY-MM-DD HH24:MI') AS revocado_en,
              c.motivo_anulacion, TRIM(CONCAT(an.nombre, ' ', COALESCE(an.apellidos, ''))) AS anulado_por
       FROM public.consentimientos c
       LEFT JOIN public.usuarios an ON an."idUsuario" = c.anulado_por
       WHERE c.id_usuario = ANY($1::bigint[]) AND c.tipo IN ('privacidad', 'terminos')
       ORDER BY c.aceptado_en DESC`, [ids]) : { rows: [] };

    const filas = usuarios.rows.map(u => {
      const historial = hist.rows.filter(h => h.id_usuario === u.id);
      const validas = historial.filter(h => h.tipo === 'privacidad' && !h.revocado_en);
      const actual = validas.find(h => h.version === vigente) || null;
      const soloAviso = !actual ? validas.find(h => h.version === AVISO_VERSION) || null : null;
      const anterior = !actual && !soloAviso ? validas[0] || null : null;
      const estado = actual ? 'vigente' : soloAviso ? 'solo_aviso' : anterior ? 'anterior' : 'pendiente';
      return {
        id_usuario: u.id, nombre: u.nombre, email: u.email, activo: u.activo, capitulos: u.capitulos,
        estado, aceptacion: actual || soloAviso || anterior, historial
      };
    });
    const cuenta = (e) => filas.filter(f => f.estado === e).length;
    const capitulos = a.global
      ? (await query('SELECT id_capitulo::int AS id_capitulo, nombre_capitulo FROM public.capitulo ORDER BY nombre_capitulo')).rows
      : [];
    return res.status(200).json({
      version: vigente, terminos: terminos.version, global: a.global, id_capitulo: a.idCapitulo, capitulos,
      totales: { usuarios: filas.length, vigente: cuenta('vigente'), pendiente: cuenta('pendiente'), anterior: cuenta('anterior'), solo_aviso: cuenta('solo_aviso') },
      filas
    });
  } catch (error) { next(error); }
};

/**
 * POST /api/aceptaciones/pendiente { usuarioIds?: number[], todos?: true, capitulo?, password, motivo? }
 * Solo superadmin, con su contraseña. Anula (sin borrar) las aceptaciones vigentes:
 * al entrar, esos usuarios deberán aceptar y firmar de nuevo.
 */
export const pedirDeNuevo = async (req, res, next) => {
  try {
    if (!resolverScope(req).esGlobal) return res.status(403).json({ message: 'Solo el superadmin puede pedir de nuevo la aceptación.' });
    const b = req.body || {};
    const u = await query('SELECT password FROM public.usuarios WHERE "idUsuario" = $1', [req.userId]);
    if (!b.password || !u.rowCount || !(await bcrypt.compare(String(b.password), u.rows[0].password))) {
      return res.status(401).json({ message: 'La contraseña no es correcta.' });
    }
    const motivo = String(b.motivo || 'Se pidió aceptar de nuevo').replace(/\s+/g, ' ').trim().slice(0, 200);
    let ids;
    if (b.todos === true) {
      const idCapitulo = Number(b.capitulo) || null;
      const r = await query(
        `SELECT DISTINCT ur.id_usuario::int AS id FROM public.usuario_rol ur
         WHERE ur.activo = true AND ($1::bigint IS NULL OR ur.id_capitulo = $1::bigint)`, [idCapitulo]);
      ids = r.rows.map(x => x.id);
    } else {
      ids = Array.isArray(b.usuarioIds) ? [...new Set(b.usuarioIds.map(Number))].filter(n => Number.isInteger(n) && n > 0).slice(0, 5000) : [];
    }
    if (!ids.length) return res.status(400).json({ message: 'Elija al menos un usuario.' });
    const r = await query(
      `UPDATE public.consentimientos SET revocado_en = now(), anulado_por = $2, motivo_anulacion = $3
       WHERE id_usuario = ANY($1::bigint[]) AND tipo IN ('privacidad', 'terminos') AND revocado_en IS NULL
       RETURNING id_usuario`, [ids, req.userId, motivo]);
    // Que la exigencia se aplique ya, sin esperar a que venza la caché de sesiones
    cacheSesiones.clear();
    const usuarios = new Set(r.rows.map(x => x.id_usuario)).size;
    auditar(req, 'ACEPTACIONES_PENDIENTES', `Se pidió aceptar de nuevo a ${usuarios} usuario(s)${b.todos ? ' (todos' + (b.capitulo ? ' del capítulo #' + b.capitulo : '') + ')' : ''}: ${motivo}`);
    return res.status(200).json({ message: `Listo: ${usuarios} usuario(s) deberán aceptar y firmar de nuevo al entrar.`, usuarios });
  } catch (error) { next(error); }
};
