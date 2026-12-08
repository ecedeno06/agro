import { query } from '../db.js';
import { resolverScope, esRolGlobal } from '../security/scope.helper.js';
import { registrarAuditoria } from '../security/auditoria.service.js';
import { calcularEstadoCuenta, hoyIso } from '../helpers/cuotas.engine.js';
import { crearNotificaciones, usuariosDelCapitulo, enSegundoPlano } from '../notificaciones/notificaciones.service.js';

/** Avisos de cuotas (campana + push). Sin montos: el detalle se ve en la app con sesión. */
const AVISO_PAGO = {
  aprobado: { titulo: '✅ Pago de cuota aprobado', mensaje: 'Tesorería aprobó su pago. Ya está aplicado a sus cuotas y su recibo está en Mis Cuotas.' },
  aprobado_corregido: { titulo: '✅ Pago de cuota aprobado', mensaje: 'Tesorería aprobó su pago con el monto corregido según el comprobante. Ya está aplicado y su recibo está en Mis Cuotas.' },
  rechazado: { titulo: '❌ Pago de cuota rechazado', mensaje: 'Tesorería rechazó su pago. Vea el motivo en Mis Cuotas.' },
  anulado: { titulo: '🚫 Pago de cuota anulado', mensaje: 'Tesorería anuló un pago suyo. Vea el motivo en Mis Cuotas.' },
  registrado: { titulo: '💳 Pago de cuota registrado', mensaje: 'Tesorería registró un pago a su nombre. Ya está aplicado a sus cuotas y su recibo está en Mis Cuotas.' },
};
function avisarAlAsociado(idUsuario, clave) {
  const a = AVISO_PAGO[clave];
  if (a) enSegundoPlano(() => crearNotificaciones([{ idUsuario, tipo: 'cuota', titulo: a.titulo, mensaje: a.mensaje, enlace: '/dashboard/mis-cuotas' }]));
}

/**
 * Cuotas de asociados (v2): pagos como abonos que se reparten entre meses,
 * pagos parciales y por adelantado, cargo por mora y verificación del tesorero.
 *
 *  /api/mis-cuotas  → el asociado (su estado de cuenta y sus pagos)
 *  /api/tesoreria   → tesorero del capítulo o superadmin
 */

export const METODOS = ['transferencia', 'ach', 'yappy', 'deposito', 'efectivo', 'cheque', 'otro'];
const METODOS_SIN_COMPROBANTE = ['efectivo'];
const MAX_COMPROBANTE = 4 * 1024 * 1024; // ~3 MB de archivo en base64
const TIPOS_COMPROBANTE = /^data:(image\/(png|jpe?g|webp|gif)|application\/pdf);base64,/i;

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const entero = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

const auditar = (req, evento, descripcion) =>
  registrarAuditoria({
    idUsuario: req.userId,
    evento,
    descripcion,
    ip: req.ip,
    userAgent: req.headers['user-agent']
  }).catch(() => {});

const esTesorero = (req) => String(req.userRol || '').trim().toLowerCase() === 'tes';

/**
 * Avisa de un pago por verificar a los tesoreros del capítulo. Si el capítulo
 * no tiene tesorero, avisa a su administración para que asigne uno (la
 * administración no entra a Tesorería; el superadmin sí puede verificarlo).
 */
async function avisarPagoPorVerificar(idCapitulo, idAsociado) {
  const n = await query('SELECT TRIM(CONCAT(nombre, \' \', COALESCE(apellidos, \'\'))) AS nombre FROM public.usuarios WHERE "idUsuario" = $1', [idAsociado]);
  const quien = n.rows[0]?.nombre || 'Un asociado';
  const tesoreros = await usuariosDelCapitulo(idCapitulo, { roles: ['tes'], excluir: [idAsociado] });
  if (tesoreros.length) {
    await crearNotificaciones(tesoreros.map((id) => ({
      idUsuario: id, tipo: 'cuota', titulo: '💳 Pago de cuota por verificar',
      mensaje: `${quien} reportó un pago. Revíselo en Tesorería.`, enlace: '/dashboard/tesoreria',
    })));
    return;
  }
  const admins = await usuariosDelCapitulo(idCapitulo, { roles: ['adm', 'admin'], excluir: [idAsociado] });
  await crearNotificaciones(admins.map((id) => ({
    idUsuario: id, tipo: 'cuota', titulo: '💳 Pago de cuota sin tesorero',
    mensaje: `${quien} reportó un pago, pero el capítulo no tiene tesorero. Asígnele a alguien el rol de tesorería para que lo verifique.`,
    enlace: '/dashboard/usuarios',
  })));
}

// ---------------------------------------------------------------------------
// Datos base
// ---------------------------------------------------------------------------

/** Fecha desde la que el usuario es asociado en el capítulo (o null). */
async function inicioAsociado(idUsuario, idCapitulo) {
  const r = await query(
    `SELECT to_char(MIN(ur.fecha_creacion), 'YYYY-MM-DD') AS inicio
     FROM public.usuario_rol ur
     JOIN public.catalogo_rol cr ON cr.idrol = ur.id_rol
     WHERE ur.id_usuario = $1 AND ur.id_capitulo = $2 AND ur.activo = true
       AND LOWER(cr.codigo) IN ('aso', 'asociado')`,
    [idUsuario, idCapitulo]
  );
  return r.rows[0]?.inicio || null;
}

