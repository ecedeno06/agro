import bcrypt from 'bcrypt';
import { query, withTransaction } from '../db.js';
import { resolverScope, puedeAccederCapitulo } from '../security/scope.helper.js';
import { resolverRol } from '../security/rol.helper.js';
import { enviarCorreo, escaparHtml } from '../utils/correo.js';
import { esSuperadmin } from '../security/superuser.service.js';
import { politica } from '../security/politica-password.js';
import { registrarAuditoria } from '../security/auditoria.service.js';
import { liberarIntentos } from '../middlewares/seguridad.middleware.js';
import { liberarConfirmaciones } from '../security/confirmar-identidad.js';

/** Borra los intentos fallidos contados (ingreso, 2FA y confirmaciones) para que pueda intentar ya. */
function liberarCuenta(idUsuario, email) {
  liberarConfirmaciones(idUsuario);
  return liberarIntentos({ email, idUsuario });
}

export const getUsuarios = async (req, res, next) => {
  try {
    const { esGlobal, idCapitulo } = resolverScope(req);

    // Rol no global sin capítulo en sesión: no puede listar usuarios.
    if (!esGlobal && idCapitulo == null) {
      return res.status(403).json({
        message: 'Su sesión no tiene un capítulo asociado. Vuelva a iniciar sesión y seleccione un perfil válido.'
      });
    }

    // Filtro de capítulo: NULL para SUPERADMIN (ve todo), el capítulo de la
    // sesión para cualquier otro rol.
    const filtroCapitulo = esGlobal ? null : idCapitulo;

    // El rol mostrado proviene de catalogo_rol a través de usuario_rol (la relación
    // real), NO de la columna heredada usuarios.rol, que solo queda como respaldo
    // para usuarios que aún no tienen ninguna asignación en usuario_rol.
    const result = await query(
      `SELECT
         u."idUsuario", u.nombre, u.apellidos, u.email, u.telefono, u.telefono_whatsapp, u.activo,
         u.tipo_persona, u.dni, u.ruc, u.no_aviso_operacion, u.fecha_aviso_operacion,
         u.rep_legal, u.fecha_creacion,
         COALESCE(r.roles_codigos, u.rol)      AS rol,
         COALESCE(r.roles, '[]'::json)         AS roles,
         u.rol                                 AS rol_legacy
       FROM public.usuarios u
       LEFT JOIN LATERAL (
         SELECT
           string_agg(DISTINCT cr.codigo, ', ' ORDER BY cr.codigo) AS roles_codigos,
           json_agg(json_build_object(
             'idRol', cr.idrol,
             'codigo', cr.codigo,
             'descripcion', cr.descripcion,
             'idCapitulo', ur.id_capitulo,
             'nombreCapitulo', c.nombre_capitulo
           ) ORDER BY cr.codigo) AS roles
         FROM public.usuario_rol ur
         JOIN public.catalogo_rol cr ON cr.idrol = ur.id_rol AND cr.activo = true
         LEFT JOIN public.capitulo c ON c.id_capitulo = ur.id_capitulo
         WHERE ur.id_usuario = u."idUsuario"
           AND ur.activo = true
           AND ($1::int IS NULL OR ur.id_capitulo = $1::int)
       ) r ON true
       WHERE $1::int IS NULL OR EXISTS (
         SELECT 1 FROM public.usuario_rol ur2
         WHERE ur2.id_usuario = u."idUsuario"
           AND ur2.activo = true
           AND ur2.id_capitulo = $1::int
       )
       ORDER BY u."idUsuario" ASC`,
      [filtroCapitulo]
    );

    return res.status(200).json(result.rows);
  } catch (error) {
    next(error);
  }
};

