// Proxy hacia la API de Geocoding de Google -- la key (MAPKEY) vive solo
// aquí, nunca se expone al frontend.
const MAPKEY = process.env.MAPKEY;

// address_components.types de Google: administrative_area_level_1 es la
// provincia, administrative_area_level_2 el distrito (a veces con el
// prefijo "Distrito de ", que se normaliza). El corregimiento no siempre
// llega: se toma administrative_area_level_3, sublocalidad o localidad (si
// no es el mismo distrito). Si no viene, queda para entrada manual.
// El short_name del componente "country" es el código ISO 3166-1 alpha-2
// (ej. "PA"), que es justo lo que usa public.catalogo_paises.codigo_iso2.
function mapearComponentes(components) {
  const buscar = (tipo) => components.find((c) => c.types.includes(tipo));

  const paisComp = buscar('country');
  const provinciaComp = buscar('administrative_area_level_1');
  const distritoComp = buscar('administrative_area_level_2');
  const corregimientoComp = buscar('administrative_area_level_3') || buscar('sublocality_level_1') || buscar('sublocality') || buscar('locality');

  const provinciaNombre = provinciaComp?.long_name || null;
  const distritoNombre = distritoComp?.long_name || null;
  const distrito = distritoNombre ? distritoNombre.replace(/^Distrito de /i, '') : null;
  let corregimiento = corregimientoComp?.long_name?.replace(/^Corregimiento de /i, '') || null;
  if (corregimiento && distrito && corregimiento.toLowerCase() === distrito.toLowerCase() && !buscar('administrative_area_level_3')) {
    corregimiento = null; // la localidad era solo el nombre del distrito
  }

  return {
    pais_codigo: paisComp?.short_name || null,
    pais_nombre: paisComp?.long_name || null,
    provincia: provinciaNombre ? provinciaNombre.replace(/^Provincia de /i, '') : null,
    distrito,
    corregimiento
  };
}

// GET /api/geocodificacion/reverse?lat=&lng=
export const reverseGeocode = async (req, res, next) => {
  try {
    const { lat, lng } = req.query;
    if (!lat || !lng) {
      return res.status(400).json({ message: 'lat y lng son requeridos' });
    }
    if (!MAPKEY) {
      return res.status(500).json({ message: 'Geocodificación no configurada en el servidor' });
    }

    const url = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${encodeURIComponent(lat)},${encodeURIComponent(lng)}&key=${MAPKEY}&language=es&region=pa`;
    const resp = await fetch(url);
    const data = await resp.json();

    if (data.status !== 'OK' || !data.results?.[0]) {
      return res.status(404).json({ message: 'No se pudo determinar la división política para ese punto.' });
    }

    return res.status(200).json(mapearComponentes(data.results[0].address_components));
  } catch (error) {
    next(error);
  }
};

// Busca un lugar por nombre (ej. "Cerro Quema Los Santos") para ubicarlo en el mapa.
// Primero Google Geocoding (limitado a Panamá); si no encuentra nada, OpenStreetMap
// (Nominatim), que tiene muchos cerros, ríos y caseríos. Devuelve hasta 6 lugares.
// GET /api/geocodificacion/buscar?q=
export const buscarLugar = async (req, res, next) => {
  try {
    const q = String(req.query.q || '').trim().slice(0, 120);
    if (q.length < 3) return res.status(400).json({ message: 'Escriba al menos 3 letras del lugar.' });

    const lugares = [];
    const vistos = new Set();
    const agregar = (nombre, direccion, lat, lng) => {
      const la = Number(lat), ln = Number(lng);
      if (!Number.isFinite(la) || !Number.isFinite(ln)) return;
      const clave = la.toFixed(3) + ',' + ln.toFixed(3);
      if (vistos.has(clave)) return;
      vistos.add(clave);
      lugares.push({ nombre, direccion, lat: la, lng: ln });
    };

    if (MAPKEY) {
      try {
        const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(q)}&components=country:PA&key=${MAPKEY}&language=es&region=pa`;
        const data = await (await fetch(url)).json();
        for (const r of (data.results || []).slice(0, 5)) {
          // Google devuelve el país entero cuando no reconoce el nombre: no sirve
          if (r.types?.includes('country')) continue;
          agregar(r.address_components?.[0]?.long_name || q, r.formatted_address || '', r.geometry?.location?.lat, r.geometry?.location?.lng);
        }
      } catch { /* sigue con OpenStreetMap */ }
    }

    if (lugares.length < 3) {
      try {
        const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&countrycodes=pa&accept-language=es&q=${encodeURIComponent(q)}`;
        const resp = await fetch(url, { headers: { 'User-Agent': 'AgroAzuero/1.0 (busqueda de lugares)' } });
        if (resp.ok) {
          for (const r of await resp.json()) {
            const partes = String(r.display_name || '').split(',').map((s) => s.trim());
            agregar(r.name || partes[0] || q, partes.slice(1).join(', '), r.lat, r.lon);
          }
        }
      } catch { /* sin resultados de OpenStreetMap */ }
    }

    return res.status(200).json({ lugares: lugares.slice(0, 6) });
  } catch (error) {
    next(error);
  }
};
