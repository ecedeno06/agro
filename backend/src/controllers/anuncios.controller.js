import bcrypt from 'bcrypt';
import { query } from '../db.js';
import { resolverScope, esRolGlobal } from '../security/scope.helper.js';
import { tienePermisoMenu } from '../security/permisos.helper.js';
import { registrarAuditoria } from '../security/auditoria.service.js';
import { moderarTexto, iaConfigurada, MENSAJE_RECHAZO, revisarLista, puntajesIA, UMBRAL_ACTUAL } from '../helpers/moderacion.helper.js';
import { NORMALES, OFENSIVAS } from '../helpers/moderacion-pruebas.js';
import { enSegundoPlano, notificarAnunciosPendientes, avisarAnuncios, crearNotificaciones, usuariosDelCapitulo } from '../notificaciones/notificaciones.service.js';

/**
 * Anuncios: banner (cinta) del dashboard. Reglas acordadas:
 *  - Crean asociados y staff con el permiso 'crear' del menú /anuncios.
 *  - Cada anuncio lo ve SOLO el capítulo de quien lo creó (nadie publica fuera).
 *  - Se publica directo; vence a los X días (1-30) o lo desactiva antes el
 *    creador, el administrador del capítulo o el superadmin.
 *  - Nadie más puede quitarlo de la cinta (no hay "ocultar para mí").
 */
export const TIPOS_ANUNCIO = ['info', 'aviso', 'urgente', 'celebracion', 'votacion'];
/** Opciones de una votación si quien la crea no escribe las suyas. */
const OPCIONES_VOTACION = ['Sí', 'No', 'Me abstengo'];
/** Quórum por defecto: % de usuarios del capítulo que deben votar para que la votación sea válida. */
const QUORUM_DEFECTO = 51;
const MAX_ACTIVOS_POR_USUARIO = 2;
/** Moderan anuncios (desactivar, registro de moderación y bloqueos): administración, tesorería y superadmin. */
const ROLES_MODERADORES = ['adm', 'admin', 'tes', 'superadmin'];
/** Jerarquía para bloquear: solo se bloquea a quien tiene un rango menor. Superadmin = 3. */
const RANGO_ROL = { tes: 1, adm: 2, admin: 2 };
/** Bloqueo automático: AUTO_RECHAZOS anuncios rechazados en AUTO_VENTANA_DIAS → AUTO_DIAS días sin publicar. */
const AUTO_RECHAZOS = 3;
const AUTO_VENTANA_DIAS = 7;
const AUTO_DIAS = 7;
const DURACIONES_BLOQUEO = { '7': 7, '30': 30, indefinido: null };

const auditar = (req, evento, descripcion) =>
  registrarAuditoria({ idUsuario: req.userId, evento, descripcion, ip: req.ip, userAgent: req.headers['user-agent'] }).catch(() => {});
const rol = (req) => String(req.userRol || '').trim().toLowerCase();
const esModerador = (req) => resolverScope(req).esGlobal || ROLES_MODERADORES.includes(rol(req));
const rangoSesion = (req) => (resolverScope(req).esGlobal ? 3 : RANGO_ROL[rol(req)] || 0);

/** Rango más alto del usuario en el capítulo (o en cualquiera si idCapitulo es null). */
async function rangoUsuario(idUsuario, idCapitulo) {
  const r = await query(
    `SELECT LOWER(cr.codigo) AS codigo, ur.id_capitulo
     FROM public.usuario_rol ur JOIN public.catalogo_rol cr ON cr.idrol = ur.id_rol
     WHERE ur.id_usuario = $1 AND ur.activo = true`, [idUsuario]);
  let n = 0;
  for (const x of r.rows) {
    if (esRolGlobal(x.codigo)) return 3;
    if (idCapitulo == null || Number(x.id_capitulo) === Number(idCapitulo)) n = Math.max(n, RANGO_ROL[x.codigo] || 0);
  }
  return n;
}

