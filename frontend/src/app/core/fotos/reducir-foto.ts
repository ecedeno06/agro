/**
 * Reduce una imagen (archivo de la cámara o la galería) a dos JPEG en base64:
 * la foto (lado mayor 800 px) y una miniatura cuadrada (160 px) para listas.
 */
export interface FotoReducida { foto: string; foto_mini: string; }

const cargarImagen = (archivo: File): Promise<HTMLImageElement> => new Promise((ok, falla) => {
  const url = URL.createObjectURL(archivo);
  const img = new Image();
  img.onload = () => { URL.revokeObjectURL(url); ok(img); };
  img.onerror = () => { URL.revokeObjectURL(url); falla(new Error('No se pudo leer la imagen.')); };
  img.src = url;
});

function aJpeg(img: HTMLImageElement, ancho: number, alto: number, recorte: [number, number, number, number], calidad: number): string {
  const c = document.createElement('canvas');
  c.width = ancho;
  c.height = alto;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, ancho, alto);
  ctx.drawImage(img, recorte[0], recorte[1], recorte[2], recorte[3], 0, 0, ancho, alto);
  return c.toDataURL('image/jpeg', calidad);
}

export async function reducirFoto(archivo: File, lado = 800, mini = 160): Promise<FotoReducida> {
  if (!archivo.type.startsWith('image/')) throw new Error('Elija un archivo de imagen.');
  const img = await cargarImagen(archivo);
  const w = img.naturalWidth, h = img.naturalHeight;
  const escala = Math.min(1, lado / Math.max(w, h));
  const foto = aJpeg(img, Math.round(w * escala), Math.round(h * escala), [0, 0, w, h], 0.8);
  const m = Math.min(w, h);
  const foto_mini = aJpeg(img, mini, mini, [(w - m) / 2, (h - m) / 2, m, m], 0.7);
  return { foto, foto_mini };
}
