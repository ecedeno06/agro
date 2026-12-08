import { query } from '../db.js';
import { resolverScope } from '../security/scope.helper.js';
import { tienePermisoMenu } from '../security/permisos.helper.js';
import { registrarAuditoria } from '../security/auditoria.service.js';
import { moderarTexto, MENSAJE_RECHAZO } from '../helpers/moderacion.helper.js';
import { enSegundoPlano, notificarAnunciosPendientes, avisarAnuncios } from '../notificaciones/notificaciones.service.js';

/**
 * Anuncios: banner (cinta) del dashboard. Reglas acordadas:
 *  - Crean asociados y staff con el permiso 'crear' del menú /anuncios.
 *  - Cada anuncio lo ve SOLO el capítulo de quien lo creó (nadie publica fuera).
 *  - Se publica directo; vence a los X días (1-30) o lo desactiva antes el
 *    creador, el administrador del capítulo o el superadmin.
 *  - Nadie más puede quitarlo de la cinta (no hay "ocultar para mí").
 */
export const TIPOS_ANUNCIO = ['info', 'aviso', 'urgente', 'celebracion'];
const MAX_ACTIVOS_POR_USUARIO = 2;
const ROLES_MODERADORES = ['adm', 'admin', 'superadmin'];

const auditar = (req, evento, descripcion) =>
  registrarAuditoria({ idUsuario: req.userId, evento, descripcion, ip: req.ip, userAgent: req.headers['user-agent'] }).catch(() => {});
const rol = (req) => String(req.userRol || '').trim().toLowerCase();
const esModerador = (req) => ROLES_MODERADORES.includes(rol(req));

async function puede(req, permiso) {
  if (resolverScope(req).esGlobal) return true;
  if (!req.userRolId) return false;
  const m = await query(`SELECT id FROM public.menus WHERE ruta = '/anuncios' ORDER BY id LIMIT 1`);
  if (!m.rowCount) return false;
  return tienePermisoMenu(req.userRolId, req.userId, m.rows[0].id, permiso);
}

const SELECT_ANUNCIO = `
  SELECT a.id, a.mensaje, a.tipo, a.enlace, a.creado_por,
         to_char(a.inicio AT TIME ZONE 'America/Panama', 'YYYY-MM-DD"T"HH24:MI') AS inicio,
         to_char(a.fin AT TIME ZONE 'America/Panama', 'YYYY-MM-DD"T"HH24:MI') AS fin,
         a.creado_en, a.desactivado_en, a.editado_en,
         TRIM(CONCAT(u.nombre, ' ', COALESCE(u.apellidos, ''))) AS remitente,
         COALESCE(cr.descripcion, a.rol_codigo) AS rol_remitente,
         CASE WHEN u.telefono_whatsapp THEN NULLIF(TRIM(u.telefono), '') END AS whatsapp_remitente,
         NULLIF(TRIM(u.telefono), '') AS telefono_remitente,
         TRIM(CONCAT(ud.nombre, ' ', COALESCE(ud.apellidos, ''))) AS desactivado_por_nombre,
         CASE WHEN a.desactivado_en IS NOT NULL THEN 'desactivado'
              WHEN a.fin <= now() THEN 'vencido'
              WHEN a.inicio > now() THEN 'programado'
              ELSE 'activo' END AS estado
  FROM public.anuncios a
  LEFT JOIN public.usuarios u ON u."idUsuario" = a.creado_por
  LEFT JOIN public.usuarios ud ON ud."idUsuario" = a.desactivado_por
  LEFT JOIN LATERAL (SELECT descripcion FROM public.catalogo_rol WHERE LOWER(codigo) = LOWER(a.rol_codigo) LIMIT 1) cr ON true`;