/** Bloqueo vigente del usuario para publicar en el capítulo (o null). */
async function bloqueoActivo(idUsuario, idCapitulo) {
  const r = await query(
    `SELECT id, motivo, automatico, hasta, to_char(hasta AT TIME ZONE 'America/Panama', 'DD/MM/YYYY HH24:MI') AS hasta_txt
     FROM public.anuncio_bloqueos
     WHERE id_usuario = $1 AND levantado_en IS NULL AND (hasta IS NULL OR hasta > now())
       AND (id_capitulo IS NULL OR id_capitulo IS NOT DISTINCT FROM $2::bigint)
     ORDER BY hasta DESC NULLS FIRST LIMIT 1`, [idUsuario, idCapitulo ?? null]);
  return r.rows[0] || null;
}
const textoBloqueo = (b) =>
  `Su permiso para publicar anuncios está suspendido ${b.hasta ? 'hasta el ' + b.hasta_txt : 'por tiempo indefinido'}. Motivo: ${b.motivo}`;

/**
 * Crea el bloqueo, desactiva los anuncios vigentes del usuario en ese alcance y
 * le avisa (campana + push). Devuelve la fila creada (con hasta_txt).
 */
async function crearBloqueo({ idUsuario, idCapitulo, motivo, dias, automatico = false, creadoPor = null }) {
  const r = await query(
    `INSERT INTO public.anuncio_bloqueos (id_usuario, id_capitulo, motivo, hasta, automatico, creado_por)
     VALUES ($1, $2, $3, CASE WHEN $4::int IS NULL THEN NULL ELSE now() + make_interval(days => $4::int) END, $5, $6)
     RETURNING id, hasta, to_char(hasta AT TIME ZONE 'America/Panama', 'DD/MM/YYYY HH24:MI') AS hasta_txt`,
    [idUsuario, idCapitulo ?? null, motivo, dias ?? null, automatico, creadoPor]);
  const b = { ...r.rows[0], motivo };
  const des = await query(
    `UPDATE public.anuncios SET desactivado_en = now(), desactivado_por = $3
     WHERE creado_por = $1 AND desactivado_en IS NULL AND fin > now() AND ($2::bigint IS NULL OR id_capitulo = $2::bigint)
     RETURNING id_capitulo`, [idUsuario, idCapitulo ?? null, creadoPor]);
  const capitulos = [...new Set(des.rows.map(x => x.id_capitulo))];
  enSegundoPlano(async () => {
    for (const c of capitulos) await avisarAnuncios(c);
    await crearNotificaciones([{
      idUsuario, tipo: 'anuncio', titulo: '🚫 No puede publicar anuncios',
      mensaje: `${b.hasta ? 'Hasta el ' + b.hasta_txt : 'Por tiempo indefinido'}. Motivo: ${motivo}`, enlace: '/dashboard/anuncios',
    }]);
  });
  return { ...b, desactivados: des.rowCount };
}

/**
 * Tras un rechazo: si el usuario ya acumula AUTO_RECHAZOS en AUTO_VENTANA_DIAS
 * (contando desde su último bloqueo), se le bloquea AUTO_DIAS días y se avisa a
 * la administración y tesorería del capítulo. Devuelve el texto para el usuario o null.
 */
async function bloqueoPorReincidencia(req) {
  if (rangoSesion(req) >= 3) return null;
  const idCapitulo = req.userCapituloId ?? null;
  if (await bloqueoActivo(req.userId, idCapitulo)) return null;
  const n = await query(
    `SELECT COUNT(*)::int AS n FROM public.moderacion_registros m
     WHERE m.id_usuario = $1 AND m.resultado = 'rechazado' AND m.id_capitulo IS NOT DISTINCT FROM $2::bigint
       AND m.creado_en > GREATEST(now() - make_interval(days => $3::int),
             COALESCE((SELECT MAX(b.creado_en) FROM public.anuncio_bloqueos b WHERE b.id_usuario = $1), '-infinity'::timestamptz))`,
    [req.userId, idCapitulo, AUTO_VENTANA_DIAS]);
  if (n.rows[0].n < AUTO_RECHAZOS) return null;
  const motivo = `Bloqueo automático: ${AUTO_RECHAZOS} anuncios rechazados por lenguaje ofensivo en ${AUTO_VENTANA_DIAS} días.`;
  await crearBloqueo({ idUsuario: req.userId, idCapitulo, motivo, dias: AUTO_DIAS, automatico: true });
  auditar(req, 'ANUNCIO_BLOQUEO', `Bloqueo automático de ${AUTO_DIAS} días (capítulo #${idCapitulo ?? '—'})`);
  enSegundoPlano(async () => {
    const u = await query('SELECT TRIM(CONCAT(nombre, \' \', COALESCE(apellidos, \'\'))) AS nombre FROM public.usuarios WHERE "idUsuario" = $1', [req.userId]);
    const mods = await usuariosDelCapitulo(idCapitulo, { roles: ['adm', 'admin', 'tes'], excluir: [req.userId] });
    await crearNotificaciones(mods.map(id => ({
      idUsuario: id, tipo: 'anuncio', titulo: '🛡️ Usuario bloqueado en anuncios',
      mensaje: `${u.rows[0]?.nombre || 'Un usuario'} quedó sin poder anunciar ${AUTO_DIAS} días: ${AUTO_RECHAZOS} anuncios rechazados por lenguaje ofensivo.`,
      enlace: '/dashboard/anuncios',
    })));
  });
  return `Por reincidir, su permiso para publicar anuncios quedó suspendido ${AUTO_DIAS} días.`;
}