async function configsCapitulo(idCapitulo) {
  const r = await query(
    `SELECT id, to_char(vigente_desde, 'YYYY-MM-DD') AS vigente_desde, monto_mensual::float AS monto_mensual,
            dia_vencimiento, mora_tipo, mora_valor::float AS mora_valor, dias_gracia, anios_visibles,
            to_char(creado_en, 'YYYY-MM-DD') AS creado_en
     FROM public.cuota_config WHERE id_capitulo = $1 ORDER BY vigente_desde`,
    [idCapitulo]
  );
  return r.rows;
}

const SELECT_PAGOS = `
  SELECT p.id_pago, p.id_usuario, p.id_capitulo, p.monto::float AS monto,
         to_char(p.fecha_pago, 'YYYY-MM-DD') AS fecha_pago, p.metodo, p.referencia, p.canal, p.estado,
         p.motivo_rechazo, p.observaciones, p.creado_en, p.revisado_en, p.monto_reportado::float AS monto_reportado,
         (p.comprobante IS NOT NULL) AS tiene_comprobante, p.comprobante_tipo,
         (p.recibo IS NOT NULL) AS tiene_recibo, p.recibo_generado_en,
         TRIM(CONCAT(u.nombre, ' ', COALESCE(u.apellidos, ''))) AS nombre_asociado,
         u.email AS email_asociado,
         TRIM(CONCAT(rv.nombre, ' ', COALESCE(rv.apellidos, ''))) AS nombre_revisor,
         c.nombre_capitulo
  FROM public.cuota_pagos p
  JOIN public.usuarios u ON u."idUsuario" = p.id_usuario
  LEFT JOIN public.usuarios rv ON rv."idUsuario" = p.revisado_por
  JOIN public.capitulo c ON c.id_capitulo = p.id_capitulo`;

/** Estado de cuenta completo de un asociado en un capítulo. */
async function estadoDe(idUsuario, idCapitulo, simulado = null) {
  const [inicio, configs, pagos] = await Promise.all([
    inicioAsociado(idUsuario, idCapitulo),
    configsCapitulo(idCapitulo),
    query(`${SELECT_PAGOS} WHERE p.id_usuario = $1 AND p.id_capitulo = $2 ORDER BY p.fecha_pago DESC, p.id_pago DESC`, [idUsuario, idCapitulo])
  ]);
  const aprobados = pagos.rows.filter(p => p.estado === 'aprobado');
  const estado = calcularEstadoCuenta({ inicio, configs, pagos: aprobados, simulado });
  if (estado.sin_cuota) estado.resumen.total_pagado = r2(aprobados.reduce((s, p) => s + p.monto, 0));

  // Detalle de aplicación por pago aprobado
  const aplicacion = new Map(estado.pagos.map(p => [String(p.id_pago), p]));
  const lista = pagos.rows.map(p => ({ ...p, aplicacion: aplicacion.get(String(p.id_pago)) || null }));
  const porVerificar = r2(lista.filter(p => p.estado === 'por_verificar').reduce((s, p) => s + p.monto, 0));
  const hoy = hoyIso();
  const configVigente = [...configs].reverse().find(c => c.vigente_desde <= hoy) || configs[0] || null;

  return {
    inicio,
    config: configVigente,
    ...estado,
    pagos_detalle: lista,
    resumen: { ...estado.resumen, por_verificar: porVerificar }
  };
}

// ---------------------------------------------------------------------------
// Validación de pagos
// ---------------------------------------------------------------------------

function validarPago(body, { exigirComprobante = true } = {}) {
  const monto = Number(body.monto);
  if (!Number.isFinite(monto) || monto <= 0 || monto > 100000) return { error: 'El monto debe ser mayor que 0.' };
  if (Math.round(monto * 100) !== monto * 100 && Math.abs(Math.round(monto * 100) - monto * 100) > 1e-6) {
    return { error: 'El monto admite como máximo 2 decimales.' };
  }
  const metodo = String(body.metodo || '').trim().toLowerCase();
  if (!METODOS.includes(metodo)) return { error: 'Seleccione un método de pago válido.' };

  const hoy = hoyIso();
  const fecha = body.fecha_pago ? String(body.fecha_pago).slice(0, 10) : hoy;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || Number.isNaN(Date.parse(fecha))) return { error: 'La fecha del pago no es válida.' };
  if (fecha > hoy) return { error: 'La fecha del pago no puede ser futura.' };

  const referencia = body.referencia ? String(body.referencia).trim().slice(0, 100) || null : null;
  const observaciones = body.observaciones ? String(body.observaciones).trim().slice(0, 1000) || null : null;

  let comprobante = null;
  let comprobanteTipo = null;
  if (body.comprobante) {
    comprobante = String(body.comprobante);
    const m = comprobante.match(TIPOS_COMPROBANTE);
    if (!m) return { error: 'El comprobante debe ser una imagen (PNG, JPG, WEBP) o un PDF.' };
    if (comprobante.length > MAX_COMPROBANTE) return { error: 'El comprobante es demasiado grande (máximo 3 MB).' };
    comprobanteTipo = m[1].toLowerCase();
  }
  if (exigirComprobante && !METODOS_SIN_COMPROBANTE.includes(metodo) && !comprobante && !referencia) {
    return { error: 'Adjunte el comprobante o indique el número de referencia del pago.' };
  }
  return { datos: { monto: r2(monto), metodo, fecha_pago: fecha, referencia, observaciones, comprobante, comprobante_tipo: comprobanteTipo } };
}

