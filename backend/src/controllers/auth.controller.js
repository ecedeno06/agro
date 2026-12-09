import bcrypt from 'bcrypt';
import { authenticator } from 'otplib';
import QRCode from 'qrcode';
import { query } from '../db.js';
import { createSession } from './session.helper.js';
import { obtenerIpCliente } from '../helpers/geoip.helper.js';
import { esSuperadmin } from '../security/superuser.service.js';
import { registrarAuditoria } from '../security/auditoria.service.js';
import { enviarCorreo, escaparHtml } from '../utils/correo.js';
import { emitirTicket, ticketValido, consumirTicket } from '../security/ticket-login.js';
import { cifrarSecreto2FA, descifrarSecreto2FA, normalizarFrase } from '../security/cifrado-2fa.js';
import { politica } from '../security/politica-password.js';

/** Secreto TOTP cifrado (security/cifrado-2fa.js). */
const encrypt = cifrarSecreto2FA;
const decrypt = descifrarSecreto2FA;

/** Auditoría de eventos de doble factor (no interrumpe la respuesta si falla). */
function auditar2FA(req, idUsuario, evento, descripcion) {
  registrarAuditoria({ idUsuario, evento, descripcion, ip: req.ip, userAgent: req.headers['user-agent'] }).catch(() => {});
}

/** ¿El usuario (o el rol con que entró) tiene el doble factor obligatorio? */
export async function exige2FA(idUsuario, rolId) {
  const r = await query(
    `SELECT COALESCE(u.exige_2fa, false)
             OR COALESCE((SELECT cr.exige_2fa FROM public.catalogo_rol cr WHERE cr.idrol = $2), false) AS exige
     FROM public.usuarios u WHERE u."idUsuario" = $1`,
    [idUsuario, rolId ?? null]
  );
  return Boolean(r.rows[0]?.exige);
}

async function getUserRoles(idUsuario) {
  try {
    const rolesResult = await query(
      `SELECT 
         ur.id_registro,
         ur.id_capitulo,
         c.nombre_capitulo,
         ur.id_rol,
         cr.codigo AS codigo_rol,
         cr.descripcion AS rol_descripcion
       FROM public.usuario_rol ur
       JOIN public.catalogo_rol cr ON ur.id_rol = cr.idrol
       LEFT JOIN public.capitulo c ON ur.id_capitulo = c.id_capitulo
       WHERE ur.id_usuario = $1 AND ur.activo = true AND cr.activo = true`,
      [idUsuario]
    );
    return rolesResult.rows.map(r => ({
      idRegistro: Number(r.id_registro),
      idCapitulo: r.id_capitulo ? Number(r.id_capitulo) : null,
      nombreCapitulo: r.nombre_capitulo || null,
      idRol: Number(r.id_rol),
      rol: r.codigo_rol,
      descripcion: r.rol_descripcion
    }));
  } catch (error) {
    console.error('Error al obtener roles de usuario:', error.message);
    return [];
  }
}

/**
 * Verifica identidad firmada para SUPERADMIN y filtra el rol si no es válida.
 * Modifica el array userRoles in-place.
 * @returns {Promise<boolean>} isSuperadmin
 */
async function verificarIdentidadSuperadmin(userRoles, idUsuario, req) {
  const tieneSuperadmin = userRoles.some(r => r.rol === 'superadmin');
  if (!tieneSuperadmin) return false;

  const firmaValida = await esSuperadmin(idUsuario);
  if (firmaValida) {
    await registrarAuditoria({
      idUsuario,
      evento: 'LOGIN_SUPERADMIN',
      descripcion: 'Inicio de sesión con identidad SUPERADMIN verificada',
      ip: req.ip,
      userAgent: req.headers['user-agent']
    });
    return true;
  }

  // Firma inválida: retirar el rol SUPERADMIN de los roles efectivos
  const idx = userRoles.findIndex(r => r.rol === 'superadmin');
  if (idx !== -1) userRoles.splice(idx, 1);

  await registrarAuditoria({
    idUsuario,
    evento: 'SUPERADMIN_SIN_FIRMA_VALIDA',
    descripcion: 'Tiene rol SUPERADMIN en usuario_rol pero no hay identidad firmada válida',
    ip: req.ip,
    userAgent: req.headers['user-agent']
  });

  return false;
}

