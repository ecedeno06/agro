/**
 * Endurecimiento HTTP de la API (Ley 81: medidas técnicas de seguridad).
 *  - Encabezados de seguridad en todas las respuestas.
 *  - CORS restringido a los orígenes del frontend.
 *  - Límite de intentos en endpoints de autenticación (fuerza bruta).
 */

/** Encabezados de seguridad básicos (equivalente mínimo a helmet, sin dependencias). */
export function encabezadosSeguridad(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  next();
}

/**
 * Orígenes permitidos: FRONTEND_URL + CORS_ORIGINS (separados por coma) + desarrollo local + app móvil.
 * Peticiones sin cabecera Origin (curl, servidor a servidor) se permiten: CORS
 * solo aplica a navegadores y la API exige token de sesión de todas formas.
 */
export function opcionesCors() {
  const permitidos = new Set(
    [
      'https://agro-steel-nine.vercel.app', // producción (siempre permitido)
      process.env.FRONTEND_URL || '',
      ...(process.env.CORS_ORIGINS || '').split(','),
      'http://localhost:4200',
      'http://localhost:4201',
      'http://localhost:8100', // app del teléfono en el navegador (agro-movil: npm run local)
      // App móvil (Capacitor): Android sirve la app desde https://localhost, iOS desde capacitor://localhost
      'https://localhost',
      'capacitor://localhost'
    ]
      .map(o => o.trim().replace(/\/+$/, ''))
      .filter(Boolean)
  );
  return {
    origin(origin, callback) {
      if (!origin || permitidos.has(origin)) return callback(null, true);
      return callback(null, false); // sin cabeceras CORS: el navegador bloquea la respuesta
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    maxAge: 600
  };
}

/**
 * Limitador de intentos en memoria (ventana fija). Suficiente para una sola
 * instancia; si la API escala a varias instancias, mover a Redis/BD.
 * @param {{ ventanaMs: number, max: number, clave: (req) => string, mensaje: string }} opts
 */
/** Todos los registros de intentos, para poder liberar una cuenta (liberarIntentos). */
const REGISTROS = [];

export function limitarIntentos({ ventanaMs, max, clave, mensaje }) {
  const registro = new Map(); // clave -> { inicio, cuenta }
  REGISTROS.push(registro);

  // Limpieza periódica para no acumular claves viejas
  setInterval(() => {
    const ahora = Date.now();
    for (const [k, v] of registro) if (ahora - v.inicio > ventanaMs) registro.delete(k);
  }, Math.min(ventanaMs, 10 * 60 * 1000)).unref();

  return (req, res, next) => {
    const k = clave(req);
    if (!k) return next();
    const ahora = Date.now();
    let r = registro.get(k);
    if (!r || ahora - r.inicio > ventanaMs) {
      r = { inicio: ahora, cuenta: 0 };
      registro.set(k, r);
    }
    r.cuenta++;
    if (r.cuenta > max) {
      const espera = Math.ceil((r.inicio + ventanaMs - ahora) / 1000);
      res.setHeader('Retry-After', String(espera));
      return res.status(429).json({
        message: `${mensaje} Intente de nuevo en ${Math.ceil(espera / 60)} minuto(s).`,
        retryAfter: espera
      });
    }
    next();
  };
}

/**
 * Borra los intentos contados de una cuenta (ingreso por correo y códigos 2FA por usuario),
 * para que pueda intentar de inmediato. Lo usa la administración. Devuelve cuántos bloqueos quitó.
 */
export function liberarIntentos({ email, idUsuario }) {
  const claves = [];
  if (email) claves.push(`login:${String(email).trim().toLowerCase()}`);
  if (idUsuario != null) claves.push(`2fa:${idUsuario}`, `frase2fa:${idUsuario}`);
  let quitados = 0;
  for (const registro of REGISTROS) for (const k of claves) if (registro.delete(k)) quitados++;
  return quitados;
}

const QUINCE_MIN = 15 * 60 * 1000;
const UNA_HORA = 60 * 60 * 1000;
const normalizar = (v) => String(v || '').trim().toLowerCase();

/** Inicio de sesión: por cuenta (correo) y por IP. */
export const limiteLoginCuenta = limitarIntentos({
  ventanaMs: QUINCE_MIN, max: 10,
  clave: (req) => req.body?.email ? `login:${normalizar(req.body.email)}` : null,
  mensaje: 'Demasiados intentos de inicio de sesión para esta cuenta. La administración de su capítulo puede liberarlo de inmediato.'
});
export const limiteLoginIp = limitarIntentos({
  ventanaMs: QUINCE_MIN, max: 30,
  clave: (req) => `login-ip:${req.ip}`,
  mensaje: 'Demasiados intentos de inicio de sesión desde esta conexión.'
});

/** Código de doble factor: por usuario y por IP. */
export const limite2FA = limitarIntentos({
  ventanaMs: QUINCE_MIN, max: 8,
  clave: (req) => `2fa:${req.userId ?? req.body?.idUsuario ?? req.body?.id_usuario ?? req.ip}`,
  mensaje: 'Demasiados intentos de código de verificación.'
});
export const limite2FAIp = limitarIntentos({
  ventanaMs: QUINCE_MIN, max: 30,
  clave: (req) => `2fa-ip:${req.ip}`,
  mensaje: 'Demasiados intentos de código de verificación desde esta conexión.'
});

/** Recuperación de contraseña y pista: evita enumeración y abuso de correo. */
export const limiteRecuperacion = limitarIntentos({
  ventanaMs: UNA_HORA, max: 5,
  clave: (req) => `recup:${req.ip}`,
  mensaje: 'Demasiadas solicitudes de recuperación.'
});
/** Recuperación del 2FA con la frase: la frase es el único resguardo, así que muy pocos intentos. */
export const limiteFrase2FA = limitarIntentos({
  ventanaMs: UNA_HORA, max: 3,
  clave: (req) => `frase2fa:${req.body?.idUsuario ?? req.ip}`,
  mensaje: 'Demasiados intentos con la frase. Espere una hora o pida ayuda a la administración.'
});
export const limiteFrase2FAIp = limitarIntentos({
  ventanaMs: UNA_HORA, max: 10,
  clave: (req) => `frase2fa-ip:${req.ip}`,
  mensaje: 'Demasiados intentos desde esta conexión.'
});
export const limitePista = limitarIntentos({
  ventanaMs: QUINCE_MIN, max: 10,
  clave: (req) => `pista:${req.ip}`,
  mensaje: 'Demasiadas consultas.'
});