async function referenciaDuplicada(idCapitulo, referencia, metodo) {
  if (!referencia) return false;
  const r = await query(
    `SELECT 1 FROM public.cuota_pagos
     WHERE id_capitulo = $1 AND lower(referencia) = lower($2) AND metodo = $3 AND estado IN ('por_verificar', 'aprobado')
     LIMIT 1`,
    [idCapitulo, referencia, metodo]
  );
  return r.rowCount > 0;
}

// ===========================================================================
// ASOCIADO: /api/mis-cuotas
// ===========================================================================

/** GET /api/mis-cuotas/capitulos — capítulos donde el usuario es asociado */
export const misCapitulos = async (req, res, next) => {
  try {
    const r = await query(
      `SELECT c.id_capitulo, c.nombre_capitulo, to_char(MIN(ur.fecha_creacion), 'YYYY-MM-DD') AS inicio
       FROM public.usuario_rol ur
       JOIN public.catalogo_rol cr ON cr.idrol = ur.id_rol
       JOIN public.capitulo c ON c.id_capitulo = ur.id_capitulo
       WHERE ur.id_usuario = $1 AND ur.activo = true AND LOWER(cr.codigo) IN ('aso', 'asociado')
       GROUP BY c.id_capitulo, c.nombre_capitulo
       ORDER BY c.nombre_capitulo`,
      [req.userId]
    );
    return res.status(200).json(r.rows.map(x => ({ ...x, id_capitulo: Number(x.id_capitulo) })));
  } catch (error) {
    next(error);
  }
};

async function capituloDelAsociado(req, res, idCapitulo) {
  const id = entero(idCapitulo);
  if (!id) {
    res.status(400).json({ message: 'Seleccione el capítulo.' });
    return null;
  }
  if (!(await inicioAsociado(req.userId, id))) {
    res.status(403).json({ message: 'No tiene rol de asociado en este capítulo.' });
    return null;
  }
  return id;
}

/** GET /api/mis-cuotas/estado?capitulo= */
export const miEstado = async (req, res, next) => {
  try {
    // Una sola petición: trae también los capítulos del asociado y, si no se
    // indica capítulo, usa el primero (antes la pantalla hacía dos viajes seguidos).
    const caps = await query(
      `SELECT c.id_capitulo, c.nombre_capitulo, to_char(MIN(ur.fecha_creacion), 'YYYY-MM-DD') AS inicio
       FROM public.usuario_rol ur
       JOIN public.catalogo_rol cr ON cr.idrol = ur.id_rol
       JOIN public.capitulo c ON c.id_capitulo = ur.id_capitulo
       WHERE ur.id_usuario = $1 AND ur.activo = true AND LOWER(cr.codigo) IN ('aso', 'asociado')
       GROUP BY c.id_capitulo, c.nombre_capitulo
       ORDER BY c.nombre_capitulo`,
      [req.userId]
    );
    const capitulos = caps.rows.map(x => ({ ...x, id_capitulo: Number(x.id_capitulo) }));
    if (!capitulos.length) return res.status(200).json({ capitulos: [] });
    const pedido = entero(req.query.capitulo);
    const idCapitulo = pedido && capitulos.some(c => c.id_capitulo === pedido) ? pedido : (pedido ? null : capitulos[0].id_capitulo);
    if (!idCapitulo) return res.status(403).json({ message: 'No tiene rol de asociado en este capítulo.' });
    return res.status(200).json({ ...(await estadoDe(req.userId, idCapitulo)), id_capitulo: idCapitulo, capitulos, puede_reportar: true, aviso_pagos: null });
  } catch (error) {
    next(error);
  }
};

/** POST /api/mis-cuotas/simular { id_capitulo, monto } — vista previa de cómo se aplicaría */
export const simular = async (req, res, next) => {
  try {
    const idCapitulo = await capituloDelAsociado(req, res, req.body?.id_capitulo);
    if (!idCapitulo) return;
    const monto = Number(req.body?.monto);
    if (!Number.isFinite(monto) || monto <= 0) return res.status(200).json({ aplicado: [], a_favor: 0 });
    const est = await estadoDe(req.userId, idCapitulo, { monto, fecha_pago: hoyIso() });
    const sim = est.pagos.find(p => p.simulado) || { aplicado: [], a_favor: 0 };
    return res.status(200).json({ aplicado: sim.aplicado, a_favor: sim.a_favor, deuda_despues: est.resumen.deuda_vencida });
  } catch (error) {
    next(error);
  }
};