export const crearUsuario = async (req, res, next) => {
  const {
    nombre,
    apellidos,
    email,
    password,
    telefono,
    rol,
    idRol,
    idCapitulo,
    tipo_persona,
    dni,
    ruc,
    no_aviso_operacion,
    fecha_aviso_operacion,
    rep_legal
  } = req.body;

  try {
    if (!nombre || !email) {
      return res.status(400).json({ message: 'Nombre y correo electrónico son obligatorios.' });
    }

    const { esGlobal, idCapitulo: capituloSesion } = resolverScope(req);

    // El rol se resuelve SIEMPRE contra catalogo_rol (admite idRol o código legacy).
    const rolCatalogo = await resolverRol({ idRol, codigo: rol || 'operario' });
    if (!rolCatalogo) {
      return res.status(400).json({
        message: `El rol indicado no existe o está inactivo en el catálogo de roles.`
      });
    }

    // 'superadmin' no se otorga por esta vía: solo el proceso de
    // aprovisionamiento firmado (scripts/provision-superuser.js) crea una
    // identidad SUPERADMIN real. Asignarlo aquí solo dejaría una fila en
    // usuario_rol sin firma, que esSuperadmin() de todas formas rechazaría.
    if (rolCatalogo.codigo === 'superadmin') {
      return res.status(400).json({
        message: 'El rol SUPERADMIN no se puede asignar desde aquí. Requiere el proceso de aprovisionamiento firmado.'
      });
    }

    // Capítulo destino: un rol no global solo puede crear dentro del suyo.
    let capituloDestino;
    if (esGlobal) {
      capituloDestino = idCapitulo != null ? Number(idCapitulo) : null;
    } else {
      if (capituloSesion == null) {
        return res.status(403).json({
          message: 'Su sesión no tiene un capítulo asociado. No puede crear usuarios.'
        });
      }
      if (idCapitulo != null && !puedeAccederCapitulo(req, idCapitulo)) {
        return res.status(403).json({
          message: 'No puede crear usuarios en un capítulo distinto al suyo.'
        });
      }
      capituloDestino = capituloSesion;
    }

    // Verificar si el correo ya está registrado
    const checkEmail = await query('SELECT email FROM usuarios WHERE LOWER(TRIM(email)) = LOWER(TRIM($1))', [email]);
    if (checkEmail.rows.length > 0) {
      return res.status(409).json({ message: 'El correo electrónico ya está registrado.' });
    }

    // Si viene password (usuario interactivo), se encripta. Si no, se genera un hash aleatorio de un valor placeholder (para satisfacer NOT NULL) y queda inactivo
    let hashedPassword = '';
    let activo = true;
    let debeCambiarPassword = false;

    if (password && password.trim().length > 0) {
      const saltRounds = 10;
      // Sin espacios al inicio ni al final (el teclado del teléfono suele agregar uno)
      hashedPassword = await bcrypt.hash(password.trim(), saltRounds);
      activo = true;
      debeCambiarPassword = true;
    } else {
      // Usuario creado solo para Junta Directiva (sin acceso interactivo inicial)
      const randomPlaceholder = Math.random().toString(36).substring(2) + Date.now().toString(36);
      const saltRounds = 10;
      hashedPassword = await bcrypt.hash(randomPlaceholder, saltRounds);
      activo = false;
      debeCambiarPassword = true;
    }

    // Usuario y asignación de rol se crean de forma atómica: si falla el rol,
    // no queda un usuario huérfano sin relación en usuario_rol.
    const usuarioCreado = await withTransaction(async (tx) => {
      const result = await tx(
        `INSERT INTO public.usuarios (
          nombre, apellidos, email, password, telefono, rol,
          tipo_persona, dni, ruc, no_aviso_operacion, fecha_aviso_operacion, rep_legal, activo, debe_cambiar_password
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
        RETURNING "idUsuario", nombre, apellidos, email, rol, telefono, tipo_persona, dni, ruc, activo`,
        [
          nombre,
          apellidos || null,
          String(email).trim().toLowerCase(),
          hashedPassword,
          telefono || null,
          // Se mantiene sincronizada con el catálogo por compatibilidad, pero la
          // fuente de verdad del rol es usuario_rol.
          rolCatalogo.codigo,
          tipo_persona || 'natural',
          dni || null,
          ruc || null,
          no_aviso_operacion || null,
          fecha_aviso_operacion || null,
          rep_legal ? Number(rep_legal) : null,
          activo,
          debeCambiarPassword
        ]
      );

      const nuevoUsuario = result.rows[0];

      // La asignación se registra siempre (antes solo ocurría para usuarios con
      // contraseña creados por no-superadmin, dejando al resto sin rol real).
      await tx(
        `INSERT INTO public.usuario_rol (id_capitulo, id_usuario, id_rol, fecha_creacion, expira, activo, creado_por)
         VALUES ($1, $2, $3, CURRENT_DATE, false, true, $4)`,
        [capituloDestino, nuevoUsuario.idUsuario, rolCatalogo.idrol, req.userId || null]
      );

      return nuevoUsuario;
    });

    return res.status(201).json({
      message: 'Usuario registrado exitosamente.',
      usuario: {
        ...usuarioCreado,
        idRol: rolCatalogo.idrol,
        rolDescripcion: rolCatalogo.descripcion,
        idCapitulo: capituloDestino
      }
    });
  } catch (error) {
    next(error);
  }
};

function calcularDistanciaLevenshtein(str1, str2) {
  const s1 = str1.toLowerCase().trim();
  const s2 = str2.toLowerCase().trim();

  const matriz = [];
  for (let i = 0; i <= s2.length; i++) matriz[i] = [i];
  for (let j = 0; j <= s1.length; j++) matriz[0][j] = j;

  for (let i = 1; i <= s2.length; i++) {
    for (let j = 1; j <= s1.length; j++) {
      if (s2.charAt(i - 1) === s1.charAt(j - 1)) {
        matriz[i][j] = matriz[i - 1][j - 1];
      } else {
        matriz[i][j] = Math.min(
          matriz[i - 1][j - 1] + 1, // Sustitución
          matriz[i][j - 1] + 1,     // Inserción
          matriz[i - 1][j] + 1      // Eliminación
        );
      }
    }
  }
  return matriz[s2.length][s1.length];
}

