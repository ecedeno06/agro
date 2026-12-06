import crypto from 'crypto';

/**
 * Cifrado simétrico del secreto TOTP del doble factor (AES-256-CBC, formato "iv:datos" en hex).
 * Clave: CRYPTO_SECRET_KEY (32 caracteres o 64 en hexadecimal). No cambiar el algoritmo ni el
 * formato sin migrar los secretos ya guardados.
 */
const ALGORITHM = 'aes-256-cbc';
const IV_LENGTH = 16;

function claveCifrado() {
  const rawKey = process.env.CRYPTO_SECRET_KEY;
  if (!rawKey) {
    throw new Error('Error de configuración: CRYPTO_SECRET_KEY no está definida en las variables de entorno.');
  }
  if (rawKey.length === 64) {
    const hexBuf = Buffer.from(rawKey, 'hex');
    if (hexBuf.length === 32) return hexBuf;
  }
  const buf = Buffer.from(rawKey);
  if (buf.length === 32) return buf;
  throw new Error('Error de configuración: CRYPTO_SECRET_KEY debe tener exactamente 32 caracteres (o 64 caracteres en formato hexadecimal).');
}

export function cifrarSecreto2FA(texto) {
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, claveCifrado(), iv);
  const datos = Buffer.concat([cipher.update(texto), cipher.final()]);
  return iv.toString('hex') + ':' + datos.toString('hex');
}

export function descifrarSecreto2FA(texto) {
  try {
    const partes = String(texto).split(':');
    const iv = Buffer.from(partes.shift(), 'hex');
    const datos = Buffer.from(partes.join(':'), 'hex');
    const decipher = crypto.createDecipheriv(ALGORITHM, claveCifrado(), iv);
    return Buffer.concat([decipher.update(datos), decipher.final()]).toString();
  } catch (error) {
    console.error('Error al descifrar el secreto de 2FA:', error.message);
    throw new Error('Error al descifrar el secreto de doble factor.');
  }
}

/** Normaliza la frase de recuperación (sin distinguir mayúsculas ni espacios extra). */
export function normalizarFrase(frase) {
  return String(frase || '').trim().replace(/\s+/g, ' ').toLowerCase();
}