/** POST /api/mis-cuotas/pagos — el asociado reporta un pago (queda por verificar) */
export const reportarPago = async (req, res, next) => {
  try {
    const idCapitulo = await capituloDelAsociado(req, res, req.body?.id_capitulo);
    if (!idCapitulo) return;
    const { datos, error } = validarPago(req.body || {});
    if (error) return res.status(400).json({ message: error });
    if (await referenciaDuplicada(idCapitulo, datos.referencia, datos.metodo)) {
      return res.status(409).json({ message: `Ya existe un pago con la referencia "${datos.referencia}".` });
    }
    const r = await query(
      `INSERT INTO public.cuota_pagos
         (id_usuario, id_capitulo, monto, fecha_pago, metodo, referencia, comprobante, comprobante_tipo,
          canal, estado, observaciones, creado_por)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'manual', 'por_verificar', $9, $1)
       RETURNING id_pago`,
      [req.userId, idCapitulo, datos.monto, datos.fecha_pago, datos.metodo, datos.referencia,
       datos.comprobante, datos.comprobante_tipo, datos.observaciones]
    );
    enSegundoPlano(() => avisarPagoPorVerificar(idCapitulo, req.userId));
    auditar(req, 'CUOTA_PAGO_REPORTADO', `Pago #${r.rows[0].id_pago} por ${datos.monto} (${datos.metodo}) en capítulo #${idCapitulo}`);
    return res.status(201).json({
      message: 'Pago reportado. Quedará aplicado cuando el tesorero lo verifique.',
      id_pago: r.rows[0].id_pago
    });
  } catch (error) {
    next(error);
  }
};

/** PUT /api/mis-cuotas/pagos/:id/anular — solo pagos propios por verificar */
export const anularMiPago = async (req, res, next) => {
  try {
    const id = entero(req.params.id);
    const r = await query(
      `UPDATE public.cuota_pagos SET estado = 'anulado', revisado_por = $2, revisado_en = now(),
              motivo_rechazo = 'Anulado por el asociado'
       WHERE id_pago = $1 AND id_usuario = $2 AND estado = 'por_verificar'
       RETURNING id_pago`,
      [id, req.userId]
    );
    if (r.rowCount === 0) return res.status(404).json({ message: 'Solo puede anular sus pagos pendientes de verificación.' });
    auditar(req, 'CUOTA_PAGO_ANULADO', `Pago #${id} anulado por el asociado`);
    return res.status(200).json({ message: 'Pago anulado.' });
  } catch (error) {
    next(error);
  }
};

/** GET /api/mis-cuotas/pagos/:id/comprobante y /api/tesoreria/pagos/:id/comprobante */
export const verComprobante = async (req, res, next) => {
  try {
    const id = entero(req.params.id);
    const r = await query('SELECT id_usuario, id_capitulo, comprobante FROM public.cuota_pagos WHERE id_pago = $1', [id]);
    const p = r.rows[0];
    if (!p || !p.comprobante) return res.status(404).json({ message: 'Comprobante no encontrado.' });
    const propio = Number(p.id_usuario) === Number(req.userId);
    if (!propio && !tesoreroPuede(req, p.id_capitulo)) return res.status(403).json({ message: 'Acceso denegado.' });
    return res.status(200).json({ comprobante: p.comprobante });
  } catch (error) {
    next(error);
  }
};

const MAX_RECIBO = 3 * 1024 * 1024;

/** GET /api/mis-cuotas/pagos/:id/recibo y /api/tesoreria/pagos/:id/recibo */
export const verRecibo = async (req, res, next) => {
  try {
    const id = entero(req.params.id);
    const r = await query('SELECT id_usuario, id_capitulo, recibo FROM public.cuota_pagos WHERE id_pago = $1', [id]);
    const p = r.rows[0];
    if (!p || !p.recibo) return res.status(404).json({ message: 'Recibo no encontrado.' });
    const propio = Number(p.id_usuario) === Number(req.userId);
    if (!propio && !tesoreroPuede(req, p.id_capitulo)) return res.status(403).json({ message: 'Acceso denegado.' });
    return res.status(200).json({ recibo: p.recibo });
  } catch (error) {
    next(error);
  }
};

/** PUT /api/tesoreria/pagos/:id/recibo — guarda el PDF del recibo (base64) de un pago aprobado */
export const guardarRecibo = async (req, res, next) => {
  try {
    const id = entero(req.params.id);
    const recibo = String(req.body?.recibo || '');
    if (!recibo.startsWith('data:application/pdf;base64,') || /[^A-Za-z0-9+/=]/.test(recibo.slice(28))) return res.status(400).json({ message: 'El recibo debe ser un PDF en base64.' });
    if (recibo.length > MAX_RECIBO) return res.status(400).json({ message: 'El recibo es demasiado grande.' });
    const actual = await query('SELECT id_capitulo, estado FROM public.cuota_pagos WHERE id_pago = $1', [id]);
    const p = actual.rows[0];
    if (!p || !tesoreroPuede(req, p.id_capitulo)) return res.status(404).json({ message: 'Pago no encontrado.' });
    if (p.estado !== 'aprobado') return res.status(409).json({ message: 'Solo los pagos aprobados tienen recibo.' });
    await query('UPDATE public.cuota_pagos SET recibo = $2, recibo_generado_en = now() WHERE id_pago = $1', [id, recibo]);
    return res.status(200).json({ message: 'Recibo guardado.' });
  } catch (error) {
    next(error);
  }
};

// ===========================================================================
// TESORERÍA: /api/tesoreria
// ===========================================================================

function tesoreroPuede(req, idCapitulo) {
  if (esRolGlobal(req.userRol)) return true;
  return esTesorero(req) && req.userCapituloId != null && Number(req.userCapituloId) === Number(idCapitulo);
}

/** Middleware: rol activo tesorero o superadmin. */
export const soloTesoreria = (req, res, next) => {
  if (esRolGlobal(req.userRol) || esTesorero(req)) return next();
  return res.status(403).json({ message: 'Solo el tesorero del capítulo o el superadmin pueden acceder a Tesorería.' });
};