async function puede(req, permiso) {
  if (resolverScope(req).esGlobal) return true;
  if (!req.userRolId) return false;
  const m = await query(`SELECT id FROM public.menus WHERE ruta = '/anuncios' ORDER BY id LIMIT 1`);
  if (!m.rowCount) return false;
  return tienePermisoMenu(req.userRolId, req.userId, m.rows[0].id, permiso);
}

const SELECT_ANUNCIO = `
  SELECT a.id, a.mensaje, a.tipo, a.enlace, a.creado_por, a.opciones, a.quorum, a.id_capitulo::int AS id_capitulo,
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
    const votos = await votosDe(r.rows, req.userId);
    const asociado = votos.size ? await esMiembroDe(req.userId, req.userCapituloId) : false;
    return res.status(200).json(r.rows.map(a => {
      const mio = Number(a.creado_por) === Number(req.userId);
      const v = votos.get(Number(a.id));
      return {
        ...a, puede_desactivar: moderador || mio, whatsapp_remitente: mio ? null : a.whatsapp_remitente,
        ...(v ? { ...v, puede_votar: asociado } : {})
      };
    }));
  } catch (error) { next(error); }
};

/**
 * Votan todos los del capítulo: cualquier rol activo en él (asociados, tesorería,
 * administración). Un solo voto por persona aunque tenga varios roles.
 */
async function esMiembroDe(idUsuario, idCapitulo) {
  if (idCapitulo == null) return false;
  const r = await query(
    'SELECT 1 FROM public.usuario_rol WHERE id_usuario = $1 AND id_capitulo = $2 AND activo = true LIMIT 1',
    [idUsuario, idCapitulo]);
  return r.rowCount > 0;
}

/**
 * Votaciones de la lista: conteo por opción, total y el voto del propio usuario
 * (voto secreto: nunca se devuelve quién votó qué). Map id_anuncio → datos.
 */
async function votosDe(anuncios, idUsuario) {
  const ids = anuncios.filter(a => a.tipo === 'votacion').map(a => Number(a.id));
  const res = new Map();
  if (!ids.length) return res;
  const capitulos = [...new Set(anuncios.filter(a => a.tipo === 'votacion' && a.id_capitulo != null).map(a => Number(a.id_capitulo)))];
  const [conteo, mios, miembros] = await Promise.all([
    query('SELECT id_anuncio::int AS id, opcion, COUNT(*)::int AS n FROM public.anuncio_votos WHERE id_anuncio = ANY($1::bigint[]) GROUP BY id_anuncio, opcion', [ids]),
    query('SELECT id_anuncio::int AS id, opcion FROM public.anuncio_votos WHERE id_anuncio = ANY($1::bigint[]) AND id_usuario = $2', [ids, idUsuario]),
    // Padrón: usuarios con algún rol activo en el capítulo (los mismos que pueden votar)
    query(`SELECT ur.id_capitulo::int AS id, COUNT(DISTINCT ur.id_usuario)::int AS n
           FROM public.usuario_rol ur JOIN public.usuarios u ON u."idUsuario" = ur.id_usuario
           WHERE ur.activo = true AND u.activo = true AND ur.id_capitulo = ANY($1::bigint[]) GROUP BY ur.id_capitulo`, [capitulos]),
  ]);
  for (const a of anuncios.filter(x => x.tipo === 'votacion')) {
    const opciones = Array.isArray(a.opciones) && a.opciones.length ? a.opciones : OPCIONES_VOTACION;
    const c = opciones.map((_, i) => conteo.rows.find(x => x.id === Number(a.id) && x.opcion === i)?.n || 0);
    const mio = mios.rows.find(x => x.id === Number(a.id));
    const total = c.reduce((s, n) => s + n, 0);
    const padron = miembros.rows.find(x => x.id === Number(a.id_capitulo))?.n || 0;
    const quorum = Number(a.quorum) || QUORUM_DEFECTO;
    // Votos necesarios: el entero que alcanza el % (51 % de 35 = 17,85 → 18)
    const necesarios = Math.ceil(padron * quorum / 100);
    res.set(Number(a.id), {
      opciones, conteo: c, total_votos: total, mi_voto: mio ? mio.opcion : null,
      miembros: padron, participacion: padron ? Math.round(total * 1000 / padron) / 10 : 0,
      quorum, votos_necesarios: necesarios, quorum_alcanzado: padron > 0 && total >= necesarios, faltan_votos: Math.max(0, necesarios - total)
    });
  }
  return res;
}

/**
 * POST /api/anuncios/:id/votar { opcion } — los usuarios del capítulo de la votación,
 * mientras esté vigente. Un voto por persona; puede cambiarlo mientras siga abierta.
 */
export const votarAnuncio = async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: 'Votación no válida.' });
    const a = (await query(
      `SELECT id, tipo, opciones, quorum, id_capitulo, desactivado_en IS NULL AND inicio <= now() AND fin > now() AS abierta
       FROM public.anuncios WHERE id = $1`, [id])).rows[0];
    if (!a || a.tipo !== 'votacion') return res.status(404).json({ message: 'La votación no existe.' });
    if (!a.abierta) return res.status(409).json({ message: 'La votación ya cerró.' });
    if (a.id_capitulo == null || String(a.id_capitulo) !== String(req.userCapituloId ?? '')) return res.status(403).json({ message: 'Esta votación es de otro capítulo.' });
    if (!(await esMiembroDe(req.userId, a.id_capitulo))) return res.status(403).json({ message: 'Solo los usuarios del capítulo pueden votar.' });
    const opciones = Array.isArray(a.opciones) && a.opciones.length ? a.opciones : OPCIONES_VOTACION;
    const opcion = Number(req.body?.opcion);
    if (!Number.isInteger(opcion) || opcion < 0 || opcion >= opciones.length) return res.status(400).json({ message: 'Elija una de las opciones.' });
    const previo = await query(
      `INSERT INTO public.anuncio_votos (id_anuncio, id_usuario, opcion) VALUES ($1, $2, $3)
       ON CONFLICT (id_anuncio, id_usuario) DO UPDATE SET opcion = EXCLUDED.opcion, votado_en = now()
       RETURNING (xmax::text <> '0') AS cambio`, [id, req.userId, opcion]);
    // Sin la opción elegida en la auditoría: el voto es secreto
    auditar(req, 'ANUNCIO_VOTO', `${previo.rows[0]?.cambio ? 'Cambió su voto' : 'Votó'} en la votación #${id}`);
    const v = (await votosDe([{ id, tipo: 'votacion', opciones, quorum: a.quorum, id_capitulo: a.id_capitulo }], req.userId)).get(id);
    return res.status(200).json({ message: `Su voto quedó registrado: «${opciones[opcion]}».`, ...v, puede_votar: true });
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
    const bloqueo = await bloqueoActivo(req.userId, req.userCapituloId);
    const votos = await votosDe(r.rows, req.userId);
    return res.status(200).json({
      anuncios: r.rows.map(a => ({ ...a, ...(votos.get(Number(a.id)) || {}) })),
      moderador,
      // Votaciones: las crean administración, tesorería y superadmin
      puedeVotacion: moderador,
      yo: Number(req.userId),
      // Bloqueado: no ve el formulario (la app tampoco muestra «Anunciar»)
      puedeCrear: !bloqueo && await puede(req, 'crear'),
      bloqueo: bloqueo ? { mensaje: textoBloqueo(bloqueo), hasta: bloqueo.hasta_txt || null, automatico: bloqueo.automatico } : null,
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
  let opciones = null;
  if (tipo === 'votacion') {
    // Sin opciones propias: Sí / No / Me abstengo
    const propias = Array.isArray(b.opciones) ? b.opciones.map(o => String(o || '').replace(/\s+/g, ' ').trim()).filter(Boolean) : [];
    opciones = propias.length ? propias : OPCIONES_VOTACION;
    if (opciones.length < 2 || opciones.length > 5) return { error: 'La votación debe tener de 2 a 5 opciones.' };
    if (opciones.some(o => o.length > 60)) return { error: 'Cada opción puede tener hasta 60 caracteres.' };
    if (new Set(opciones.map(o => o.toLowerCase())).size !== opciones.length) return { error: 'Hay opciones repetidas.' };
  }
  let quorum = null;
  if (tipo === 'votacion') {
    quorum = b.quorum == null || b.quorum === '' ? QUORUM_DEFECTO : Number(b.quorum);
    if (!Number.isInteger(quorum) || quorum < 1 || quorum > 100) return { error: 'El quórum debe ser un porcentaje entero de 1 a 100.' };
  }
  return { mensaje, tipo, enlace, opciones, quorum };
}

/** Guarda una línea del registro de moderación (rechazado o publicado sin revisión de la IA). */
function registrarModeracion(req, { accion, resultado, fuente = null, motivo = null, texto, idAnuncio = null }) {
  return query(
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
    await registrarModeracion(req, { accion, resultado: 'rechazado', fuente: m.fuente, motivo: m.motivo, texto: mensaje, idAnuncio });
    const auto = await bloqueoPorReincidencia(req).catch(e => { console.error('[moderacion] Bloqueo automático:', e.message); return null; });
    return { rechazo: auto ? `${MENSAJE_RECHAZO} ${auto}` : MENSAJE_RECHAZO, sinIA: false };
  }
  return { rechazo: null, sinIA: iaConfigurada() && !m.iaRevisada };
}

/**
 * GET /api/anuncios/moderacion — registro de moderación de los últimos 90 días.
 * Superadmin: todos los capítulos; administración: su capítulo. Los demás, no.
 */
export const getModeracion = async (req, res, next) => {
  try {
    if (!esModerador(req)) return res.status(403).json({ message: 'Solo la administración, la tesorería del capítulo y el superadmin ven el registro de moderación.' });
    await query("DELETE FROM public.moderacion_registros WHERE creado_en < now() - interval '90 days'");
    const global = resolverScope(req).esGlobal;
    const r = await query(
      `SELECT m.id, m.accion, m.resultado, m.fuente, m.motivo, m.texto, m.id_anuncio, m.id_usuario::int AS id_usuario, m.id_capitulo::int AS id_capitulo,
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
    const bloqueo = await bloqueoActivo(req.userId, req.userCapituloId);
    if (bloqueo) return res.status(403).json({ message: textoBloqueo(bloqueo), codigo: 'bloqueado' });
    const b = req.body || {};
    const v = validarContenido(b);
    if (v.error) return res.status(400).json({ message: v.error });
    const { mensaje, tipo, enlace, opciones, quorum } = v;
    if (tipo === 'votacion') {
      if (!esModerador(req)) return res.status(403).json({ message: 'Las votaciones las crean la administración, la tesorería del capítulo y el superadmin.' });
      if (req.userCapituloId == null) return res.status(400).json({ message: 'Entre con un capítulo para crear una votación: la votan los asociados de ese capítulo.' });
    }
    // Las opciones de la votación también pasan por la moderación
    const mod = await revisarModeracion(req, opciones ? `${mensaje} · ${opciones.join(' · ')}` : mensaje, 'crear');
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
      `INSERT INTO public.anuncios (id_capitulo, mensaje, tipo, enlace, inicio, fin, creado_por, rol_codigo, opciones, quorum)
       SELECT $1, $2, $3, $4, i.inicio, i.inicio + make_interval(mins => $5::int), $6, $7, $9::jsonb, $10::smallint
       FROM (SELECT CASE WHEN $8::timestamp IS NULL THEN now() ELSE $8::timestamp AT TIME ZONE 'America/Panama' END AS inicio) i
       RETURNING id, to_char(inicio AT TIME ZONE 'America/Panama', 'DD/MM/YYYY HH24:MI') AS inicio_txt,
                 to_char(fin AT TIME ZONE 'America/Panama', 'DD/MM/YYYY HH24:MI') AS fin_txt`,
      [req.userCapituloId ?? null, mensaje, tipo, enlace || null, minutos, req.userId, rol(req) || null, inicio, opciones ? JSON.stringify(opciones) : null, quorum]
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
    const a = (await query('SELECT id, creado_por, id_capitulo, mensaje, tipo, desactivado_en, fin <= now() AS vencido FROM public.anuncios WHERE id = $1', [id])).rows[0];
    if (!a) return res.status(404).json({ message: 'El anuncio no existe.' });
    if (Number(a.creado_por) !== Number(req.userId)) return res.status(403).json({ message: 'Solo quien creó el anuncio puede editarlo.' });
    if (a.desactivado_en || a.vencido) return res.status(409).json({ message: 'El anuncio ya no está vigente; no se puede editar.' });
    const bloqueo = await bloqueoActivo(req.userId, a.id_capitulo);
    if (bloqueo) return res.status(403).json({ message: textoBloqueo(bloqueo), codigo: 'bloqueado' });
    // Una votación sigue siendo votación (sus opciones y votos no se tocan); un anuncio no se vuelve votación
    const cuerpo = { ...(req.body || {}) };
    if (a.tipo === 'votacion') cuerpo.tipo = 'votacion';
    else if (cuerpo.tipo === 'votacion') return res.status(400).json({ message: 'Un anuncio no se puede convertir en votación: cree una votación nueva.' });
    const v = validarContenido(cuerpo);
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
    if (!esCreador && !moderaCapitulo) return res.status(403).json({ message: 'Solo quien creó el anuncio, la administración o la tesorería del capítulo pueden desactivarlo.' });
    if (a.desactivado_en) return res.status(200).json({ message: 'El anuncio ya estaba desactivado.' });
    // Se confirma con la contraseña de la sesión (403, no 401: no es que la sesión haya vencido)
    const clave = String(req.body?.password || '');
    const u = clave ? await query('SELECT password FROM public.usuarios WHERE "idUsuario" = $1', [req.userId]) : null;
    if (!clave || !u?.rowCount || !u.rows[0].password || !(await bcrypt.compare(clave, u.rows[0].password))) {
      auditar(req, 'ANUNCIO_DESACTIVAR_CLAVE', `Contraseña incorrecta al desactivar el anuncio #${id}`);
      return res.status(403).json({ message: 'La contraseña no es correcta. El anuncio sigue activo.' });
    }
    await query('UPDATE public.anuncios SET desactivado_en = now(), desactivado_por = $2 WHERE id = $1', [id, req.userId]);
    enSegundoPlano(() => avisarAnuncios(a.id_capitulo));
    auditar(req, 'ANUNCIO_DESACTIVADO', `Anuncio #${id}${esCreador ? '' : ' (moderación)'}`);
    return res.status(200).json({ message: 'Anuncio desactivado.' });
  } catch (error) { next(error); }
};

// ---------------------------------------------------------------------------
// Bloqueos para publicar anuncios (administración, tesorería y superadmin)
// ---------------------------------------------------------------------------

/** GET /api/anuncios/bloqueos — vigentes y de los últimos 90 días. Capítulo propio; superadmin, todos. */
export const getBloqueos = async (req, res, next) => {
  try {
    if (!esModerador(req)) return res.status(403).json({ message: 'Solo la administración, la tesorería del capítulo y el superadmin ven los bloqueos.' });
    const global = resolverScope(req).esGlobal;
    const cap = req.userCapituloId ?? null;
    const alcance = global ? 'TRUE' : `(b.id_capitulo IS NOT DISTINCT FROM $1::bigint OR (b.id_capitulo IS NULL AND EXISTS (
        SELECT 1 FROM public.usuario_rol ur WHERE ur.id_usuario = b.id_usuario AND ur.id_capitulo = $1::bigint AND ur.activo = true)))`;
    const r = await query(
      `SELECT b.id, b.id_usuario::int AS id_usuario, b.id_capitulo::int AS id_capitulo, b.motivo, b.automatico,
              to_char(b.creado_en AT TIME ZONE 'America/Panama', 'YYYY-MM-DD"T"HH24:MI') AS desde,
              to_char(b.hasta AT TIME ZONE 'America/Panama', 'YYYY-MM-DD"T"HH24:MI') AS hasta,
              to_char(b.levantado_en AT TIME ZONE 'America/Panama', 'YYYY-MM-DD"T"HH24:MI') AS levantado,
              CASE WHEN b.levantado_en IS NOT NULL THEN 'levantado' WHEN b.hasta IS NOT NULL AND b.hasta <= now() THEN 'vencido' ELSE 'vigente' END AS estado,
              TRIM(CONCAT(u.nombre, ' ', COALESCE(u.apellidos, ''))) AS usuario,
              TRIM(CONCAT(cb.nombre, ' ', COALESCE(cb.apellidos, ''))) AS bloqueado_por,
              TRIM(CONCAT(lv.nombre, ' ', COALESCE(lv.apellidos, ''))) AS levantado_por,
              c.nombre_capitulo AS capitulo
       FROM public.anuncio_bloqueos b
       LEFT JOIN public.usuarios u ON u."idUsuario" = b.id_usuario
       LEFT JOIN public.usuarios cb ON cb."idUsuario" = b.creado_por
       LEFT JOIN public.usuarios lv ON lv."idUsuario" = b.levantado_por
       LEFT JOIN public.capitulo c ON c.id_capitulo = b.id_capitulo
       WHERE ((b.levantado_en IS NULL AND (b.hasta IS NULL OR b.hasta > now())) OR b.creado_en > now() - interval '90 days')
         AND ${alcance}
       ORDER BY (b.levantado_en IS NULL AND (b.hasta IS NULL OR b.hasta > now())) DESC, b.creado_en DESC
       LIMIT 300`,
      global ? [] : [cap]
    );
    return res.status(200).json(r.rows.map(b => ({
      ...b,
      puede_levantar: b.estado === 'vigente' && (global || (b.id_capitulo != null && Number(b.id_capitulo) === Number(cap)))
    })));
  } catch (error) { next(error); }
};

/** GET /api/anuncios/bloqueos/usuarios?q= — usuarios que se pueden buscar para bloquear (su capítulo; superadmin, todos). */
export const buscarUsuariosBloqueo = async (req, res, next) => {
  try {
    if (!esModerador(req)) return res.status(403).json({ message: 'Solo la administración, la tesorería del capítulo y el superadmin pueden bloquear.' });
    const q = String(req.query.q || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (q.length < 2) return res.status(200).json([]);
    const global = resolverScope(req).esGlobal;
    const r = await query(
      `SELECT u."idUsuario"::int AS id_usuario, TRIM(CONCAT(u.nombre, ' ', COALESCE(u.apellidos, ''))) AS nombre,
              MIN(ur.id_capitulo)::int AS id_capitulo, STRING_AGG(DISTINCT c.nombre_capitulo, ', ') AS capitulos
       FROM public.usuarios u
       JOIN public.usuario_rol ur ON ur.id_usuario = u."idUsuario" AND ur.activo = true
       LEFT JOIN public.capitulo c ON c.id_capitulo = ur.id_capitulo
       WHERE u.activo = true AND u."idUsuario" <> $1
         AND TRANSLATE(LOWER(CONCAT(u.nombre, ' ', COALESCE(u.apellidos, ''))), 'áéíóúü', 'aeiouu') LIKE '%' || TRANSLATE(LOWER($2), 'áéíóúü', 'aeiouu') || '%'
         ${global ? '' : 'AND ur.id_capitulo = $3::bigint'}
       GROUP BY u."idUsuario", u.nombre, u.apellidos
       ORDER BY nombre
       LIMIT 15`,
      global ? [req.userId, q] : [req.userId, q, req.userCapituloId ?? null]
    );
    return res.status(200).json(r.rows);
  } catch (error) { next(error); }
};

/**
 * POST /api/anuncios/bloqueos { id_usuario, duracion: '7' | '30' | 'indefinido', motivo, id_capitulo?, todos? }
 * Administración y tesorería: en su capítulo. Superadmin: en un capítulo o en todos (todos: true).
 * Solo se bloquea a quien tiene menor rango (superadmin > administración > tesorería > resto).
 */
export const crearBloqueoAnuncios = async (req, res, next) => {
  try {
    if (!esModerador(req)) return res.status(403).json({ message: 'Solo la administración, la tesorería del capítulo y el superadmin pueden bloquear.' });
    const b = req.body || {};
    const idUsuario = Number(b.id_usuario);
    if (!Number.isInteger(idUsuario) || idUsuario <= 0) return res.status(400).json({ message: 'Usuario no válido.' });
    if (idUsuario === Number(req.userId)) return res.status(400).json({ message: 'No puede bloquearse a sí mismo.' });
    if (!Object.prototype.hasOwnProperty.call(DURACIONES_BLOQUEO, String(b.duracion))) return res.status(400).json({ message: 'Elija la duración: 7 días, 30 días o indefinido.' });
    const motivo = String(b.motivo || '').replace(/\s+/g, ' ').trim();
    if (motivo.length < 5 || motivo.length > 300) return res.status(400).json({ message: 'Escriba el motivo (de 5 a 300 caracteres).' });

    const global = resolverScope(req).esGlobal;
    const idCapitulo = global ? (b.todos ? null : (Number(b.id_capitulo) || req.userCapituloId || null)) : (req.userCapituloId ?? null);
    if (!global && idCapitulo == null) return res.status(400).json({ message: 'Su sesión no tiene capítulo.' });
    if (idCapitulo != null) {
      const miembro = await query(
        `SELECT 1 FROM public.usuario_rol WHERE id_usuario = $1 AND id_capitulo = $2 AND activo = true
         UNION ALL SELECT 1 FROM public.anuncios WHERE creado_por = $1 AND id_capitulo = $2
         UNION ALL SELECT 1 FROM public.moderacion_registros WHERE id_usuario = $1 AND id_capitulo = $2
         LIMIT 1`, [idUsuario, idCapitulo]);
      if (!miembro.rowCount) return res.status(404).json({ message: 'Ese usuario no pertenece al capítulo.' });
    }
    if (rangoSesion(req) <= await rangoUsuario(idUsuario, idCapitulo)) {
      return res.status(403).json({ message: 'No puede bloquear a alguien con un rol igual o superior al suyo.' });
    }
    const previo = await bloqueoActivo(idUsuario, idCapitulo);
    if (previo) return res.status(409).json({ message: `Ese usuario ya está bloqueado ${previo.hasta ? 'hasta el ' + previo.hasta_txt : 'por tiempo indefinido'}. Levante ese bloqueo para poner otro.` });

    const dias = DURACIONES_BLOQUEO[String(b.duracion)];
    const nuevo = await crearBloqueo({ idUsuario, idCapitulo, motivo, dias, creadoPor: req.userId });
    auditar(req, 'ANUNCIO_BLOQUEO', `Usuario #${idUsuario} sin anunciar ${dias ? dias + ' días' : 'indefinidamente'} en ${idCapitulo == null ? 'todos los capítulos' : 'capítulo #' + idCapitulo}: ${motivo}`);
    return res.status(201).json({
      message: `Usuario bloqueado ${nuevo.hasta ? 'hasta el ' + nuevo.hasta_txt : 'por tiempo indefinido'}.${nuevo.desactivados ? ` Se desactivaron ${nuevo.desactivados} anuncio(s) suyos.` : ''}`,
      id: nuevo.id
    });
  } catch (error) { next(error); }
};

/** POST /api/anuncios/bloqueos/:id/levantar — quien modera ese capítulo; los de todos los capítulos, solo el superadmin. */
export const levantarBloqueoAnuncios = async (req, res, next) => {
  try {
    if (!esModerador(req)) return res.status(403).json({ message: 'Solo la administración, la tesorería del capítulo y el superadmin pueden levantar bloqueos.' });
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: 'Bloqueo no válido.' });
    const b = (await query('SELECT id, id_usuario, id_capitulo, levantado_en FROM public.anuncio_bloqueos WHERE id = $1', [id])).rows[0];
    if (!b) return res.status(404).json({ message: 'El bloqueo no existe.' });
    const global = resolverScope(req).esGlobal;
    if (!global && (b.id_capitulo == null || Number(b.id_capitulo) !== Number(req.userCapituloId))) {
      return res.status(403).json({ message: b.id_capitulo == null ? 'Ese bloqueo es de todos los capítulos: solo el superadmin lo levanta.' : 'Ese bloqueo es de otro capítulo.' });
    }
    if (b.levantado_en) return res.status(200).json({ message: 'El bloqueo ya estaba levantado.' });
    await query('UPDATE public.anuncio_bloqueos SET levantado_en = now(), levantado_por = $2 WHERE id = $1', [id, req.userId]);
    enSegundoPlano(() => crearNotificaciones([{
      idUsuario: Number(b.id_usuario), tipo: 'anuncio', titulo: '✅ Ya puede publicar anuncios',
      mensaje: 'Se levantó el bloqueo: puede volver a publicar en la cinta. Recuerde usar un lenguaje respetuoso.', enlace: '/dashboard/anuncios',
    }]));
    auditar(req, 'ANUNCIO_BLOQUEO_LEVANTADO', `Bloqueo #${id} del usuario #${b.id_usuario}`);
    return res.status(200).json({ message: 'Bloqueo levantado: el usuario ya puede publicar.' });
  } catch (error) { next(error); }
};