export const login = async (req, res, next) => {
  const { email, password } = req.body;

  try {
    if (!email || !password) {
      return res.status(400).json({ message: 'El correo y la contraseña son obligatorios.' });
    }

    // Buscar al usuario en la base de datos (con idUsuario en camelCase)
    const result = await query(
      'SELECT "idUsuario", nombre, email, password, rol, activo, debe_cambiar_password, two_factor_enabled, two_factor_secret FROM usuarios WHERE LOWER(TRIM(email)) = LOWER(TRIM($1)) AND activo = true ORDER BY "idUsuario" LIMIT 1',
      [email]
    );

    if (result.rows.length === 0) {
      // Usuario inactivo con la contraseña correcta: se le dice por qué no entra (con otra contraseña, el mensaje es el genérico)
      const inactivo = await query(
        'SELECT password FROM usuarios WHERE LOWER(TRIM(email)) = LOWER(TRIM($1)) AND activo = false ORDER BY "idUsuario" LIMIT 1', [email]);
      if (inactivo.rows[0]?.password && await bcrypt.compare(password, inactivo.rows[0].password)) {
        return res.status(403).json({ message: 'Su usuario está inactivo. Pida a la administración de su capítulo que lo active.', usuarioInactivo: true });
      }
      return res.status(401).json({ message: 'Credenciales inválidas.' });
    }

    const usuario = result.rows[0];

    // Verificar la contraseña (si no coincide, se prueba sin espacios al inicio o al final: el teclado del teléfono suele agregarlos)
    const match = await bcrypt.compare(password, usuario.password)
      || (password.trim() !== password && password.trim().length > 0 && await bcrypt.compare(password.trim(), usuario.password));
    if (!match) {
      return res.status(401).json({ message: 'Credenciales inválidas.' });
    }

    // Si el doble factor está activado, detener el login y solicitar OTP
    if (usuario.two_factor_enabled && usuario.two_factor_secret) {
      return res.status(200).json({
        message: 'Se requiere verificación de doble factor (2FA).',
        requires2FA: true,
        idUsuario: usuario.idUsuario,
        // Prueba de que la contraseña ya se verificó; exigida por /2fa/verify-login
        ticket: emitirTicket(usuario.idUsuario, 'password'),
        usuario: {
          idUsuario: usuario.idUsuario,
          nombre: usuario.nombre,
          email: usuario.email,
          rol: usuario.rol
        }
      });
    }

    // Consultar roles asignados en usuario_rol
    const userRoles = await getUserRoles(usuario.idUsuario);

    // Verificar identidad firmada si tiene rol SUPERADMIN
    const isSuperadmin = await verificarIdentidadSuperadmin(userRoles, usuario.idUsuario, req);

    // Si tiene múltiples roles asignados, requerir selección de rol
    if (userRoles.length > 1) {
      return res.status(200).json({
        message: 'Seleccione un perfil de acceso.',
        requiresRolSelection: true,
        idUsuario: usuario.idUsuario,
        roles: userRoles,
        isSuperadmin,
        // Prueba de autenticación completa; exigida por /select-rol
        ticket: emitirTicket(usuario.idUsuario, 'completo')
      });
    }

    // Si tiene un único rol asignado en usuario_rol
    const activeRole = userRoles.length === 1 ? userRoles[0] : null;
    const activeRoleCode = activeRole ? activeRole.rol : usuario.rol;

    // Registrar sesión en la base de datos con el rol activo y su capítulo
    const { token, expiresIn } = await createSession(
      usuario.idUsuario,
      activeRoleCode,
      activeRole ? activeRole.idCapitulo : null,
      obtenerIpCliente(req)
    );

    return res.status(200).json({
      message: 'Inicio de sesión exitoso.',
      token,
      usuario: {
        idUsuario: usuario.idUsuario,
        nombre: usuario.nombre,
        email: usuario.email,
        rol: activeRole ? activeRole.rol : usuario.rol,
        rolDescripcion: activeRole ? activeRole.descripcion : null,
        idCapitulo: activeRole ? activeRole.idCapitulo : null,
        nombreCapitulo: activeRole ? activeRole.nombreCapitulo : null,
        debeCambiarPassword: usuario.debe_cambiar_password,
        isSuperadmin
      },
      expiresIn
    });

  } catch (error) {
    next(error);
  }
};