export const cambiarPassword = async (req, res, next) => {
  const { passwordActual, nuevoPassword, pista } = req.body;

  try {
    if (!passwordActual || !nuevoPassword) {
      return res.status(400).json({ message: 'La contraseña actual y la nueva contraseña son obligatorias.' });
    }

    // Obtener al usuario (req.userId viene del authMiddleware de base de datos)
    const result = await query(
      'SELECT password FROM usuarios WHERE "idUsuario" = $1 AND activo = true',
      [req.userId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ message: 'Usuario no encontrado.' });
    }

    const usuario = result.rows[0];

    // Verificar la contraseña actual
    const match = await bcrypt.compare(passwordActual, usuario.password);
    if (!match) {
      return res.status(400).json({ message: 'La contraseña actual ingresada es incorrecta.' });
    }

    // Política de contraseñas (antes solo se usaba para generar; ahora también se exige)
    const errorPolitica = validarPoliticaPassword(nuevoPassword);
    if (errorPolitica) return res.status(400).json({ message: errorPolitica });
    if (await bcrypt.compare(nuevoPassword, usuario.password)) {
      return res.status(400).json({ message: 'La nueva contraseña debe ser distinta de la actual.' });
    }

    // Validar similitud si se proporciona una pista
    const pst = (pista || '').trim();
    if (pst) {
      const maxSimilitud = politica().hintMaxSimilarity;
      const distancia = calcularDistanciaLevenshtein(nuevoPassword, pst);
      const longitudMaxima = Math.max(nuevoPassword.length, pst.length);
      const similitud = (1 - (distancia / longitudMaxima)) * 100;

      if (similitud > maxSimilitud) {
        return res.status(400).json({
          message: `La pista es demasiado obvia (${similitud.toFixed(0)}% de similitud). Por seguridad, la pista no debe parecerse a la contraseña más de un ${maxSimilitud}%.`
        });
      }
    }

    // Encriptar la nueva contraseña
    const saltRounds = 10;
    const hashedPassword = await bcrypt.hash(nuevoPassword, saltRounds);

    // Actualizar la contraseña, la pista y marcar que ya no debe cambiarla
    await query(
      'UPDATE usuarios SET password = $1, pista = $2, debe_cambiar_password = false WHERE "idUsuario" = $3',
      [hashedPassword, pst || null, req.userId]
    );

    // Se cierran las sesiones abiertas en otros equipos; la actual sigue activa
    const tokenActual = String(req.headers.authorization || '').split(' ')[1] || '';
    const otras = await query(
      `UPDATE public.sesiones SET activo = false, razon_salida = 'cambio_password',
              duracion_segundos = EXTRACT(EPOCH FROM (NOW() - creado_en))::integer
       WHERE id_usuario = $1 AND activo = true AND token <> $2`,
      [req.userId, tokenActual]
    );

    return res.status(200).json({
      message: otras.rowCount
        ? `Contraseña actualizada. Se cerraron ${otras.rowCount} sesión(es) abiertas en otros equipos.`
        : 'Contraseña actualizada exitosamente.'
    });

  } catch (error) {
    next(error);
  }
};

/** Política de contraseñas (tabla politica_password; respaldo .env), la misma que se publica en /auth/session-config. */
export function politicaPassword() {
  return politica();
}

/** Devuelve el error de política o null si la contraseña la cumple. */
function validarPoliticaPassword(pwd) {
  const p = politicaPassword();
  const s = String(pwd || '');
  if (s.length < p.minLength) return `La contraseña debe tener al menos ${p.minLength} caracteres.`;
  if (!/[a-z]/.test(s)) return 'La contraseña debe tener al menos una letra minúscula.';
  if (p.upper && !/[A-Z]/.test(s)) return 'La contraseña debe tener al menos una letra mayúscula.';
  if (p.numbers && !/[0-9]/.test(s)) return 'La contraseña debe tener al menos un número.';
  if (p.special && !/[^A-Za-z0-9]/.test(s)) return 'La contraseña debe tener al menos un carácter especial.';
  return null;
}

/** Genera una contraseña aleatoria según la política vigente (largo, mayúsculas, números, especiales). */
function generarPasswordSegura() {
  const pol = politica();
  const length = pol.minLength;
  const requireSpecial = pol.special;
  const requireUpper = pol.upper;
  const requireNumbers = pol.numbers;

  const lowercase = 'abcdefghijklmnopqrstuvwxyz';
  const uppercase = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const numbers = '0123456789';
  const special = '!@#$%^&*()_+~|}{[]:;?><,./-=';

  let pool = lowercase;
  let password = '';

  // Garantizar al menos uno de cada tipo requerido
  if (requireUpper) {
    pool += uppercase;
    password += uppercase.charAt(Math.floor(Math.random() * uppercase.length));
  }
  if (requireNumbers) {
    pool += numbers;
    password += numbers.charAt(Math.floor(Math.random() * numbers.length));
  }
  if (requireSpecial) {
    pool += special;
    password += special.charAt(Math.floor(Math.random() * special.length));
  }
  // Siempre al menos una minúscula
  password += lowercase.charAt(Math.floor(Math.random() * lowercase.length));

  // Completar el resto hasta el largo deseado
  const remainingLength = length - password.length;
  for (let i = 0; i < remainingLength; i++) {
    password += pool.charAt(Math.floor(Math.random() * pool.length));
  }

  // Mezclar el password final para que los caracteres requeridos no queden siempre al inicio
  const passwordArray = password.split('');
  for (let i = passwordArray.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [passwordArray[i], passwordArray[j]] = [passwordArray[j], passwordArray[i]];
  }

  return passwordArray.join('');
}

/** Solo administrador de capítulo ('adm') o superadmin pueden editar datos/resetear contraseñas de otros usuarios. */
function esAdminOSuperadmin(req) {
  const rol = (req.userRol || '').toLowerCase();
  return rol === 'adm' || rol === 'superadmin';
}

export const generarPassword = async (req, res, next) => {
  try {
    return res.status(200).json({ password: generarPasswordSegura() });
  } catch (error) {
    next(error);
  }
};

/**
 * Actualizar los datos de un usuario (solo admin/superadmin). A diferencia
 * de actualizarPerfilPropio, este endpoint opera sobre cualquier usuario
 * indicado por :id, no sobre req.userId.
 */