/** GET /api/anuncios/activos — los de la cinta: capítulo de la sesión y vigentes. puede_desactivar: creador o administración. */
export const getActivos = async (req, res, next) => {
  try {
    const r = await query(
      `${SELECT_ANUNCIO}
       WHERE a.id_capitulo IS NOT DISTINCT FROM $1 AND a.desactivado_en IS NULL AND a.inicio <= now() AND a.fin > now()
       ORDER BY CASE a.tipo WHEN 'urgente' THEN 0 WHEN 'aviso' THEN 1 ELSE 2 END, a.inicio DESC
       LIMIT 30`,
      [req.userCapituloId ?? null]
    );
    const moderador = esModerador(req);
    return res.status(200).json(r.rows.map(a => {
      const mio = Number(a.creado_por) === Number(req.userId);
      return { ...a, puede_desactivar: moderador || mio, whatsapp_remitente: mio ? null : a.whatsapp_remitente };
    }));
  } catch (error) { next(error); }
};

/** GET /api/anuncios — mis anuncios; administración ve además todos los de su capítulo (moderación). */
export const getAnuncios = async (req, res, next) => {
  try {
    if (!(await puede(req, 'ver'))) return res.status(403).json({ message: 'Su rol no tiene acceso a Anuncios. Se asigna en Roles y Permisos.' });
    const moderador = esModerador(req);
    const r = await query(
      `${SELECT_ANUNCIO}
       WHERE (a.creado_por = $1 ${moderador ? 'OR a.id_capitulo IS NOT DISTINCT FROM $2' : ''})
         AND a.creado_en > now() - interval '180 days'
       ORDER BY a.creado_en DESC
       LIMIT 300`,
      moderador ? [req.userId, req.userCapituloId ?? null] : [req.userId]
    );
    return res.status(200).json({
      anuncios: r.rows,
      moderador,
      yo: Number(req.userId),
      puedeCrear: await puede(req, 'crear'),
      maxActivos: MAX_ACTIVOS_POR_USUARIO
    });
  } catch (error) { next(error); }
};

/** Valida mensaje, tipo y enlace. Devuelve { error } o { mensaje, tipo, enlace }. */
function validarContenido(b) {
  const mensaje = String(b.mensaje || '').replace(/\s+/g, ' ').trim();
  if (mensaje.length < 5 || mensaje.length > 200) return { error: 'El mensaje debe tener entre 5 y 200 caracteres.' };
  const tipo = TIPOS_ANUNCIO.includes(b.tipo) ? b.tipo : 'info';
  const enlace = String(b.enlace || '').trim();
  if (enlace && (!/^https?:\/\/[^\s]+$/i.test(enlace) || enlace.length > 300)) return { error: 'El enlace debe empezar con http:// o https:// (máximo 300 caracteres).' };
  return { mensaje, tipo, enlace };
}

/**
 * Moderación del texto antes de guardar: lista local + OpenAI (ver moderacion.helper.js).
 * Devuelve el mensaje de rechazo o null si se puede guardar. Si la IA no respondió, se publica igual.
 */
async function rechazoModeracion(req, mensaje, accion) {
  const m = await moderarTexto(mensaje);
  if (m.permitido) return null;
  auditar(req, 'ANUNCIO_RECHAZADO', `${accion} rechazado por ${m.fuente === 'lista' ? 'la lista de palabras' : 'la IA'} (${m.motivo}): ${mensaje.slice(0, 80)}`);
  return MENSAJE_RECHAZO;
}

/** Unidades de duración: minutos, horas o días (total entre 5 minutos y 30 días). */
const UNIDADES = { minutos: 1, horas: 60, dias: 1440 };
const DURACION_MIN = 5;
const DURACION_MAX = 30 * 1440;
const INICIO_RE = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}):(\d{2}))?$/;

/** Texto legible de una duración en minutos: "30 minutos", "2 horas", "7 días", "1 día y 6 horas". */
function textoDuracion(min) {
  const d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60), m = min % 60;
  const p = (n, uno, varios) => (n ? `${n} ${n === 1 ? uno : varios}` : '');
  return [p(d, 'día', 'días'), p(h, 'hora', 'horas'), p(m, 'minuto', 'minutos')].filter(Boolean).join(' y ').replace(/ y (?=.* y )/, ', ');
}