/** Capítulo de trabajo: el tesorero usa el de su sesión; el superadmin puede elegir. */
function capituloTesoreria(req, solicitado) {
  const { esGlobal, idCapitulo } = resolverScope(req);
  if (esGlobal) return entero(solicitado) || idCapitulo || null;
  return idCapitulo;
}

/** GET /api/tesoreria/capitulos */
export const capitulosTesoreria = async (req, res, next) => {
  try {
    const { esGlobal, idCapitulo } = resolverScope(req);
    const r = esGlobal
      ? await query('SELECT id_capitulo, nombre_capitulo FROM public.capitulo WHERE activo = true ORDER BY nombre_capitulo')
      : await query('SELECT id_capitulo, nombre_capitulo FROM public.capitulo WHERE id_capitulo = $1', [idCapitulo]);
    return res.status(200).json(r.rows.map(x => ({ ...x, id_capitulo: Number(x.id_capitulo) })));
  } catch (error) {
    next(error);
  }
};

/** GET /api/tesoreria/pagos?capitulo=&estado= */
export const pagosTesoreria = async (req, res, next) => {
  try {
    const idCapitulo = capituloTesoreria(req, req.query.capitulo);
    if (!idCapitulo) return res.status(400).json({ message: 'Seleccione el capítulo.' });
    const params = [idCapitulo];
    let filtro = '';
    if (['por_verificar', 'aprobado', 'rechazado', 'anulado'].includes(req.query.estado)) {
      params.push(req.query.estado);
      filtro = ` AND p.estado = $2`;
    }
    const r = await query(
      `${SELECT_PAGOS} WHERE p.id_capitulo = $1${filtro}
       ORDER BY (p.estado = 'por_verificar') DESC, p.fecha_pago DESC, p.id_pago DESC LIMIT 1000`,
      params
    );
    return res.status(200).json(r.rows);
  } catch (error) {
    next(error);
  }
};

/** GET /api/tesoreria/pendientes — pagos por verificar (contador del menú). Sin los propios del tesorero. */
export const pendientesTesoreria = async (req, res, next) => {
  try {
    const { esGlobal, idCapitulo } = resolverScope(req);
    if (!esGlobal && !idCapitulo) return res.status(200).json({ total: 0 });
    const r = await query(
      `SELECT COUNT(*)::int AS total FROM public.cuota_pagos
       WHERE estado = 'por_verificar' AND ($1::bigint IS NULL OR id_capitulo = $1) AND ($2::boolean OR id_usuario <> $3)`,
      [esGlobal ? null : idCapitulo, esGlobal, req.userId]
    );
    return res.status(200).json({ total: r.rows[0].total });
  } catch (error) {
    next(error);
  }
};

async function cambiarEstadoPago(req, res, { desde, hacia, evento, exigirMotivo, permitirMonto = false }) {
  const id = entero(req.params.id);
  const motivo = req.body?.motivo ? String(req.body.motivo).trim().slice(0, 300) : '';
  if (exigirMotivo && !motivo) return res.status(400).json({ message: 'Indique el motivo.' });

  const actual = await query('SELECT id_pago, id_usuario, id_capitulo, estado, monto FROM public.cuota_pagos WHERE id_pago = $1', [id]);
  const p = actual.rows[0];
  if (!p || !tesoreroPuede(req, p.id_capitulo)) return res.status(404).json({ message: 'Pago no encontrado.' });
  if (!desde.includes(p.estado)) return res.status(409).json({ message: `El pago está "${p.estado.replace('_', ' ')}"; no se puede cambiar.` });
  if (Number(p.id_usuario) === Number(req.userId) && !esRolGlobal(req.userRol)) {
    return res.status(403).json({ message: 'No puede verificar sus propios pagos; debe hacerlo otro tesorero o el superadmin.' });
  }

  // Al aprobar, el tesorero puede corregir el monto si no coincide con el comprobante.
  let montoNuevo = null;
  if (permitirMonto && req.body?.monto != null && req.body.monto !== '') {
    const m = r2(req.body.monto);
    if (!Number.isFinite(m) || m <= 0 || m > 100000) return res.status(400).json({ message: 'El monto corregido no es válido.' });
    if (m !== r2(p.monto)) montoNuevo = m;
  }

  const u = await query(
    // Tipos explícitos en cada parámetro: PostgreSQL no admite deducir dos tipos distintos para el mismo $n.
    `UPDATE public.cuota_pagos SET estado = $2::varchar, revisado_por = $3::bigint, revisado_en = now(),
            motivo_rechazo = CASE WHEN $4::varchar = '' THEN motivo_rechazo ELSE $4::varchar END,
            monto_reportado = CASE WHEN $5::numeric IS NULL THEN monto_reportado ELSE COALESCE(monto_reportado, monto) END,
            monto = COALESCE($5::numeric, monto),
            recibo = CASE WHEN $7::boolean THEN recibo ELSE NULL END,
            recibo_generado_en = CASE WHEN $7::boolean THEN recibo_generado_en ELSE NULL END
     WHERE id_pago = $1::bigint AND estado::text = ANY($6::text[])`,
    [id, hacia, req.userId, motivo, montoNuevo, desde, hacia === 'aprobado' && montoNuevo == null]
  );
  if (!u.rowCount) return res.status(409).json({ message: 'Otro usuario acaba de cambiar este pago. Recargue la lista.' });
  if (Number(p.id_usuario) !== Number(req.userId)) avisarAlAsociado(p.id_usuario, montoNuevo != null ? 'aprobado_corregido' : hacia);
  const nota = montoNuevo != null ? ` (monto corregido de ${r2(p.monto)} a ${montoNuevo})` : '';
  auditar(req, evento, `Pago #${id} (${p.monto}) → ${hacia}${nota}${motivo ? ': ' + motivo : ''}`);
  return res.status(200).json({ message: montoNuevo != null ? `Pago aprobado por ${montoNuevo.toFixed(2)}.` : `Pago ${hacia.replace('_', ' ')}.` });
}