export const actualizarUsuarioAdmin = async (req, res, next) => {
  if (!esAdminOSuperadmin(req)) {
    return res.status(403).json({ message: 'Solo un administrador puede editar los datos de un usuario.' });
  }

  const { id } = req.params;
  const {
    nombre,
    apellidos,
    email,
    telefono,
    telefono_whatsapp,
    tipo_persona,
    dni,
    ruc,
    no_aviso_operacion,
    fecha_aviso_operacion,
    rep_legal
  } = req.body;

  try {
    if (!nombre || !nombre.trim() || !email || !email.trim()) {
      return res.status(400).json({ message: 'Nombre y correo electrónico son obligatorios.' });
    }

    const result = await query(
      `UPDATE public.usuarios SET
         nombre = $1,
         apellidos = $2,
         email = $3,
         telefono = $4,
         telefono_whatsapp = $5,
         tipo_persona = $6,
         dni = $7,
         ruc = $8,
         no_aviso_operacion = $9,
         fecha_aviso_operacion = $10,
         rep_legal = $11
       WHERE "idUsuario" = $12
       RETURNING "idUsuario", nombre, apellidos, email, telefono, telefono_whatsapp,
                 tipo_persona, dni, ruc, no_aviso_operacion, fecha_aviso_operacion, rep_legal, activo`,
      [
        nombre.trim(),
        apellidos ? apellidos.trim() : null,
        email.trim().toLowerCase(),
        telefono || null,
        !!telefono_whatsapp,
        tipo_persona || 'natural',
        dni || null,
        ruc || null,
        no_aviso_operacion || null,
        fecha_aviso_operacion || null,
        rep_legal || null,
        id
      ]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ message: 'Usuario no encontrado.' });
    }

    return res.status(200).json({ message: 'Usuario actualizado correctamente.', usuario: result.rows[0] });
  } catch (error) {
    if (error.code === '23505') {
      return res.status(409).json({ message: 'Ya existe un usuario con ese correo electrónico.' });
    }
    next(error);
  }
};

/**
 * Restablecer la contraseña de un usuario (solo admin/superadmin). Genera una
 * nueva contraseña aleatoria, obliga a cambiarla en el próximo login, y
 * devuelve la contraseña en texto plano junto al teléfono del usuario para
 * que el frontend arme el enlace de WhatsApp (wa.me) que la comparte.
 */