export const me = async (req, res, next) => {
  try {
    const result = await query(
      `SELECT "idUsuario", nombre, email, rol, telefono, telefono_whatsapp, activo, debe_cambiar_password, two_factor_enabled, avatar,
              (two_factor_frase_hash IS NOT NULL) AS tiene_frase_2fa,
              direccion, ocupacion, fecha_nacimiento, tipo_persona, dni
       FROM usuarios WHERE "idUsuario" = $1 AND activo = true`,
      [req.userId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ message: 'Usuario no encontrado.' });
    }

    const usuario = result.rows[0];
    const activeRol = req.userRol || usuario.rol;

    // Verificar identidad firmada si el rol activo es SUPERADMIN
    const isSuperadmin = (activeRol === 'superadmin')
      ? await esSuperadmin(usuario.idUsuario)
      : false;

    return res.status(200).json({
      usuario: {
        idUsuario: usuario.idUsuario,
        nombre: usuario.nombre,
        email: usuario.email,
        rol: activeRol,
        telefono: usuario.telefono,
        telefonoWhatsapp: usuario.telefono_whatsapp,
        direccion: usuario.direccion,
        ocupacion: usuario.ocupacion,
        fechaNacimiento: usuario.fecha_nacimiento,
        tipoPersona: usuario.tipo_persona,
        dni: usuario.dni,
        debeCambiarPassword: usuario.debe_cambiar_password,
        twoFactorEnabled: usuario.two_factor_enabled,
        tieneFrase2FA: usuario.tiene_frase_2fa,
        exige2FA: await exige2FA(usuario.idUsuario, req.userRolId),
        avatar: usuario.avatar || null,
        isSuperadmin
      }
    });
  } catch (error) {
    next(error);
  }
};

export const setup2FA = async (req, res, next) => {
  // Requiere sesión (authMiddleware): se usa el usuario autenticado, no el del body.
  const idUsuario = req.userId;

  try {
    const userResult = await query(
      'SELECT email FROM public.usuarios WHERE "idUsuario" = $1',
      [idUsuario]
    );

    if (userResult.rowCount === 0) {
      return res.status(404).json({ message: 'Usuario no encontrado' });
    }

    const user = userResult.rows[0];

    // Generar clave secreta TOTP única
    const secret = authenticator.generateSecret();

    // Crear la URI estándar para el enrolamiento en el autenticador
    const otpauth = authenticator.keyuri(user.email, 'AgroAzuero', secret);

    // Generar imagen QR en Base64
    QRCode.toDataURL(otpauth, (err, qrCode) => {
      if (err) {
        return res.status(500).json({ message: 'Error al generar código QR' });
      }
      return res.json({
        secret,
        qrCode
      });
    });

  } catch (error) {
    next(error);
  }
};