/**
 * POST /api/anuncios { mensaje, tipo, enlace?, duracion: { cantidad, unidad }, inicio? }
 *  - duracion: cantidad entera + unidad (minutos | horas | dias); total de 5 minutos a 30 días.
 *    Compatibilidad: apps anteriores envían { dias } (1-30).
 *  - inicio: "YYYY-MM-DDTHH:MM" o "YYYY-MM-DD" (00:00) en hora de Panamá; si ya pasó, empieza ahora. Hasta 60 días adelante.
 */
export const crearAnuncio = async (req, res, next) => {
  try {
    if (!(await puede(req, 'crear'))) return res.status(403).json({ message: 'Su rol no tiene permiso para crear anuncios.' });
    const b = req.body || {};
    const v = validarContenido(b);
    if (v.error) return res.status(400).json({ message: v.error });
    const { mensaje, tipo, enlace } = v;
    const rechazo = await rechazoModeracion(req, mensaje, 'Anuncio nuevo');
    if (rechazo) return res.status(422).json({ message: rechazo, codigo: 'contenido_inadecuado' });

    let minutos;
    if (b.duracion && typeof b.duracion === 'object') {
      const cantidad = Number(b.duracion.cantidad);
      const factor = UNIDADES[b.duracion.unidad];
      if (!factor || !Number.isInteger(cantidad) || cantidad < 1) return res.status(400).json({ message: 'Indique la duración: un número entero de minutos, horas o días.' });
      minutos = cantidad * factor;
    } else {
      const dias = Number(b.dias);
      if (!Number.isInteger(dias) || dias < 1 || dias > 30) return res.status(400).json({ message: 'La duración debe ser de 1 a 30 días.' });
      minutos = dias * 1440;
    }
    if (minutos < DURACION_MIN || minutos > DURACION_MAX) return res.status(400).json({ message: 'La duración debe ser de 5 minutos a 30 días.' });

    let inicio = null; // 'YYYY-MM-DD HH:MM' en hora de Panamá
    const mi = INICIO_RE.exec(String(b.inicio || ''));
    if (mi) {
      const hh = mi[2] ?? '00', mm = mi[3] ?? '00';
      if (Number(hh) > 23 || Number(mm) > 59) return res.status(400).json({ message: 'La hora de inicio no es válida.' });
      inicio = `${mi[1]} ${hh}:${mm}`;
      const ahoraPa = new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 16).replace('T', ' '); // Panamá (UTC-5)
      const max = new Date(Date.now() - 5 * 3600000 + 60 * 86400000).toISOString().slice(0, 16).replace('T', ' ');
      if (inicio.slice(0, 10) < ahoraPa.slice(0, 10) || inicio > max) return res.status(400).json({ message: 'El inicio debe ser hoy o dentro de los próximos 60 días.' });
      if (inicio <= ahoraPa) inicio = null; // ya pasó: empieza ahora
    }
    const vigentes = await query(
      'SELECT COUNT(*)::int AS n FROM public.anuncios WHERE creado_por = $1 AND desactivado_en IS NULL AND fin > now()', [req.userId]);
    if (vigentes.rows[0].n >= MAX_ACTIVOS_POR_USUARIO) {
      return res.status(409).json({ message: `Ya tiene ${MAX_ACTIVOS_POR_USUARIO} anuncios vigentes o programados. Desactive uno para publicar otro.` });
    }
    const r = await query(
      `INSERT INTO public.anuncios (id_capitulo, mensaje, tipo, enlace, inicio, fin, creado_por, rol_codigo)
       SELECT $1, $2, $3, $4, i.inicio, i.inicio + make_interval(mins => $5::int), $6, $7
       FROM (SELECT CASE WHEN $8::timestamp IS NULL THEN now() ELSE $8::timestamp AT TIME ZONE 'America/Panama' END AS inicio) i
       RETURNING id, to_char(inicio AT TIME ZONE 'America/Panama', 'DD/MM/YYYY HH24:MI') AS inicio_txt,
                 to_char(fin AT TIME ZONE 'America/Panama', 'DD/MM/YYYY HH24:MI') AS fin_txt`,
      [req.userCapituloId ?? null, mensaje, tipo, enlace || null, minutos, req.userId, rol(req) || null, inicio]
    );
    const a = r.rows[0];
    enSegundoPlano(notificarAnunciosPendientes);
    auditar(req, 'ANUNCIO_CREADO', `Anuncio #${a.id} (${tipo}, ${textoDuracion(minutos)}${inicio ? ', desde ' + a.inicio_txt : ''}): ${mensaje.slice(0, 80)}`);
    return res.status(201).json({
      message: inicio ? `Anuncio programado para el ${a.inicio_txt} (hasta el ${a.fin_txt}).` : `Anuncio publicado por ${textoDuracion(minutos)} (hasta el ${a.fin_txt}).`,
      id: a.id
    });
  } catch (error) { next(error); }
};