export const resetPasswordAdmin = async (req, res, next) => {
  if (!esAdminOSuperadmin(req)) {
    return res.status(403).json({ message: 'Solo un administrador puede restablecer la contraseña de un usuario.' });
  }

  const { id } = req.params;

  try {
    const usuarioRes = await query(
      'SELECT "idUsuario", nombre, email, telefono, telefono_whatsapp, activo FROM public.usuarios WHERE "idUsuario" = $1',
      [id]
    );
    if (usuarioRes.rows.length === 0) {
      return res.status(404).json({ message: 'Usuario no encontrado.' });
    }

    const nuevaPassword = generarPasswordSegura();
    const hash = await bcrypt.hash(nuevaPassword, 10);

    // Darle contraseña es darle acceso: si estaba inactivo (p. ej. creado «Solo registro», sin contraseña), se activa
    await query(
      'UPDATE public.usuarios SET password = $1, debe_cambiar_password = true, activo = true WHERE "idUsuario" = $2',
      [hash, id]
    );

    const usuario = usuarioRes.rows[0];
    liberarCuenta(usuario.idUsuario, usuario.email);

    // Fire-and-forget: además del enlace de WhatsApp que arma el frontend,
    // se envía la misma contraseña temporal por correo como canal adicional.
    if (usuario.email) {
      enviarCorreo({
        destinatario: usuario.email,
        asunto: 'Tu contraseña fue restablecida — AgroNet',
        texto: `Hola ${usuario.nombre},\n\nUn administrador restableció tu contraseña. Tu nueva contraseña temporal es: ${nuevaPassword}\n\nDeberás cambiarla al iniciar sesión.`,
        html: `<p>Hola ${escaparHtml(usuario.nombre)},</p><p>Un administrador restableció tu contraseña. Tu nueva contraseña temporal es: <strong>${escaparHtml(nuevaPassword)}</strong></p><p>Deberás cambiarla al iniciar sesión.</p>`
      }).catch((err) => console.error('Error enviando correo de reseteo de contraseña:', err.message));
    }

    return res.status(200).json({
      message: usuario.activo ? 'Contraseña restablecida correctamente.' : 'Contraseña restablecida. El usuario estaba inactivo y quedó activo: ya puede entrar.',
      activado: !usuario.activo,
      password: nuevaPassword,
      nombre: usuario.nombre,
      telefono: usuario.telefono,
      telefonoWhatsapp: usuario.telefono_whatsapp,
      emailEnviado: !!usuario.email
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Asignar una contraseña elegida por el superadmin (solo superadmin con firma
 * válida). body: { password, debeCambiar, notificar }.
 * - debeCambiar=true obliga a cambiarla en el próximo inicio de sesión.
 * - Se cierran las sesiones activas del usuario (la contraseña anterior deja de servir).
 * - notificar=true envía la nueva contraseña al correo del usuario.
 */
export const asignarPasswordAdmin = async (req, res, next) => {
  const { id } = req.params;
  const { debeCambiar = true, notificar = false } = req.body || {};
  // Sin espacios al inicio ni al final (el teclado del teléfono suele agregar uno)
  const password = typeof req.body?.password === 'string' ? req.body.password.trim() : req.body?.password;

  try {
    if ((req.userRol || '').toLowerCase() !== 'superadmin' || !(await esSuperadmin(req.userId))) {
      return res.status(403).json({ message: 'Solo el superadministrador puede asignar contraseñas.' });
    }
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
      return res.status(400).json({ message: 'La contraseña debe tener entre 8 y 128 caracteres.' });
    }
    if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
      return res.status(400).json({ message: 'La contraseña debe incluir letras y números.' });
    }

    const usuarioRes = await query(
      'SELECT "idUsuario", nombre, email, activo FROM public.usuarios WHERE "idUsuario" = $1',
      [id]
    );
    if (usuarioRes.rows.length === 0) {
      return res.status(404).json({ message: 'Usuario no encontrado.' });
    }
    const usuario = usuarioRes.rows[0];
    const forzar = debeCambiar !== false;

    const hash = await bcrypt.hash(password, 10);
    await query(
      // Darle contraseña es darle acceso: si estaba inactivo (creado «Solo registro»), se activa
      'UPDATE public.usuarios SET password = $1, debe_cambiar_password = $2, activo = true WHERE "idUsuario" = $3',
      [hash, forzar, id]
    );
    liberarCuenta(usuario.idUsuario, usuario.email);

    // La contraseña anterior deja de servir: se cierran sus sesiones abiertas
    // (excepto la del propio superadmin si se asigna a sí mismo).
    await query(
      `UPDATE public.sesiones SET activo = false, razon_salida = 'password_asignada_admin',
         duracion_segundos = EXTRACT(EPOCH FROM (NOW() - creado_en))::integer
       WHERE id_usuario = $1 AND activo = true AND token <> $2`,
      [id, (req.headers.authorization || '').split(' ')[1] || '']
    );

    let emailEnviado = false;
    if (notificar && usuario.email) {
      emailEnviado = true;
      const aviso = forzar ? 'Deberás cambiarla al iniciar sesión.' : 'Puedes cambiarla cuando quieras desde tu perfil.';
      enviarCorreo({
        destinatario: usuario.email,
        asunto: 'Se asignó una nueva contraseña a tu cuenta — AgroNet',
        texto: `Hola ${usuario.nombre},\n\nEl administrador asignó una nueva contraseña a tu cuenta: ${password}\n\n${aviso}`,
        html: `<p>Hola ${escaparHtml(usuario.nombre)},</p><p>El administrador asignó una nueva contraseña a tu cuenta: <strong>${escaparHtml(password)}</strong></p><p>${aviso}</p>`
      }).catch((err) => console.error('Error enviando correo de contraseña asignada:', err.message));
    }

    return res.status(200).json({
      message: (forzar
        ? 'Contraseña asignada. El usuario deberá cambiarla al iniciar sesión.'
        : 'Contraseña asignada. El usuario podrá entrar con ella sin cambiarla.')
        + (usuario.activo ? '' : ' Estaba inactivo y quedó activo.'),
      activado: !usuario.activo,
      debeCambiar: forzar,
      emailEnviado
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Activar/desactivar el acceso de un usuario (solo admin/superadmin). Un
 * usuario con activo=false no puede iniciar sesión (ver auth.controller.js
 * login, que filtra WHERE activo = true). Al bloquear el acceso, además se
 * cierran de inmediato todas sus sesiones activas — pensado para el botón
 * de "ubicación sospechosa" en Auditoría de Sesiones.
 */
export const toggleAccesoUsuario = async (req, res, next) => {
  if (!esAdminOSuperadmin(req)) {
    return res.status(403).json({ message: 'Solo un administrador puede activar/desactivar el acceso de un usuario.' });
  }

  const { id } = req.params;

  if (String(id) === String(req.userId)) {
    return res.status(400).json({ message: 'No puedes bloquear el acceso de tu propia cuenta.' });
  }

  try {
    const actual = await query('SELECT activo, email FROM public.usuarios WHERE "idUsuario" = $1', [id]);
    if (actual.rows.length === 0) {
      return res.status(404).json({ message: 'Usuario no encontrado.' });
    }

    const nuevoEstado = !actual.rows[0].activo;
    await query('UPDATE public.usuarios SET activo = $1 WHERE "idUsuario" = $2', [nuevoEstado, id]);
    if (nuevoEstado) liberarCuenta(id, actual.rows[0].email);

    if (!nuevoEstado) {
      await query(
        `UPDATE public.sesiones SET activo = false, razon_salida = 'cerrada_por_admin',
           duracion_segundos = EXTRACT(EPOCH FROM (NOW() - creado_en))::integer
         WHERE id_usuario = $1 AND activo = true`,
        [id]
      );
    }

    return res.status(200).json({
      message: nuevoEstado ? 'Acceso reactivado correctamente.' : 'Acceso bloqueado: el usuario ya no puede iniciar sesión y se cerraron sus sesiones activas.',
      activo: nuevoEstado
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/usuarios/:id/liberar-intentos (admin/superadmin): el usuario se equivocó varias veces y
 * quedó esperando («Demasiados intentos…»). Se borran sus intentos para que pruebe de inmediato.
 */
export const liberarIntentosUsuario = async (req, res, next) => {
  if (!esAdminOSuperadmin(req)) {
    return res.status(403).json({ message: 'Solo un administrador puede liberar los intentos de un usuario.' });
  }
  try {
    const u = await query('SELECT "idUsuario", nombre, email FROM public.usuarios WHERE "idUsuario" = $1', [req.params.id]);
    if (!u.rowCount) return res.status(404).json({ message: 'Usuario no encontrado.' });
    const quitados = liberarCuenta(u.rows[0].idUsuario, u.rows[0].email);
    registrarAuditoria({ idUsuario: req.userId, evento: 'INTENTOS_LIBERADOS', descripcion: `Liberó los intentos de ingreso de ${u.rows[0].email}`, ip: req.ip, userAgent: req.headers['user-agent'] }).catch(() => {});
    return res.status(200).json({ message: quitados ? `Listo: ${u.rows[0].nombre} ya puede intentar entrar de nuevo.` : `${u.rows[0].nombre} no tenía intentos bloqueados. Si no puede entrar, revise que esté activo o restablezca su contraseña.`, quitados });
  } catch (error) { next(error); }
};

/**
 * Enviar invitación por correo (solo admin/superadmin): solo notifica al
 * usuario con el enlace de acceso y su usuario (email). No toca su
 * contraseña actual — para eso existe el botón de reset de contraseña
 * aparte (resetPasswordAdmin).
 */
export const enviarInvitacionUsuario = async (req, res, next) => {
  if (!esAdminOSuperadmin(req)) {
    return res.status(403).json({ message: 'Solo un administrador puede enviar invitaciones.' });
  }

  const { id } = req.params;
  const { rolCodigo, capitulo } = req.body;

  try {
    const usuarioRes = await query(
      'SELECT "idUsuario", nombre, email FROM public.usuarios WHERE "idUsuario" = $1',
      [id]
    );
    if (usuarioRes.rows.length === 0) {
      return res.status(404).json({ message: 'Usuario no encontrado.' });
    }

    const usuario = usuarioRes.rows[0];
    if (!usuario.email) {
      return res.status(400).json({ message: 'El usuario no tiene un correo electrónico registrado.' });
    }

    const enlace = `${process.env.FRONTEND_URL || 'https://agro-steel-nine.vercel.app'}/login`;
    const contexto = capitulo
      ? ` al capítulo "${capitulo}"${rolCodigo ? ` con el rol ${String(rolCodigo).toUpperCase()}` : ''}`
      : '';

    try {
      await enviarCorreo({
        destinatario: usuario.email,
        asunto: 'Invitación a AgroNet',
        texto: `Hola ${usuario.nombre},\n\nSe te invitó a acceder al sistema AgroNet${contexto}.\n\nEnlace: ${enlace}\nUsuario: ${usuario.email}\n\nUsa tu contraseña habitual para iniciar sesión. Si la olvidaste, usa la opción "Olvidé mi contraseña" en la pantalla de acceso.`,
        html: `<p>Hola ${escaparHtml(usuario.nombre)},</p><p>Se te invitó a acceder al sistema <strong>AgroNet</strong>${escaparHtml(contexto)}.</p><p><a href="${enlace}">${enlace}</a></p><p>Usuario: <strong>${escaparHtml(usuario.email)}</strong></p><p>Usa tu contraseña habitual para iniciar sesión. Si la olvidaste, usa la opción "Olvidé mi contraseña" en la pantalla de acceso.</p>`
      });
    } catch (correoError) {
      console.error('Error enviando invitación:', correoError.message);
      return res.status(502).json({ message: 'No se pudo enviar el correo de invitación. Intenta nuevamente.' });
    }

    return res.status(200).json({ message: `Invitación enviada a ${usuario.email}${contexto}.` });
  } catch (error) {
    next(error);
  }
};

/**
 * Obtener los roles asignados a un usuario específico
 */
export const getRolesUsuario = async (req, res, next) => {
  const { id } = req.params;
  try {
    const { esGlobal, idCapitulo } = resolverScope(req);

    if (!esGlobal && idCapitulo == null) {
      return res.status(403).json({
        message: 'Su sesión no tiene un capítulo asociado. Vuelva a iniciar sesión y seleccione un perfil válido.'
      });
    }

    // Un rol no global solo ve las asignaciones de su propio capítulo.
    const result = await query(
      `SELECT
         ur.id_registro AS "idRegistro",
         ur.id_usuario AS "idUsuario",
         ur.id_rol AS "idRol",
         ur.id_capitulo AS "idCapitulo",
         c.nombre_capitulo AS "nombreCapitulo",
         ur.activo,
         ur.fecha_creacion AS "fechaCreacion",
         cr.codigo,
         cr.descripcion
       FROM public.usuario_rol ur
       JOIN public.catalogo_rol cr ON ur.id_rol = cr.idrol
       LEFT JOIN public.capitulo c ON c.id_capitulo = ur.id_capitulo
       WHERE ur.id_usuario = $1
         AND ($2::int IS NULL OR ur.id_capitulo = $2::int)
       ORDER BY ur.id_registro ASC`,
      [id, esGlobal ? null : idCapitulo]
    );

    return res.status(200).json(result.rows);
  } catch (error) {
    next(error);
  }
};

/**
 * Obtener catálogo completo de roles
 */
export const getCatalogoRoles = async (req, res, next) => {
  try {
    // 'superadmin' se excluye a propósito: no es un rol elegible desde esta
    // lista. Otorgarlo requiere el proceso de aprovisionamiento firmado
    // (scripts/provision-superuser.js), no una simple asignación en
    // usuario_rol (ver Fase 1, regla 10).
    const result = await query(
      `SELECT idrol AS "idRol", idrol, codigo, descripcion, activo
       FROM public.catalogo_rol
       WHERE (activo = true OR activo IS NULL)
         AND codigo <> 'superadmin'
       ORDER BY idrol ASC`
    );
    return res.status(200).json(result.rows);
  } catch (error) {
    next(error);
  }
};

/**
 * Asignar un rol a un usuario
 */
export const asignarRolUsuario = async (req, res, next) => {
  const { id } = req.params;
  const { idRol, idCapitulo } = req.body;

  if (!idRol) {
    return res.status(400).json({ message: 'El ID del rol es obligatorio.' });
  }

  try {
    const { esGlobal, idCapitulo: capituloSesion } = resolverScope(req);

    // Un rol no global solo puede asignar roles dentro de su propio capítulo.
    // Si no envía capítulo, se fuerza el de su sesión (no puede elegir otro).
    const capituloDestino = esGlobal
      ? (idCapitulo != null ? Number(idCapitulo) : null)
      : capituloSesion;

    if (!esGlobal) {
      if (capituloSesion == null) {
        return res.status(403).json({
          message: 'Su sesión no tiene un capítulo asociado. No puede asignar roles.'
        });
      }
      if (idCapitulo && !puedeAccederCapitulo(req, idCapitulo)) {
        return res.status(403).json({
          message: 'No puede asignar roles en un capítulo distinto al suyo.'
        });
      }
    }

    // Validar que el rol exista y esté activo en el catálogo
    const rolCatalogo = await resolverRol({ idRol });
    if (!rolCatalogo) {
      return res.status(400).json({ message: 'El rol indicado no existe o está inactivo en el catálogo de roles.' });
    }

    // 'superadmin' no se otorga por esta vía (ver crearUsuario más arriba).
    if (rolCatalogo.codigo === 'superadmin') {
      return res.status(400).json({
        message: 'El rol SUPERADMIN no se puede asignar desde aquí. Requiere el proceso de aprovisionamiento firmado.'
      });
    }

    // La duplicidad se evalúa por (usuario, rol, capítulo): el mismo rol en otro
    // capítulo es una asignación distinta y válida.
    const checkRes = await query(
      `SELECT id_registro, activo FROM public.usuario_rol
       WHERE id_usuario = $1 AND id_rol = $2 AND id_capitulo IS NOT DISTINCT FROM $3`,
      [id, rolCatalogo.idrol, capituloDestino]
    );

    if (checkRes.rows.length > 0) {
      const existente = checkRes.rows[0];
      if (existente.activo) {
        return res.status(409).json({ message: 'El usuario ya tiene este rol asignado en este capítulo.' });
      }
      await query(
        `UPDATE public.usuario_rol SET activo = true WHERE id_registro = $1`,
        [existente.id_registro]
      );
      return res.status(200).json({ message: 'El rol fue reasignado y activado para el usuario.' });
    }

    await query(
      `INSERT INTO public.usuario_rol (id_usuario, id_rol, id_capitulo, activo, fecha_creacion, creado_por)
       VALUES ($1, $2, $3, true, CURRENT_DATE, $4)`,
      [id, rolCatalogo.idrol, capituloDestino, req.userId || null]
    );

    return res.status(201).json({ message: 'Rol asignado exitosamente al usuario.' });
  } catch (error) {
    next(error);
  }
};

/**
 * Alternar estado Activo / Inactivo del rol asignado a un usuario
 */
export const toggleEstadoRolUsuario = async (req, res, next) => {
  const { idRegistro } = req.params;
  try {
    const checkRes = await query('SELECT id_registro, activo, id_capitulo FROM public.usuario_rol WHERE id_registro = $1', [idRegistro]);
    if (checkRes.rows.length === 0) {
      return res.status(404).json({ message: 'Asignación de rol no encontrada.' });
    }

    // Un rol no global no puede tocar asignaciones de otro capítulo.
    if (!puedeAccederCapitulo(req, checkRes.rows[0].id_capitulo)) {
      return res.status(403).json({
        message: 'No puede modificar asignaciones de rol de un capítulo distinto al suyo.'
      });
    }

    const nuevoEstado = !checkRes.rows[0].activo;
    await query('UPDATE public.usuario_rol SET activo = $1 WHERE id_registro = $2', [nuevoEstado, idRegistro]);

    return res.status(200).json({
      message: `Rol ${nuevoEstado ? 'activado' : 'desactivado'} para el usuario.`,
      activo: nuevoEstado
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Eliminar una asignación de rol de usuario
 */
export const eliminarRolUsuario = async (req, res, next) => {
  const { idRegistro } = req.params;
  try {
    const checkRes = await query('SELECT id_registro, id_capitulo FROM public.usuario_rol WHERE id_registro = $1', [idRegistro]);
    if (checkRes.rows.length === 0) {
      return res.status(404).json({ message: 'Asignación de rol no encontrada.' });
    }

    // Un rol no global no puede eliminar asignaciones de otro capítulo.
    if (!puedeAccederCapitulo(req, checkRes.rows[0].id_capitulo)) {
      return res.status(403).json({
        message: 'No puede eliminar asignaciones de rol de un capítulo distinto al suyo.'
      });
    }

    await query('DELETE FROM public.usuario_rol WHERE id_registro = $1', [idRegistro]);

    return res.status(200).json({ message: 'Rol removido del usuario exitosamente.' });
  } catch (error) {
    next(error);
  }
};

/**
 * Actualizar los datos de contacto/personales del usuario autenticado.
 * No permite tocar email, contraseña ni rol (eso pasa por otros flujos).
 */
export const actualizarPerfilPropio = async (req, res, next) => {
  // tipo_sangre ya no se acepta: es un dato de salud (sensible, Ley 81) sin finalidad necesaria.
  const { nombre, telefono, telefono_whatsapp, ocupacion, fecha_nacimiento, tipo_persona, dni } = req.body;
  const userId = req.userId;

  try {
    if (!nombre || !nombre.trim()) {
      return res.status(400).json({ message: 'El nombre es obligatorio.' });
    }

    const result = await query(
      `UPDATE public.usuarios SET
         nombre = $1,
         telefono = $2,
         telefono_whatsapp = $3,
         ocupacion = $4,
         fecha_nacimiento = $5,
         tipo_persona = $6,
         dni = $7
       WHERE "idUsuario" = $8
       RETURNING "idUsuario", nombre, email, rol, telefono, telefono_whatsapp, direccion, ocupacion,
                 fecha_nacimiento, tipo_persona, dni, activo,
                 debe_cambiar_password, two_factor_enabled, avatar`,
      [
        nombre.trim(),
        telefono || null,
        !!telefono_whatsapp,
        ocupacion || null,
        fecha_nacimiento || null,
        tipo_persona || null,
        dni || null,
        userId
      ]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ message: 'Usuario no encontrado.' });
    }

    const usuario = result.rows[0];

    return res.status(200).json({
      message: 'Perfil actualizado exitosamente.',
      usuario: {
        idUsuario: usuario.idUsuario,
        nombre: usuario.nombre,
        email: usuario.email,
        rol: usuario.rol,
        telefono: usuario.telefono,
        telefonoWhatsapp: usuario.telefono_whatsapp,
        direccion: usuario.direccion,
        ocupacion: usuario.ocupacion,
        fechaNacimiento: usuario.fecha_nacimiento,
        tipoPersona: usuario.tipo_persona,
        dni: usuario.dni,
        debeCambiarPassword: usuario.debe_cambiar_password,
        twoFactorEnabled: usuario.two_factor_enabled,
        avatar: usuario.avatar || null
      }
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Actualizar avatar del usuario autenticado (base64)
 */
export const actualizarAvatar = async (req, res, next) => {
  const { avatar } = req.body;
  const userId = req.userId;

  try {
    if (!avatar) {
      return res.status(400).json({ message: 'El campo avatar es obligatorio.' });
    }

    // Validar que sea base64 de imagen (data:image/...;base64,...)
    const base64Regex = /^data:image\/(jpeg|jpg|png|gif|webp);base64,/;
    if (!base64Regex.test(avatar)) {
      return res.status(400).json({ message: 'Formato de imagen inválido. Se esperaba base64 de imagen.' });
    }

    // Limitar tamaño ~2MB en base64
    const base64Data = avatar.split(',')[1] || '';
    const sizeBytes = Buffer.byteLength(base64Data, 'base64');
    const maxBytes = 2 * 1024 * 1024; // 2 MB
    if (sizeBytes > maxBytes) {
      return res.status(400).json({ message: 'La imagen es demasiado grande. El límite es 2 MB.' });
    }

    await query(
      'UPDATE public.usuarios SET avatar = $1 WHERE "idUsuario" = $2',
      [avatar, userId]
    );

    // Devolver usuario actualizado
    const result = await query(
      `SELECT "idUsuario", nombre, apellidos, email, rol, telefono, activo, tipo_persona, dni, ruc,
              no_aviso_operacion, fecha_aviso_operacion, rep_legal, fecha_creacion, avatar
       FROM public.usuarios WHERE "idUsuario" = $1`,
      [userId]
    );

    return res.status(200).json({
      message: 'Avatar actualizado exitosamente.',
      usuario: result.rows[0]
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Eliminar avatar del usuario autenticado
 */
export const eliminarAvatar = async (req, res, next) => {
  const userId = req.userId;
  try {
    await query('UPDATE public.usuarios SET avatar = NULL WHERE "idUsuario" = $1', [userId]);
    return res.status(200).json({ message: 'Avatar eliminado exitosamente.' });
  } catch (error) {
    next(error);
  }
};


// ---------------------------------------------------------------------------
// Margen de ganancia deseado (Mi perfil): con él cada venta propone el precio
// mínimo = costo ÷ (1 − margen) + gastos de la venta. En cada venta se puede
// cambiar solo para esa venta.
// ---------------------------------------------------------------------------
export const MARGEN_VENTA_DEFECTO = 25;
let margenListo = null;
function asegurarMargen() {
  margenListo ??= query(
    `ALTER TABLE public.usuarios ADD COLUMN IF NOT EXISTS margen_venta numeric(5,2) NOT NULL DEFAULT ${MARGEN_VENTA_DEFECTO}
       CHECK (margen_venta >= 0 AND margen_venta < 100)`
  ).catch(e => { margenListo = null; throw e; });
  return margenListo;
}

/** GET /api/usuarios/margen-venta */
export const getMargenVenta = async (req, res, next) => {
  try {
    await asegurarMargen();
    const r = await query('SELECT margen_venta::float AS margen FROM public.usuarios WHERE "idUsuario" = $1', [req.userId]);
    return res.status(200).json({ margen: r.rows[0]?.margen ?? MARGEN_VENTA_DEFECTO });
  } catch (error) {
    next(error);
  }
};

/** PUT /api/usuarios/margen-venta { margen } */
export const guardarMargenVenta = async (req, res, next) => {
  try {
    const margen = Math.round(Number(req.body?.margen) * 100) / 100;
    if (!(margen >= 0 && margen <= 90)) return res.status(400).json({ message: 'El margen debe estar entre 0 y 90 %.' });
    await asegurarMargen();
    await query('UPDATE public.usuarios SET margen_venta = $1 WHERE "idUsuario" = $2', [margen, req.userId]);
    return res.status(200).json({ margen, message: `Margen de ganancia guardado: ${margen} %.` });
  } catch (error) {
    next(error);
  }
};