export const enable2FA = async (req, res, next) => {
  const idUsuario = req.userId;
  const { secret, code } = req.body;
  const frase = normalizarFrase(req.body?.frase);

  if (!secret || !code) {
    return res.status(400).json({ message: 'El secreto y el código de verificación son requeridos' });
  }
  if (frase.length < 4 || frase.length > 100) {
    return res.status(400).json({ message: 'Escriba una frase de recuperación de 4 a 100 caracteres.' });
  }

  try {
    // No se puede reemplazar un 2FA activo: primero debe desactivarse con un código válido.
    const actual = await query('SELECT two_factor_enabled FROM public.usuarios WHERE "idUsuario" = $1', [idUsuario]);
    if (actual.rows[0]?.two_factor_enabled) {
      return res.status(409).json({ message: 'El doble factor ya está activo. Desactívelo primero para configurarlo de nuevo.' });
    }

    // Validar el código TOTP ingresado
    const isValid = authenticator.check(code, secret);

    if (!isValid) {
      return res.status(400).json({ message: 'Código de verificación incorrecto' });
    }

    // Encriptar el secret key antes de guardarlo en Supabase
    const encryptedSecret = encrypt(secret);

    const fraseHash = await bcrypt.hash(frase, 10);
    await query(
      'UPDATE public.usuarios SET two_factor_secret = $1, two_factor_enabled = true, two_factor_frase_hash = $3 WHERE "idUsuario" = $2',
      [encryptedSecret, idUsuario, fraseHash]
    );
    auditar2FA(req, idUsuario, '2FA_ACTIVADO', 'Activó la verificación en dos pasos (con frase de recuperación).');

    return res.json({ success: true, message: 'Autenticación de doble factor activada correctamente' });

  } catch (error) {
    next(error);
  }
};

export const disable2FA = async (req, res, next) => {
  const idUsuario = req.userId;
  const { code } = req.body;

  if (!code) {
    return res.status(400).json({ message: 'El código de verificación es requerido' });
  }

  try {
    // Obtener el secreto encriptado del usuario
    const userResult = await query(
      'SELECT two_factor_secret, two_factor_enabled FROM public.usuarios WHERE "idUsuario" = $1 AND activo = true',
      [idUsuario]
    );

    if (userResult.rowCount === 0) {
      return res.status(404).json({ message: 'Usuario no encontrado o inactivo' });
    }

    const user = userResult.rows[0];

    if (!user.two_factor_enabled || !user.two_factor_secret) {
      return res.status(400).json({ message: 'El doble factor no está habilitado para este usuario' });
    }
    if (await exige2FA(idUsuario, req.userRolId)) {
      return res.status(400).json({ message: 'Su rol o su cuenta exige la verificación en dos pasos: no se puede desactivar.' });
    }

    // Desencriptar el secreto y verificar el código TOTP
    const secret = decrypt(user.two_factor_secret);
    const isValid = authenticator.check(code, secret);

    if (!isValid) {
      return res.status(400).json({ message: 'Código de verificación incorrecto. No se desactivó el 2FA.' });
    }

    // Desactivar
    await query(
      'UPDATE public.usuarios SET two_factor_secret = NULL, two_factor_enabled = false, two_factor_frase_hash = NULL WHERE "idUsuario" = $1',
      [idUsuario]
    );
    auditar2FA(req, idUsuario, '2FA_DESACTIVADO', 'Desactivó la verificación en dos pasos.');

    return res.json({ success: true, message: 'Autenticación de doble factor desactivada correctamente' });

  } catch (error) {
    next(error);
  }
};

/** POST /api/auth/2fa/frase { code, frase } — registra o cambia la frase de recuperación (2FA activo). */
export const guardarFrase2FA = async (req, res, next) => {
  const idUsuario = req.userId;
  const frase = normalizarFrase(req.body?.frase);
  const code = String(req.body?.code || '').trim();
  if (!code) return res.status(400).json({ message: 'El código de verificación es requerido.' });
  if (frase.length < 4 || frase.length > 100) return res.status(400).json({ message: 'Escriba una frase de recuperación de 4 a 100 caracteres.' });
  try {
    const u = (await query('SELECT two_factor_enabled, two_factor_secret, (two_factor_frase_hash IS NOT NULL) AS tenia FROM public.usuarios WHERE "idUsuario" = $1 AND activo = true', [idUsuario])).rows[0];
    if (!u?.two_factor_enabled || !u.two_factor_secret) return res.status(400).json({ message: 'Primero active la verificación en dos pasos.' });
    if (!authenticator.check(code, decrypt(u.two_factor_secret))) return res.status(400).json({ message: 'Código de verificación incorrecto.' });
    await query('UPDATE public.usuarios SET two_factor_frase_hash = $2 WHERE "idUsuario" = $1', [idUsuario, await bcrypt.hash(frase, 10)]);
    auditar2FA(req, idUsuario, u.tenia ? '2FA_FRASE_CAMBIADA' : '2FA_FRASE_REGISTRADA', u.tenia ? 'Cambió su frase de recuperación del 2FA.' : 'Registró su frase de recuperación del 2FA.');
    return res.json({ message: 'Frase de recuperación guardada.' });
  } catch (error) { next(error); }
};

