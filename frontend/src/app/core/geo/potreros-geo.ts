import type { MultiPolygon, Polygon, Ring } from 'polygon-clipping';

/** Paleta de colores de potreros: tonos que resaltan sobre la imagen satelital (verde). */
export const PALETA_POTRERO: { color: string; nombre: string }[] = [
  { color: '#facc15', nombre: 'Amarillo' },
  { color: '#f97316', nombre: 'Naranja' },
  { color: '#ef4444', nombre: 'Rojo' },
  { color: '#ec4899', nombre: 'Rosado' },
  { color: '#a855f7', nombre: 'Morado' },
  { color: '#3b82f6', nombre: 'Azul' },
  { color: '#22d3ee', nombre: 'Celeste' },
  { color: '#ffffff', nombre: 'Blanco' },
  { color: '#a3e635', nombre: 'Lima' },
  { color: '#92400e', nombre: 'Café' }
];
export const COLORES_POTRERO = PALETA_POTRERO.map(c => c.color);

/** Color del potrero: el elegido, o uno de la paleta según su posición. */
export const colorPotrero = (color: string | null | undefined, indice: number): string =>
  color && /^#[0-9a-fA-F]{6}$/.test(color) ? color : COLORES_POTRERO[Math.max(0, indice) % COLORES_POTRERO.length];

/** Punto en el mapa como lo usa Leaflet: [lat, lng]. */
export type LatLng = [number, number];

/** Área geodésica en m² de un anillo [lat, lng] (misma fórmula que Leaflet.draw). */
export function areaM2(puntos: LatLng[]): number {
  if (puntos.length < 3) return 0;
  const R = 6378137;
  const rad = Math.PI / 180;
  let area = 0;
  for (let i = 0; i < puntos.length; i++) {
    const p1 = puntos[i];
    const p2 = puntos[(i + 1) % puntos.length];
    area += (p2[1] - p1[1]) * rad * (2 + Math.sin(p1[0] * rad) + Math.sin(p2[0] * rad));
  }
  return Math.abs((area * R * R) / 2);
}

export const m2AHa = (m2: number): number => Math.round(m2 / 100) / 100;

/** GeoJSON Polygon (objeto o string) → [lat, lng][] sin el punto de cierre. */
export function leerPoligono(valor: any): LatLng[] {
  let geo = valor;
  if (!geo) return [];
  if (typeof geo === 'string') {
    try { geo = JSON.parse(geo); } catch { return []; }
  }
  if (geo?.type === 'Feature') geo = geo.geometry;
  const anillo = geo?.type === 'Polygon' && Array.isArray(geo.coordinates) ? geo.coordinates[0] : null;
  if (!Array.isArray(anillo)) return [];
  const puntos = anillo
    .filter((p: any) => Array.isArray(p) && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])))
    .map((p: any) => [Number(p[1]), Number(p[0])] as LatLng);
  if (puntos.length > 1) {
    const a = puntos[0], b = puntos[puntos.length - 1];
    if (a[0] === b[0] && a[1] === b[1]) puntos.pop();
  }
  return puntos.length >= 3 ? puntos : [];
}

/** [lat, lng][] → GeoJSON Polygon cerrado. */
export function aGeoJSON(puntos: LatLng[]): any {
  if (puntos.length < 3) return null;
  const anillo = puntos.map(([lat, lng]) => [Number(lng.toFixed(7)), Number(lat.toFixed(7))]);
  anillo.push([...anillo[0]]);
  return { type: 'Polygon', coordinates: [anillo] };
}

const aRing = (puntos: LatLng[]): Ring => {
  const r: Ring = puntos.map(([lat, lng]) => [lng, lat] as [number, number]);
  r.push([...r[0]] as [number, number]);
  return r;
};
const deRing = (r: Ring): LatLng[] => {
  const pts = r.map(([lng, lat]) => [lat, lng] as LatLng);
  if (pts.length > 1) {
    const a = pts[0], b = pts[pts.length - 1];
    if (a[0] === b[0] && a[1] === b[1]) pts.pop();
  }
  return pts;
};

export interface Recorte {
  puntos: LatLng[];
  /** Se quitó algo del dibujo (fuera de la finca o encima de otro potrero). */
  recortado: boolean;
  /** El resultado quedó en varias piezas y solo se conservó la mayor. */
  piezas: number;
}

/**
 * Ajusta un dibujo a la finca: lo recorta al límite de la finca (si la finca
 * tiene polígono) y le quita lo que se monta sobre los demás potreros.
 * Devuelve null si no queda área. Carga polygon-clipping bajo demanda.
 */
export async function recortarPotrero(dibujo: LatLng[], finca: LatLng[], otros: LatLng[][]): Promise<Recorte | null> {
  // Carga diferida: la librería solo hace falta al terminar un dibujo
  const polygonClipping = (await import('polygon-clipping')).default;
  const original = areaM2(dibujo);
  let resultado: MultiPolygon = [[aRing(dibujo)]];
  try {
    if (finca.length >= 3) resultado = polygonClipping.intersection(resultado, [aRing(finca)]);
    const restar: Polygon[] = otros.filter(o => o.length >= 3).map(o => [aRing(o)]);
    if (resultado.length && restar.length) resultado = polygonClipping.difference(resultado, ...restar);
  } catch {
    return { puntos: dibujo, recortado: false, piezas: 1 };
  }
  // Pieza más grande, solo su borde exterior (un potrero no tiene huecos)
  const piezas = resultado.map(pol => deRing(pol[0])).filter(p => p.length >= 3);
  if (!piezas.length) return null;
  piezas.sort((a, b) => areaM2(b) - areaM2(a));
  const puntos = piezas[0];
  if (areaM2(puntos) < 1) return null;
  return { puntos, recortado: areaM2(puntos) < original * 0.995, piezas: piezas.length };
}
