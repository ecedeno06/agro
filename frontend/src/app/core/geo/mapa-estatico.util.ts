// -----------------------------------------------------------------------------
// Imagen PNG de un mapa de calor (para los informes PDF): cuadros de
// OpenStreetMap del área + focos (núcleo y halos) con la escala de calor de la
// app y una etiqueta por foco. No usa el mapa de la pantalla.
// -----------------------------------------------------------------------------
import { colorCalor } from './mapa-calor.util';

export interface PuntoCalor { lat: number; lng: number; valor: number; nombre: string; texto: string; }

const TILE = 256;
const URL_TILE = (z: number, x: number, y: number) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;

const lon2x = (lng: number, z: number) => ((lng + 180) / 360) * TILE * 2 ** z;
const lat2y = (lat: number, z: number) => {
  const r = (Math.max(-85, Math.min(85, lat)) * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * TILE * 2 ** z;
};

function cargarImagen(url: string): Promise<HTMLImageElement | null> {
  return new Promise(ok => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const t = setTimeout(() => ok(null), 8000);
    img.onload = () => { clearTimeout(t); ok(img); };
    img.onerror = () => { clearTimeout(t); ok(null); };
    img.src = url;
  });
}

/** Devuelve un data URL PNG, o null si no hay puntos. */
export async function mapaCalorPng(puntos: PuntoCalor[], ancho = 1100, alto = 640): Promise<string | null> {
  const pts = puntos.filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lng));
  if (!pts.length) return null;

  // Zoom más cercano en que entran todos los puntos con margen
  const margen = 90;
  let z = 13;
  for (; z > 5; z--) {
    const xs = pts.map(p => lon2x(p.lng, z)), ys = pts.map(p => lat2y(p.lat, z));
    if (Math.max(...xs) - Math.min(...xs) <= ancho - 2 * margen && Math.max(...ys) - Math.min(...ys) <= alto - 2 * margen) break;
  }
  const xs = pts.map(p => lon2x(p.lng, z)), ys = pts.map(p => lat2y(p.lat, z));
  const cx = (Math.max(...xs) + Math.min(...xs)) / 2, cy = (Math.max(...ys) + Math.min(...ys)) / 2;
  const x0 = cx - ancho / 2, y0 = cy - alto / 2;

  const canvas = document.createElement('canvas');
  canvas.width = ancho; canvas.height = alto;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#e5e7eb';
  ctx.fillRect(0, 0, ancho, alto);

  // Cuadros del mapa base
  const n = 2 ** z;
  const tareas: Promise<void>[] = [];
  for (let tx = Math.floor(x0 / TILE); tx <= Math.floor((x0 + ancho) / TILE); tx++) {
    for (let ty = Math.floor(y0 / TILE); ty <= Math.floor((y0 + alto) / TILE); ty++) {
      if (ty < 0 || ty >= n) continue;
      const wx = ((tx % n) + n) % n;
      tareas.push(cargarImagen(URL_TILE(z, wx, ty)).then(img => {
        if (img) ctx.drawImage(img, Math.round(tx * TILE - x0), Math.round(ty * TILE - y0));
      }));
    }
  }
  await Promise.all(tareas);
  // Velo claro para que resalten los focos
  ctx.fillStyle = 'rgba(255,255,255,0.25)';
  ctx.fillRect(0, 0, ancho, alto);

  // Agrupar puntos que caen a menos de 55 px
  const grupos: { x: number; y: number; valor: number; miembros: PuntoCalor[] }[] = [];
  for (const p of [...pts].sort((a, b) => b.valor - a.valor)) {
    const x = lon2x(p.lng, z) - x0, y = lat2y(p.lat, z) - y0;
    const g = grupos.find(gr => Math.hypot(gr.x - x, gr.y - y) < 55);
    if (g) { g.miembros.push(p); g.valor += p.valor; }
    else grupos.push({ x, y, valor: p.valor, miembros: [p] });
  }
  const max = Math.max(...grupos.map(g => g.valor), 0.0001);

  // Focos (de menor a mayor para que los grandes queden encima)
  for (const g of [...grupos].sort((a, b) => a.valor - b.valor)) {
    const t = g.valor / max;
    const r = 12 + 26 * Math.sqrt(t);
    for (const [k, a] of [[2, 0.14], [1.45, 0.24]] as [number, number][]) {
      ctx.beginPath(); ctx.arc(g.x, g.y, r * k, 0, Math.PI * 2); ctx.fillStyle = colorCalor(t, a); ctx.fill();
    }
    ctx.beginPath(); ctx.arc(g.x, g.y, r, 0, Math.PI * 2);
    ctx.fillStyle = colorCalor(t, 0.85); ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = '#ffffff'; ctx.stroke();
  }
  // Etiquetas
  ctx.textBaseline = 'middle';
  for (const g of grupos) {
    const t = g.valor / max;
    const r = 12 + 26 * Math.sqrt(t);
    const titulo = g.miembros.length === 1 ? g.miembros[0].nombre : `${g.miembros.length} fincas`;
    const texto = g.miembros.length === 1 ? g.miembros[0].texto : '';
    ctx.font = 'bold 13px Roboto, Arial, sans-serif';
    const w1 = ctx.measureText(titulo).width;
    ctx.font = '12px Roboto, Arial, sans-serif';
    const w2 = texto ? ctx.measureText(texto).width : 0;
    const w = Math.max(w1, w2) + 14, h = texto ? 38 : 22;
    const bx = Math.min(Math.max(4, g.x - w / 2), ancho - w - 4), by = Math.max(4, g.y - r - h - 6);
    ctx.fillStyle = 'rgba(255,255,255,0.94)';
    ctx.strokeStyle = 'rgba(15,23,42,0.25)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.roundRect(bx, by, w, h, 6); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#0f172a'; ctx.font = 'bold 13px Roboto, Arial, sans-serif';
    ctx.fillText(titulo, bx + 7, by + 11);
    if (texto) { ctx.fillStyle = '#b91c1c'; ctx.font = 'bold 12px Roboto, Arial, sans-serif'; ctx.fillText(texto, bx + 7, by + 27); }
  }

  // Leyenda y atribución
  const lx = 14, ly = alto - 30;
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.beginPath(); ctx.roundRect(lx - 6, ly - 12, 240, 26, 6); ctx.fill();
  const grad = ctx.createLinearGradient(lx + 46, 0, lx + 186, 0);
  grad.addColorStop(0, colorCalor(0)); grad.addColorStop(0.5, colorCalor(0.5)); grad.addColorStop(1, colorCalor(1));
  ctx.fillStyle = '#334155'; ctx.font = '12px Roboto, Arial, sans-serif';
  ctx.fillText('Menos', lx, ly + 1);
  ctx.fillStyle = grad; ctx.fillRect(lx + 46, ly - 5, 140, 10);
  ctx.fillStyle = '#334155'; ctx.fillText('Más', lx + 194, ly + 1);
  ctx.font = '11px Roboto, Arial, sans-serif';
  const atr = '© OpenStreetMap';
  const aw = ctx.measureText(atr).width;
  ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.fillRect(ancho - aw - 12, alto - 18, aw + 10, 16);
  ctx.fillStyle = '#334155'; ctx.fillText(atr, ancho - aw - 7, alto - 10);

  try {
    return canvas.toDataURL('image/png');
  } catch {
    return null; // lienzo bloqueado por el navegador
  }
}