export const verifyLogin2FA = async (req, res, next) => {
  const { idUsuario, code, ticket } = req.body;

  if (!idUsuario || !code) {
    return res.status(400).json({ message: 'ID de usuario y código son requeridos' });
  }
  // Sin el ticket emitido al validar la contraseña, el código 2FA no basta.
  if (!ticketValido(ticket, idUsuario, 'password')) {
    return res.status(401).json({ message: 'La verificación expiró. Inicie sesión nuevamente.' });
  }

  try {
    const userResult = await query(
      'SELECT "idUsuario", nombre, email, two_factor_secret, two_factor_enabled, debe_cambiar_password FROM public.usuarios WHERE "idUsuario" = $1 AND activo = true',
      [idUsuario]
    );

    if (userResult.rowCount === 0) {
      return res.status(404).json({ message: 'Usuario no encontrado o inactivo' });
    }

    const user = userResult.rows[0];

    if (!user.two_factor_enabled || !user.two_factor_secret) {
      return res.status(400).json({ message: 'Doble factor no está configurado para este usuario' });
    }

    // Desencriptar el secreto de Supabase
    const secret = decrypt(user.two_factor_secret);

    // Verificar el código actual
    const isValid = authenticator.check(code, secret);

    if (!isValid) {
      return res.status(400).json({ message: 'Código de verificación incorrecto' });
    }

    // Código válido: el ticket de contraseña ya no sirve
    consumirTicket(ticket);

    // Verificar si tiene múltiples roles
    const userRoles = await getUserRoles(user.idUsuario);

    // Verificar identidad firmada si tiene rol SUPERADMIN
    const isSuperadmin = await verificarIdentidadSuperadmin(userRoles, user.idUsuario, req);

    if (userRoles.length > 1) {
      return res.status(200).json({
        message: 'Seleccione un perfil de acceso.',
        requiresRolSelection: true,
        idUsuario: user.idUsuario,
        roles: userRoles,
        isSuperadmin,
        ticket: emitirTicket(user.idUsuario, 'completo')
      });
    }

    const activeRole = userRoles.length === 1 ? userRoles[0] : null;
    const activeRoleCode = activeRole ? activeRole.rol : user.rol;

    // Código válido: registrar sesión en la base de datos con el rol activo y su capítulo
    const { token, expiresIn } = await createSession(
      user.idUsuario,
      activeRoleCode,
      activeRole ? activeRole.idCapitulo : null,
      obtenerIpCliente(req)
    );

    return res.json({
      success: true,
      token,
      usuario: {
        idUsuario: user.idUsuario,
        nombre: user.nombre,
        email: user.email,
        rol: activeRole ? activeRole.rol : user.rol,
        rolDescripcion: activeRole ? activeRole.descripcion : null,
        idCapitulo: activeRole ? activeRole.idCapitulo : null,
        nombreCapitulo: activeRole ? activeRole.nombreCapitulo : null,
        debeCambiarPassword: user.debe_cambiar_password,
        isSuperadmin
      },
      expiresIn
    });

  } catch (error) {
    next(error);
  }
};

