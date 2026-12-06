import * as L from 'leaflet';

// Mapa de calor de los reportes (adaptado de ISE): mapa base, escala de color
// y focos (núcleo + 2 halos cuyo tamaño y color crecen con la magnitud).

export const CENTRO_PANAMA: [number, number] = [8.4, -80.2];

// Escala de calor: amarillo (poco) → naranja → rojo (mucho). Claridad decreciente.
const ESCALA: [number, number, number][] = [[250, 204, 21], [249, 115, 22], [220, 38, 38]];

export function colorCalor(t: number, alfa = 1): string {
  const x = Math.max(0, Math.min(1, t)) * (ESCALA.length - 1);
  const i = Math.min(Math.floor(x), ESCALA.length - 2);
  const f = x - i;
  const c = ESCALA[i].map((v, k) => Math.round(v + (ESCALA[i + 1][k] - v) * f));
  return `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${alfa})`;
}

export const GRADIENTE_CALOR = `linear-gradient(to right, ${colorCalor(0)}, ${colorCalor(0.5)}, ${colorCalor(1)})`;

export function crearMapaCalor(el: HTMLElement): { mapa: L.Map; capa: L.LayerGroup } {
  const calles = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '&copy; OpenStreetMap', maxZoom: 20, maxNativeZoom: 19 });
  const satelite = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    attribution: '&copy; Esri', maxZoom: 20, maxNativeZoom: 17
  });
  const mapa = L.map(el, { layers: [calles] }).setView(CENTRO_PANAMA, 7);
  mapa.attributionControl.setPrefix(false);
  L.control.layers({ '🗺️ Calles': calles, '🛰️ Satélite': satelite }).addTo(mapa);
  const capa = L.layerGroup().addTo(mapa);
  setTimeout(() => mapa.invalidateSize(), 200);
  return { mapa, capa };
}

/** Un foco: t = magnitud / máximo (0..1). */
export function dibujarFoco(
  capa: L.LayerGroup, punto: L.LatLngExpression, t: number, etiqueta: string, detalle: string,
  elegido: boolean, alClic: () => void, etiquetaFija = true
): void {
  const color = colorCalor(t);
  const r = 12 + 26 * Math.sqrt(t);
  L.circleMarker(punto, { radius: r * 2, stroke: false, fillColor: color, fillOpacity: 0.12, interactive: false }).addTo(capa);
  L.circleMarker(punto, { radius: r * 1.45, stroke: false, fillColor: color, fillOpacity: 0.22, interactive: false }).addTo(capa);
  const nucleo = L.circleMarker(punto, {
    radius: r, fillColor: color, fillOpacity: 0.78,
    color: elegido ? '#0f172a' : '#ffffff', weight: elegido ? 3 : 1.5
  }).addTo(capa);
  nucleo.bindTooltip(etiqueta, { direction: 'top', permanent: etiquetaFija, className: 'tooltip-calor', offset: [0, -r] });
  nucleo.bindPopup(detalle);
  nucleo.on('click', alClic);
}

/**
 * Agrupa puntos cercanos según el zoom: los que caen en la misma celda de
 * `celdaPx` píxeles se juntan en un foco (centro ponderado por la magnitud).
 */
export function agruparPorZoom<T extends { lat: number; lng: number; valor: number }>(
  mapa: L.Map, puntos: T[], celdaPx = 70
): { lat: number; lng: number; valor: number; miembros: T[] }[] {
  const zoom = mapa.getZoom();
  const celdas = new Map<string, { lat: number; lng: number; valor: number; peso: number; miembros: T[] }>();
  for (const p of puntos) {
    const px = mapa.project([p.lat, p.lng], zoom);
    const clave = `${Math.floor(px.x / celdaPx)}:${Math.floor(px.y / celdaPx)}`;
    const c = celdas.get(clave) || { lat: 0, lng: 0, valor: 0, peso: 0, miembros: [] as T[] };
    const w = Math.max(p.valor, 0.0001);
    c.lat += p.lat * w; c.lng += p.lng * w; c.peso += w; c.valor += p.valor; c.miembros.push(p);
    celdas.set(clave, c);
  }
  return [...celdas.values()].map(c => ({ lat: c.lat / c.peso, lng: c.lng / c.peso, valor: c.valor, miembros: c.miembros }));
}