export const aprobarPago = (req, res, next) =>
  cambiarEstadoPago(req, res, { desde: ['por_verificar'], hacia: 'aprobado', evento: 'CUOTA_PAGO_APROBADO', permitirMonto: true }).catch(next);
export const rechazarPago = (req, res, next) =>
  cambiarEstadoPago(req, res, { desde: ['por_verificar'], hacia: 'rechazado', evento: 'CUOTA_PAGO_RECHAZADO', exigirMotivo: true }).catch(next);
export const anularPago = (req, res, next) =>
  cambiarEstadoPago(req, res, { desde: ['aprobado', 'por_verificar'], hacia: 'anulado', evento: 'CUOTA_PAGO_ANULADO', exigirMotivo: true }).catch(next);

/** POST /api/tesoreria/pagos — el tesorero registra un pago recibido (queda aprobado) */
export const registrarPagoTesoreria = async (req, res, next) => {
  try {
    const idCapitulo = capituloTesoreria(req, req.body?.id_capitulo);
    const idUsuario = entero(req.body?.id_usuario);
    if (!idCapitulo || !tesoreroPuede(req, idCapitulo)) return res.status(403).json({ message: 'Capítulo fuera de su alcance.' });
    if (!idUsuario || !(await inicioAsociado(idUsuario, idCapitulo))) {
      return res.status(400).json({ message: 'El usuario no es asociado de este capítulo.' });
    }
    if (idUsuario === Number(req.userId) && !esRolGlobal(req.userRol)) {
      return res.status(403).json({ message: 'No puede registrar pagos a su propio nombre desde Tesorería.' });
    }
    const { datos, error } = validarPago(req.body || {}, { exigirComprobante: false });
    if (error) return res.status(400).json({ message: error });
    if (await referenciaDuplicada(idCapitulo, datos.referencia, datos.metodo)) {
      return res.status(409).json({ message: `Ya existe un pago con la referencia "${datos.referencia}".` });
    }
    const r = await query(
      `INSERT INTO public.cuota_pagos
         (id_usuario, id_capitulo, monto, fecha_pago, metodo, referencia, comprobante, comprobante_tipo,
          canal, estado, observaciones, creado_por, revisado_por, revisado_en)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'tesoreria', 'aprobado', $9, $10, $10, now())
       RETURNING id_pago`,
      [idUsuario, idCapitulo, datos.monto, datos.fecha_pago, datos.metodo, datos.referencia,
       datos.comprobante, datos.comprobante_tipo, datos.observaciones, req.userId]
    );
    if (idUsuario !== Number(req.userId)) avisarAlAsociado(idUsuario, 'registrado');
    auditar(req, 'CUOTA_PAGO_REGISTRADO', `Pago #${r.rows[0].id_pago} de usuario #${idUsuario} por ${datos.monto} (${datos.metodo})`);
    return res.status(201).json({ message: 'Pago registrado y aplicado.', id_pago: r.rows[0].id_pago });
  } catch (error) {
    next(error);
  }
};

/**
 * Situación de las cuotas de un asociado:
 *  - al_dia: sin deuda vencida
 *  - mora:   deuda vencida con cargo por mora pendiente
 *  - atraso: deuda vencida sin mora (aún en días de gracia o capítulo sin mora)
 */
export function situacionCuota(resumen, sinCuota) {
  if (sinCuota) return 'sin_cuota';
  if (resumen.deuda_vencida <= 0) return 'al_dia';
  return resumen.mora_pendiente > 0 ? 'mora' : 'atraso';
}

/** Estado de cuenta completo (con meses) de cada asociado del capítulo: lo usa el recordatorio diario de cuotas. */
export async function estadosCuentaCapitulo(idCapitulo) {
  const asociados = await query(
    `SELECT ur.id_usuario, to_char(MIN(ur.fecha_creacion), 'YYYY-MM-DD') AS inicio
     FROM public.usuario_rol ur
     JOIN public.catalogo_rol cr ON cr.idrol = ur.id_rol
     JOIN public.usuarios u ON u."idUsuario" = ur.id_usuario
     WHERE ur.id_capitulo = $1 AND ur.activo = true AND u.activo = true AND LOWER(cr.codigo) IN ('aso', 'asociado')
     GROUP BY ur.id_usuario`,
    [idCapitulo]
  );
  if (!asociados.rowCount) return [];
  const configs = await configsCapitulo(idCapitulo);
  if (!configs.length) return [];
  const pagos = await query(
    `SELECT id_pago, id_usuario, monto::float AS monto, to_char(fecha_pago, 'YYYY-MM-DD') AS fecha_pago
     FROM public.cuota_pagos WHERE id_capitulo = $1 AND estado = 'aprobado'`,
    [idCapitulo]
  );
  return asociados.rows.map(a => ({
    id_usuario: Number(a.id_usuario),
    est: calcularEstadoCuenta({ inicio: a.inicio, configs, pagos: pagos.rows.filter(p => Number(p.id_usuario) === Number(a.id_usuario)) })
  }));
}