/** PUT /api/anuncios/:id { mensaje, tipo, enlace? } — solo el creador, mientras esté activo o programado. */
export const editarAnuncio = async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: 'Anuncio no válido.' });
    const a = (await query('SELECT id, creado_por, id_capitulo, mensaje, desactivado_en, fin <= now() AS vencido FROM public.anuncios WHERE id = $1', [id])).rows[0];
    if (!a) return res.status(404).json({ message: 'El anuncio no existe.' });
    if (Number(a.creado_por) !== Number(req.userId)) return res.status(403).json({ message: 'Solo quien creó el anuncio puede editarlo.' });
    if (a.desactivado_en || a.vencido) return res.status(409).json({ message: 'El anuncio ya no está vigente; no se puede editar.' });
    const v = validarContenido(req.body || {});
    if (v.error) return res.status(400).json({ message: v.error });
    const rechazo = await rechazoModeracion(req, v.mensaje, `Edición del anuncio #${id}`);
    if (rechazo) return res.status(422).json({ message: rechazo, codigo: 'contenido_inadecuado' });
    await query('UPDATE public.anuncios SET mensaje = $2, tipo = $3, enlace = $4, editado_en = now() WHERE id = $1', [id, v.mensaje, v.tipo, v.enlace || null]);
    enSegundoPlano(() => avisarAnuncios(a.id_capitulo));
    auditar(req, 'ANUNCIO_EDITADO', `Anuncio #${id}. Antes: ${String(a.mensaje).slice(0, 80)} | Ahora: ${v.mensaje.slice(0, 80)}`);
    return res.status(200).json({ message: 'Anuncio actualizado.' });
  } catch (error) { next(error); }
};

/** POST /api/anuncios/:id/desactivar — creador, administrador del capítulo o superadmin. */
export const desactivarAnuncio = async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: 'Anuncio no válido.' });
    const a = (await query('SELECT id, creado_por, id_capitulo, desactivado_en FROM public.anuncios WHERE id = $1', [id])).rows[0];
    if (!a) return res.status(404).json({ message: 'El anuncio no existe.' });
    const { esGlobal } = resolverScope(req);
    const esCreador = Number(a.creado_por) === Number(req.userId);
    const moderaCapitulo = esModerador(req) && (esGlobal || String(a.id_capitulo ?? '') === String(req.userCapituloId ?? ''));
    if (!esCreador && !moderaCapitulo) return res.status(403).json({ message: 'Solo quien creó el anuncio o la administración del capítulo pueden desactivarlo.' });
    if (a.desactivado_en) return res.status(200).json({ message: 'El anuncio ya estaba desactivado.' });
    await query('UPDATE public.anuncios SET desactivado_en = now(), desactivado_por = $2 WHERE id = $1', [id, req.userId]);
    enSegundoPlano(() => avisarAnuncios(a.id_capitulo));
    auditar(req, 'ANUNCIO_DESACTIVADO', `Anuncio #${id}${esCreador ? '' : ' (moderación)'}`);
    return res.status(200).json({ message: 'Anuncio desactivado.' });
  } catch (error) { next(error); }
};