export const selectRol = async (req, res, next) => {
  const { idUsuario, rol, idRegistro, idCapitulo, ticket } = req.body;

  if (!idUsuario) {
    return res.status(400).json({ message: 'El ID de usuario es requerido.' });
  }
  // Solo quien ya pasó contraseña (y 2FA si aplica) puede elegir rol y obtener sesión.
  if (!ticketValido(ticket, idUsuario, 'completo')) {
    return res.status(401).json({ message: 'La verificación expiró. Inicie sesión nuevamente.' });
  }

  try {
    const userResult = await query(
      'SELECT "idUsuario", nombre, email, rol, activo, debe_cambiar_password FROM usuarios WHERE "idUsuario" = $1 AND activo = true',
      [idUsuario]
    );

    if (userResult.rows.length === 0) {
      return res.status(404).json({ message: 'Usuario no encontrado.' });
    }

    const usuario = userResult.rows[0];
    const userRoles = await getUserRoles(usuario.idUsuario);

    let selectedRole = userRoles.find(r => 
      (idRegistro && r.idRegistro === Number(idRegistro)) ||
      (r.rol === rol && (!idCapitulo || r.idCapitulo === Number(idCapitulo)))
    );

    if (!selectedRole && userRoles.length > 0) {
      selectedRole = userRoles.find(r => r.rol === rol) || userRoles[0];
    }

    const chosenRoleCode = selectedRole ? selectedRole.rol : (rol || usuario.rol);

    // Verificar identidad firmada si se selecciona SUPERADMIN
    let isSuperadmin = false;
    if (chosenRoleCode === 'superadmin') {
      isSuperadmin = await esSuperadmin(usuario.idUsuario);
      if (!isSuperadmin) {
        await registrarAuditoria({
          idUsuario: usuario.idUsuario,
          evento: 'SUPERADMIN_SIN_FIRMA_VALIDA',
          descripcion: 'Intentó seleccionar rol SUPERADMIN sin identidad firmada',
          ip: req.ip,
          userAgent: req.headers['user-agent']
        });
        return res.status(403).json({
          message: 'No tiene autorización para el perfil SUPERADMIN.'
        });
      }
    }

    // El capítulo se toma del rol seleccionado en usuario_rol, nunca del body,
    // para evitar que el cliente pueda escalar a otro capítulo.
    consumirTicket(ticket);
    const { token, expiresIn } = await createSession(
      usuario.idUsuario,
      chosenRoleCode,
      selectedRole ? selectedRole.idCapitulo : null,
      obtenerIpCliente(req)
    );

    return res.status(200).json({
      message: 'Rol seleccionado exitosamente.',
      token,
      usuario: {
        idUsuario: usuario.idUsuario,
        nombre: usuario.nombre,
        email: usuario.email,
        rol: selectedRole ? selectedRole.rol : (rol || usuario.rol),
        rolDescripcion: selectedRole ? selectedRole.descripcion : null,
        idCapitulo: selectedRole ? selectedRole.idCapitulo : null,
        nombreCapitulo: selectedRole ? selectedRole.nombreCapitulo : null,
        debeCambiarPassword: usuario.debe_cambiar_password,
        isSuperadmin
      },
      expiresIn
    });
  } catch (error) {
    next(error);
  }
};

export const logout = async (req, res, next) => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(400).json({ message: 'Token no proporcionado' });
  }

  const token = authHeader.split(' ')[1];
  const { razon } = req.body || {};
  const razonSalida = razon || 'logout_usuario';

  try {
    await query(
      `UPDATE public.sesiones 
       SET activo = false, 
           razon_salida = $1, 
           duracion_segundos = EXTRACT(EPOCH FROM (NOW() - creado_en))::integer
       WHERE token = $2`,
      [razonSalida, token]
    );

    return res.json({ success: true, message: 'Sesión cerrada correctamente en base de datos.' });
  } catch (error) {
    next(error);
  }
};

export const refreshSession = async (req, res, next) => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(400).json({ message: 'Token no proporcionado' });
  }

  const token = authHeader.split(' ')[1];

  try {
    const result = await query(
      'SELECT token FROM public.sesiones WHERE token = $1 AND activo = true AND expira_en > NOW()',
      [token]
    );

    if (result.rowCount === 0) {
      return res.status(401).json({ message: 'Sesión expirada o inválida' });
    }

    const newExpiry = new Date();
    newExpiry.setHours(newExpiry.getHours() + Number(process.env.SESSION_DURATION_HOURS || 8));

    await query(
      'UPDATE public.sesiones SET expira_en = $1 WHERE token = $2',
      [newExpiry.toISOString(), token]
    );

    return res.json({
      success: true,
      expiresIn: Number(process.env.SESSION_DURATION_HOURS || 8) * 60 * 60 * 1000,
      message: 'Sesión renovada correctamente en base de datos.'
    });
  } catch (error) {
    next(error);
  }
};

