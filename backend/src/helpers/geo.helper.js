import polygonClipping from 'polygon-clipping';

/**
 * Geometría de polígonos GeoJSON ([lng, lat]) para fincas y potreros.
 */

/** Anillo exterior de un GeoJSON Polygon (string u objeto), o null. */
export function anilloDe(valor) {
  let geo = valor;
  if (!geo) return null;
  if (typeof geo === 'string') {
    try { geo = JSON.parse(geo); } catch { return null; }
  }
  if (geo?.type === 'Feature') geo = geo.geometry;
  const anillo = geo?.type === 'Polygon' && Array.isArray(geo.coordinates) ? geo.coordinates[0] : null;
  if (!Array.isArray(anillo) || anillo.length < 4) return null;
  return anillo.map(p => [Number(p[0]), Number(p[1])]);
}

/** Área geodésica en m² de un anillo [lng, lat] (misma fórmula que Leaflet.draw). */
export function areaAnilloM2(anillo) {
  if (!anillo || anillo.length < 3) return 0;
  const R = 6378137;
  const rad = Math.PI / 180;
  let area = 0;
  for (let i = 0; i < anillo.length; i++) {
    const [lng1, lat1] = anillo[i];
    const [lng2, lat2] = anillo[(i + 1) % anillo.length];
    area += (lng2 - lng1) * rad * (2 + Math.sin(lat1 * rad) + Math.sin(lat2 * rad));
  }
  return Math.abs((area * R * R) / 2);
}

/** Área en m² de un resultado MultiPolygon de polygon-clipping (con huecos). */
export function areaMultiM2(multi) {
  return (multi || []).reduce((s, pol) =>
    s + pol.reduce((t, anillo, i) => t + (i === 0 ? 1 : -1) * areaAnilloM2(anillo), 0), 0);
}

/** m² de la intersección de dos anillos. */
export function areaInterseccionM2(a, b) {
  try {
    return areaMultiM2(polygonClipping.intersection([a], [b]));
  } catch {
    return 0;
  }
}

export const m2AHa = (m2) => Math.round(m2 / 100) / 100;
