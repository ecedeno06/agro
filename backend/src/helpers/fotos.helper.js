/**
 * Fotos en base64 (data URL): la foto reducida (~800 px) y una miniatura
 * (~160 px) para listas y mapas. Las reduce el cliente antes de enviarlas.
 */
const FOTO_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const MAX_FOTO = 700 * 1024; // caracteres base64 (~520 KB de imagen)
const MAX_MINI = 40 * 1024;

/** Valida { foto, foto_mini } del cuerpo. Devuelve { foto, mini } o { error, status }. */
export function leerFoto(body) {
  const foto = String(body?.foto || '');
  const mini = body?.foto_mini ? String(body.foto_mini) : null;
  if (!FOTO_RE.test(foto)) return { error: 'La foto no es válida (JPEG, PNG o WebP).', status: 400 };
  if (foto.length > MAX_FOTO) return { error: 'La foto es muy pesada: redúzcala e intente de nuevo.', status: 413 };
  if (mini && (!FOTO_RE.test(mini) || mini.length > MAX_MINI)) return { error: 'La miniatura no es válida.', status: 400 };
  return { foto, mini };
}