/** Resumen de cuenta de cada asociado de un capítulo. */
async function resumenAsociados(idCapitulo) {
    const asociados = await query(
      `SELECT u."idUsuario" AS id_usuario, TRIM(CONCAT(u.nombre, ' ', COALESCE(u.apellidos, ''))) AS nombre, u.email,
              to_char(MIN(ur.fecha_creacion), 'YYYY-MM-DD') AS inicio,
              -- Todos sus roles activos en el capítulo (o globales), p. ej. Asociado, Tesorero, Veterinario
              (SELECT string_agg(DISTINCT COALESCE(NULLIF(TRIM(cr2.descripcion), ''), cr2.codigo), '|')
               FROM public.usuario_rol ur2 JOIN public.catalogo_rol cr2 ON cr2.idrol = ur2.id_rol
               WHERE ur2.id_usuario = u."idUsuario" AND ur2.activo = true
                 AND (ur2.id_capitulo = $1 OR ur2.id_capitulo IS NULL)) AS roles
       FROM public.usuario_rol ur
       JOIN public.catalogo_rol cr ON cr.idrol = ur.id_rol
       JOIN public.usuarios u ON u."idUsuario" = ur.id_usuario
       WHERE ur.id_capitulo = $1 AND ur.activo = true AND LOWER(cr.codigo) IN ('aso', 'asociado')
       GROUP BY u."idUsuario", u.nombre, u.apellidos, u.email
       ORDER BY nombre`,
      [idCapitulo]
    );
    const [configs, pagos] = await Promise.all([
      configsCapitulo(idCapitulo),
      query(
        `SELECT id_pago, id_usuario, monto::float AS monto, to_char(fecha_pago, 'YYYY-MM-DD') AS fecha_pago, estado
         FROM public.cuota_pagos WHERE id_capitulo = $1 AND estado IN ('aprobado', 'por_verificar')`,
        [idCapitulo]
      )
    ]);
    return { configs, filas: asociados.rows.map(a => {
      const propios = pagos.rows.filter(p => Number(p.id_usuario) === Number(a.id_usuario));
      const est = calcularEstadoCuenta({ inicio: a.inicio, configs, pagos: propios.filter(p => p.estado === 'aprobado') });
      const ultimo = propios.filter(p => p.estado === 'aprobado').sort((x, y) => y.fecha_pago.localeCompare(x.fecha_pago))[0];
      return {
        id_usuario: Number(a.id_usuario),
        nombre: a.nombre,
        email: a.email,
        inicio: a.inicio,
        roles: a.roles ? String(a.roles).split('|').sort((x, y) => x.localeCompare(y, 'es')) : [],
        ...est.resumen,
        por_verificar: r2(propios.filter(p => p.estado === 'por_verificar').reduce((s, p) => s + p.monto, 0)),
        ultimo_pago: ultimo?.fecha_pago || null,
        al_dia: !est.sin_cuota && est.resumen.deuda_vencida === 0,
        situacion: situacionCuota(est.resumen, est.sin_cuota)
      };
    }) };
}

