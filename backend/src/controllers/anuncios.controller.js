import { query } from '../db.js';
import { resolverScope } from '../security/scope.helper.js';
import { tienePermisoMenu } from '../security/permisos.helper.js';
import { registrarAuditoria } from '../security/auditoria.service.js';
import { moderarTexto, iaConfigurada, MENSAJE_RECHAZO, revisarLista, puntajesIA, UMBRAL_ACTUAL } from '../helpers/moderacion.helper.js';
import { NORMALES, OFENSIVAS } from '../helpers/moderacion-pruebas.js';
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

/** Guarda una línea del registro de moderación (rechazado o publicado sin revisión de la IA). */
function registrarModeracion(req, { accion, resultado, fuente = null, motivo = null, texto, idAnuncio = null }) {
  query(
    `INSERT INTO public.moderacion_registros (accion, resultado, fuente, motivo, texto, id_usuario, id_capitulo, id_anuncio)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [accion, resultado, fuente, motivo, texto, req.userId, req.userCapituloId ?? null, idAnuncio]
  ).catch(e => console.error('[moderacion] No se pudo registrar:', e.message));
}

/**
 * Moderación del texto antes de guardar: lista local + OpenAI (ver moderacion.helper.js).
 * Devuelve { rechazo } con el mensaje si no se puede guardar, y sinIA = true si la IA
 * está configurada pero no respondió (se publica igual y se deja constancia después).
 */
async function revisarModeracion(req, mensaje, accion, idAnuncio = null) {
  const m = await moderarTexto(mensaje);
  if (!m.permitido) {
    auditar(req, 'ANUNCIO_RECHAZADO', `${accion === 'crear' ? 'Anuncio nuevo' : 'Edición del anuncio #' + idAnuncio} rechazado por ${m.fuente === 'lista' ? 'la lista de palabras' : 'la IA'} (${m.motivo}): ${mensaje.slice(0, 80)}`);
    registrarModeracion(req, { accion, resultado: 'rechazado', fuente: m.fuente, motivo: m.motivo, texto: mensaje, idAnuncio });
    return { rechazo: MENSAJE_RECHAZO, sinIA: false };
  }
  return { rechazo: null, sinIA: iaConfigurada() && !m.iaRevisada };
}

/**
 * GET /api/anuncios/moderacion — registro de moderación de los últimos 90 días.
 * Superadmin: todos los capítulos; administración: su capítulo. Los demás, no.
 */
export const getModeracion = async (req, res, next) => {
  try {
    if (!esModerador(req)) return res.status(403).json({ message: 'Solo la administración del capítulo y el superadmin ven el registro de moderación.' });
    await query("DELETE FROM public.moderacion_registros WHERE creado_en < now() - interval '90 days'");
    const global = resolverScope(req).esGlobal;
    const r = await query(
      `SELECT m.id, m.accion, m.resultado, m.fuente, m.motivo, m.texto, m.id_anuncio,
              to_char(m.creado_en AT TIME ZONE 'America/Panama', 'YYYY-MM-DD"T"HH24:MI') AS fecha,
              TRIM(CONCAT(u.nombre, ' ', COALESCE(u.apellidos, ''))) AS usuario, c.nombre_capitulo AS capitulo
       FROM public.moderacion_registros m
       LEFT JOIN public.usuarios u ON u."idUsuario" = m.id_usuario
       LEFT JOIN public.capitulo c ON c.id_capitulo = m.id_capitulo
       WHERE ${global ? 'TRUE' : 'm.id_capitulo IS NOT DISTINCT FROM $1'}
       ORDER BY m.creado_en DESC
       LIMIT 500`,
      global ? [] : [req.userCapituloId ?? null]
    );
    return res.status(200).json({ registros: r.rows, global, iaConfigurada: iaConfigurada() });
  } catch (error) { next(error); }
};

/**
 * POST /api/anuncios/moderacion/prueba — solo superadmin. Corre el banco de frases
 * (normales del campo y ofensivas) por la lista y por OpenAI con la llave del
 * servidor, en una sola consulta, y devuelve el resultado con el umbral actual
 * y cuántos aciertos y errores habría con otros umbrales.
 */
export const probarModeracion = async (req, res, next) => {
  try {
    if (!resolverScope(req).esGlobal) return res.status(403).json({ message: 'Solo el superadmin puede correr la prueba de la IA.' });
    const frases = [...NORMALES.map(t => ({ grupo: 'normal', texto: t })), ...OFENSIVAS.map(t => ({ grupo: 'ofensiva', texto: t }))];
    let ia;
    try { ia = await puntajesIA(frases.map(f => f.texto)); }
    catch (e) { return res.status(502).json({ message: e.message }); }
    const filas = frases.map((f, i) => {
      const lista = revisarLista(f.texto);
      const r = ia[i] || { flagged: false, marcadas: [], categoria: null, maximo: 0 };
      const bloqueadaIA = r.flagged || r.maximo >= UMBRAL_ACTUAL;
      return { ...f, lista, ...r, bloqueada: !!lista || bloqueadaIA, correcta: (f.grupo === 'ofensiva') === (!!lista || bloqueadaIA) };
    });
    const umbrales = [0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8].map(u => ({
      umbral: u,
      normalesBloqueadas: filas.filter(f => f.grupo === 'normal' && (f.lista || f.flagged || f.maximo >= u)).length,
      ofensivasQuePasan: filas.filter(f => f.grupo === 'ofensiva' && !(f.lista || f.flagged || f.maximo >= u)).length,
    }));
    auditar(req, 'MODERACION_PRUEBA', `Prueba de la IA: ${filas.filter(f => f.correcta).length}/${filas.length} correctas con umbral ${UMBRAL_ACTUAL}`);
    return res.status(200).json({ umbral: UMBRAL_ACTUAL, filas, umbrales });
  } catch (error) { next(error); }
};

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
    const mod = await revisarModeracion(req, mensaje, 'crear');
    if (mod.rechazo) return res.status(422).json({ message: mod.rechazo, codigo: 'contenido_inadecuado' });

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
    if (mod.sinIA) registrarModeracion(req, { accion: 'crear', resultado: 'sin_ia', texto: mensaje, idAnuncio: a.id });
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
    const mod = await revisarModeracion(req, v.mensaje, 'editar', id);
    if (mod.rechazo) return res.status(422).json({ message: mod.rechazo, codigo: 'contenido_inadecuado' });
    await query('UPDATE public.anuncios SET mensaje = $2, tipo = $3, enlace = $4, editado_en = now() WHERE id = $1', [id, v.mensaje, v.tipo, v.enlace || null]);
    if (mod.sinIA) registrarModeracion(req, { accion: 'editar', resultado: 'sin_ia', texto: v.mensaje, idAnuncio: id });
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