export const getSessionConfig = async (req, res, next) => {
  try {
    const inactivityLimitMin = Number(process.env.SESSION_INACTIVITY_LIMIT_MINUTES) || 15;
    const warningBeforeMin = Number(process.env.SESSION_WARNING_BEFORE_MINUTES) || 2;
    const refreshIntervalMin = Number(process.env.SESSION_REFRESH_INTERVAL_MINUTES) || 10;
    const pol = politica();
    const hintMaxSimilarity = pol.hintMaxSimilarity;

    return res.json({
      inactivityLimitMs: inactivityLimitMin * 60 * 1000,
      warningBeforeMs: warningBeforeMin * 60 * 1000,
      refreshIntervalMs: refreshIntervalMin * 60 * 1000,
      hintMaxSimilarity,
      // Política de contraseñas (la misma que exige /usuarios/cambiar-password)
      passwordPolicy: { minLength: pol.minLength, upper: pol.upper, numbers: pol.numbers, special: pol.special }
    });
  } catch (error) {
    next(error);
  }
};

export const forgotPassword = async (req, res, next) => {
  const { email } = req.body;

  try {
    if (!email) {
      return res.status(400).json({ message: 'El correo electrónico es obligatorio.' });
    }

    // Buscar si el usuario existe
    const result = await query(
      'SELECT "idUsuario", nombre FROM usuarios WHERE LOWER(TRIM(email)) = LOWER(TRIM($1)) AND activo = true ORDER BY "idUsuario" LIMIT 1',
      [email]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ message: 'El correo electrónico no está registrado.' });
    }

    const usuario = result.rows[0];

    // Generar contraseña temporal aleatoria de 8 caracteres
    const tempPassword = Math.random().toString(36).substring(2, 10);
    const saltRounds = 10;
    const hashedPassword = await bcrypt.hash(tempPassword, saltRounds);

    // Actualizar la contraseña en la base de datos y marcar cambio obligatorio
    await query(
      'UPDATE usuarios SET password = $1, debe_cambiar_password = true WHERE email = $2',
      [hashedPassword, email]
    );

    // Fire-and-forget: un fallo al enviar el correo no debe bloquear la
    // respuesta ni revelar detalles del error al cliente.
    enviarCorreo({
      destinatario: email,
      asunto: 'Recuperar tu contraseña — AgroNet',
      texto: `Hola ${usuario.nombre},\n\nTu contraseña temporal es: ${tempPassword}\n\nDeberás cambiarla al iniciar sesión.\n\nSi no solicitaste esto, ignora este correo.`,
      html: `<p>Hola ${escaparHtml(usuario.nombre)},</p><p>Tu contraseña temporal es: <strong>${escaparHtml(tempPassword)}</strong></p><p>Deberás cambiarla al iniciar sesión.</p><p>Si no solicitaste esto, ignora este correo.</p>`
    }).catch((err) => console.error('Error enviando correo de recuperación de contraseña:', err.message));

    return res.status(200).json({
      message: 'Se ha generado una contraseña temporal y se ha enviado a su correo electrónico.'
    });

  } catch (error) {
    next(error);
  }
};

export const obtenerPista = async (req, res, next) => {
  const { email } = req.query;

  try {
    if (!email) {
      return res.status(400).json({ message: 'El correo electrónico es obligatorio.' });
    }

    const result = await query(
      'SELECT pista FROM usuarios WHERE LOWER(TRIM(email)) = LOWER(TRIM($1)) AND activo = true ORDER BY "idUsuario" LIMIT 1',
      [email.trim().toLowerCase()]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ message: 'Usuario no encontrado o inactivo.' });
    }

    const user = result.rows[0];
    if (!user.pista) {
      return res.status(404).json({ message: 'El usuario no tiene una pista configurada.' });
    }

    return res.status(200).json({ pista: user.pista });
  } catch (error) {
    next(error);
  }
};