/** GET /api/tesoreria/asociados?capitulo= — resumen de cuenta de cada asociado */
export const asociadosTesoreria = async (req, res, next) => {
  try {
    const idCapitulo = capituloTesoreria(req, req.query.capitulo);
    if (!idCapitulo) return res.status(400).json({ message: 'Seleccione el capítulo.' });
    const { configs, filas } = await resumenAsociados(idCapitulo);
    return res.status(200).json({ sin_config: configs.length === 0, asociados: filas });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/tesoreria/resumen?capitulo=
 * Estado general de las cuotas (al día / atraso / mora). El tesorero ve su
 * capítulo; el superadmin, uno concreto o todos los capítulos activos.
 */
export const resumenCuotas = async (req, res, next) => {
  try {
    const { esGlobal, idCapitulo } = resolverScope(req);
    const solicitado = entero(req.query.capitulo);
    const capitulos = esGlobal
      ? (await query(
          `SELECT id_capitulo, nombre_capitulo FROM public.capitulo
           WHERE activo = true AND ($1::bigint IS NULL OR id_capitulo = $1) ORDER BY nombre_capitulo`,
          [solicitado]
        )).rows
      : (await query('SELECT id_capitulo, nombre_capitulo FROM public.capitulo WHERE id_capitulo = $1', [idCapitulo])).rows;

    const totales = { al_dia: 0, atraso: 0, mora: 0, sin_cuota: 0 };
    const asociados = [];
    const capitulosSinConfig = [];
    for (const c of capitulos) {
      const { configs, filas } = await resumenAsociados(c.id_capitulo);
      if (!configs.length) capitulosSinConfig.push(c.nombre_capitulo);
      for (const f of filas) {
        totales[f.situacion] = (totales[f.situacion] || 0) + 1;
        asociados.push({ ...f, id_capitulo: Number(c.id_capitulo), nombre_capitulo: c.nombre_capitulo });
      }
    }
    return res.status(200).json({
      capitulos: capitulos.map(c => ({ id_capitulo: Number(c.id_capitulo), nombre_capitulo: c.nombre_capitulo })),
      capitulos_sin_config: capitulosSinConfig,
      totales,
      asociados
    });
  } catch (error) {
    next(error);
  }
};

/** GET /api/tesoreria/asociados/:id/estado?capitulo= */
export const estadoAsociado = async (req, res, next) => {
  try {
    const idCapitulo = capituloTesoreria(req, req.query.capitulo);
    const idUsuario = entero(req.params.id);
    if (!idCapitulo || !tesoreroPuede(req, idCapitulo)) return res.status(403).json({ message: 'Capítulo fuera de su alcance.' });
    if (!idUsuario || !(await inicioAsociado(idUsuario, idCapitulo))) return res.status(404).json({ message: 'Asociado no encontrado en el capítulo.' });
    return res.status(200).json(await estadoDe(idUsuario, idCapitulo));
  } catch (error) {
    next(error);
  }
};

/** GET /api/tesoreria/config?capitulo= */
export const getConfig = async (req, res, next) => {
  try {
    const idCapitulo = capituloTesoreria(req, req.query.capitulo);
    if (!idCapitulo) return res.status(400).json({ message: 'Seleccione el capítulo.' });
    return res.status(200).json(await configsCapitulo(idCapitulo));
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/tesoreria/config — crea (o reemplaza) la configuración vigente desde un mes.
 * { id_capitulo, vigente_desde: 'YYYY-MM', monto_mensual, dia_vencimiento, mora_tipo, mora_valor, dias_gracia }
 */
export const guardarConfig = async (req, res, next) => {
  try {
    const b = req.body || {};
    const idCapitulo = capituloTesoreria(req, b.id_capitulo);
    if (!idCapitulo || !tesoreroPuede(req, idCapitulo)) return res.status(403).json({ message: 'Capítulo fuera de su alcance.' });

    const mes = String(b.vigente_desde || '').slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) return res.status(400).json({ message: 'Indique el mes desde el que aplica (AAAA-MM).' });
    const monto = Number(b.monto_mensual);
    if (!Number.isFinite(monto) || monto <= 0 || monto > 100000) return res.status(400).json({ message: 'El monto mensual debe ser mayor que 0.' });
    const dia = Number(b.dia_vencimiento);
    if (!Number.isInteger(dia) || dia < 1 || dia > 28) return res.status(400).json({ message: 'El día de vencimiento debe estar entre 1 y 28.' });
    const moraTipo = ['ninguno', 'fijo', 'porcentaje'].includes(b.mora_tipo) ? b.mora_tipo : 'ninguno';
    const moraValor = moraTipo === 'ninguno' ? 0 : Number(b.mora_valor);
    if (!Number.isFinite(moraValor) || moraValor < 0 || (moraTipo === 'porcentaje' && moraValor > 100)) {
      return res.status(400).json({ message: 'El cargo por mora no es válido.' });
    }
    const gracia = Number(b.dias_gracia ?? 0);
    if (!Number.isInteger(gracia) || gracia < 0 || gracia > 90) return res.status(400).json({ message: 'Los días de gracia deben estar entre 0 y 90.' });
    const anios = Number(b.anios_visibles ?? 1);
    if (!Number.isInteger(anios) || anios < 0 || anios > 5) return res.status(400).json({ message: 'Los años que ve el asociado deben estar entre 0 y 5.' });

    await query(
      `INSERT INTO public.cuota_config (id_capitulo, vigente_desde, monto_mensual, dia_vencimiento, mora_tipo, mora_valor, dias_gracia, creado_por, anios_visibles)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (id_capitulo, vigente_desde) DO UPDATE SET
         monto_mensual = EXCLUDED.monto_mensual, dia_vencimiento = EXCLUDED.dia_vencimiento,
         mora_tipo = EXCLUDED.mora_tipo, mora_valor = EXCLUDED.mora_valor, dias_gracia = EXCLUDED.dias_gracia, anios_visibles = EXCLUDED.anios_visibles,
         creado_por = EXCLUDED.creado_por, creado_en = now()`,
      [idCapitulo, `${mes}-01`, r2(monto), dia, moraTipo, r2(moraValor), gracia, req.userId, anios]
    );
    auditar(req, 'CUOTA_CONFIG', `Capítulo #${idCapitulo}: cuota ${r2(monto)} desde ${mes}, vence día ${dia}, mora ${moraTipo} ${moraValor}, gracia ${gracia}, ve ${anios} año(s) futuros`);
    return res.status(200).json({ message: 'Configuración de cuota guardada.', config: await configsCapitulo(idCapitulo) });
  } catch (error) {
    next(error);
  }
};

/** DELETE /api/tesoreria/config/:id */
export const eliminarConfig = async (req, res, next) => {
  try {
    const id = entero(req.params.id);
    const r = await query('SELECT id_capitulo FROM public.cuota_config WHERE id = $1', [id]);
    if (!r.rows[0] || !tesoreroPuede(req, r.rows[0].id_capitulo)) return res.status(404).json({ message: 'Configuración no encontrada.' });
    await query('DELETE FROM public.cuota_config WHERE id = $1', [id]);
    auditar(req, 'CUOTA_CONFIG_ELIMINADA', `Configuración de cuota #${id} eliminada`);
    return res.status(200).json({ message: 'Configuración eliminada.' });
  } catch (error) {
    next(error);
  }
};
