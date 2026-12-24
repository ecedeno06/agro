import { query } from '../db.js';
import { resolverScope } from '../security/scope.helper.js';
import { tienePermisoMenu } from '../security/permisos.helper.js';

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
const esAsociado = (req) => ['aso', 'asociado'].includes(String(req.userRol || '').trim().toLowerCase());

/** Área (polígono) de las fincas que no tienen punto en el mapa, para ubicarlas por su centro. */
async function poligonosSinPunto(filas) {
  const ids = [...new Set(filas.filter(x => x.lat == null || x.lng == null).map(x => Number(x.id_finca)))];
  if (!ids.length) return {};
  const r = await query('SELECT id_finca, ubicacion_mapa FROM public.fincas WHERE id_finca = ANY($1::bigint[]) AND ubicacion_mapa IS NOT NULL', [ids]);
  return Object.fromEntries(r.rows.map(x => [x.id_finca, x.ubicacion_mapa]));
}

/** ¿El rol de la sesión tiene 'ver' sobre el menú del reporte en Roles y Permisos? */
async function puedeVer(req) {
  if (resolverScope(req).esGlobal) return true;
  if (!req.userRolId) return false;
  const m = await query(`SELECT id FROM public.menus WHERE ruta = '/reporte-produccion' ORDER BY id LIMIT 1`);
  if (!m.rowCount) return false;
  return tienePermisoMenu(req.userRolId, req.userId, m.rows[0].id, 'ver');
}

/**
 * GET /api/reportes/ganaderia?desde=&hasta=&capitulo=
 * Reses (con su alta, baja, categoría, sector y venta) para el reporte de
 * ganadería: inventario mensual, nacimientos, compras, ventas, bajas y proyección.
 * Mismo permiso y alcance que el reporte de producción, por DUEÑO de la res.
 */
export const getReporteGanaderia = async (req, res, next) => {
  try {
    if (!(await puedeVer(req))) {
      return res.status(403).json({ message: 'Su rol no tiene permiso para ver el reporte de producción. Se asigna en Roles y Permisos.' });
    }
    const { esGlobal, idCapitulo } = resolverScope(req);
    const hoy = new Date().toISOString().slice(0, 10);
    const d = new Date();
    const hace24 = new Date(d.getFullYear(), d.getMonth() - 23, 1).toISOString().slice(0, 10);
    const desde = FECHA_RE.test(String(req.query.desde || '')) ? String(req.query.desde) : hace24;
    const hasta = FECHA_RE.test(String(req.query.hasta || '')) ? String(req.query.hasta) : hoy;

    const params = [desde, hasta];
    const delCapitulo = (n) => `r.id_propietario IN (SELECT ur.id_usuario FROM public.usuario_rol ur WHERE ur.activo = true AND ur.id_capitulo = $${n})`;
    let alcance;
    if (esGlobal) {
      const cap = Number(req.query.capitulo);
      if (Number.isInteger(cap) && cap > 0) { params.push(cap); alcance = delCapitulo(params.length); } else alcance = 'TRUE';
    } else if (esAsociado(req)) {
      params.push(req.userId);
      alcance = `r.id_propietario = $${params.length}`;
    } else {
      if (idCapitulo == null) return res.status(200).json({ desde, hasta, reses: [] });
      params.push(idCapitulo);
      alcance = delCapitulo(params.length);
    }

    const r = await query(
      `WITH base AS (
         SELECT r.id_res, r.sexo, r.categoria, r.proposito, r.origen, r.estado, r.id_finca, r.id_propietario, r.demo,
                (r.demo AND r.id_propietario = ${Number(req.userId) || 0}) AS demo_mio,
                COALESCE(cr.nombre, 'Sin raza') AS raza, r.peso_actual::float AS peso,
                COALESCE(CASE WHEN r.origen = 'nacida' THEN r.fecha_nacimiento END, r.fecha_ingreso, r.fecha_nacimiento, r.creado_en::date) AS alta,
                CASE WHEN r.estado <> 'activa' THEN COALESCE(r.fecha_baja, r.actualizado_en::date) END AS baja,
                COALESCE(NULLIF(TRIM(f.id_privincia::text), ''), 'Sin provincia') AS provincia,
                COALESCE(NULLIF(TRIM(f.id_distrito::text), ''), 'Sin distrito') AS distrito,
                COALESCE(NULLIF(TRIM(f.id_corregimiento::text), ''), 'Sin corregimiento') AS corregimiento,
                f.nombre_finca, f.mapa_latitud::float AS lat, f.mapa_logitud::float AS lng
         FROM public.reses r
         JOIN public.fincas f ON f.id_finca = r.id_finca
         LEFT JOIN public.cat_raza cr ON cr.id = r.id_raza
         WHERE ${alcance}
       )
       SELECT b.id_res, b.sexo, b.categoria, b.proposito, b.origen, b.estado, b.id_finca, b.id_propietario, b.raza, b.peso, b.demo, b.demo_mio,
              to_char(b.alta, 'YYYY-MM-DD') AS alta, to_char(b.baja, 'YYYY-MM-DD') AS baja,
              b.provincia, b.distrito, b.corregimiento, b.nombre_finca, b.lat, b.lng,
              v.kg_venta, v.monto_venta
       FROM base b
       LEFT JOIN LATERAL (
         SELECT vr.peso_venta::float AS kg_venta, vr.precio::float AS monto_venta
         FROM public.venta_reses vr JOIN public.ventas ve ON ve.id_venta = vr.id_venta
         WHERE vr.id_res = b.id_res AND ve.estado <> 'anulada' AND ve.comprador_tipo = 'externo'
         ORDER BY ve.fecha DESC LIMIT 1
       ) v ON b.estado = 'vendida'
       WHERE b.alta <= $2 AND (b.baja IS NULL OR b.baja >= $1)
       LIMIT 50000`,
      params
    );
    return res.status(200).json({ desde, hasta, reses: r.rows, poligonos: await poligonosSinPunto(r.rows) });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/reportes/lotes-animales?desde=&hasta=&capitulo=
 * Lotes de cerdos y de aves (engorde y postura) con sus movimientos, para las
 * pestañas «Cerdos» y «Aves»: inventario mensual, entradas, ventas, bajas y proyección.
 * Mismo permiso y alcance que el reporte de ganadería, por DUEÑO del lote. Sin gastos.
 * Movimientos (ev): v = venta en pie, b = baja, m = matanza (aves), p = venta de pelados
 * (aves; no baja las aves vivas). Las ventas anuladas ya no existen (se borran al anular).
 */
export const getReporteLotesAnimales = async (req, res, next) => {
  try {
    if (!(await puedeVer(req))) {
      return res.status(403).json({ message: 'Su rol no tiene permiso para ver el reporte de producción. Se asigna en Roles y Permisos.' });
    }
    const { esGlobal, idCapitulo } = resolverScope(req);
    const hoy = new Date().toISOString().slice(0, 10);
    const d = new Date();
    const hace24 = new Date(d.getFullYear(), d.getMonth() - 23, 1).toISOString().slice(0, 10);
    const desde = FECHA_RE.test(String(req.query.desde || '')) ? String(req.query.desde) : hace24;
    const hasta = FECHA_RE.test(String(req.query.hasta || '')) ? String(req.query.hasta) : hoy;

    const params = [hasta];
    const delCapitulo = (n) => `l.id_propietario IN (SELECT ur.id_usuario FROM public.usuario_rol ur WHERE ur.activo = true AND ur.id_capitulo = $${n})`;
    let alcance;
    if (esGlobal) {
      const cap = Number(req.query.capitulo);
      if (Number.isInteger(cap) && cap > 0) { params.push(cap); alcance = delCapitulo(params.length); } else alcance = 'TRUE';
    } else if (esAsociado(req)) {
      params.push(req.userId);
      alcance = `l.id_propietario = $${params.length}`;
    } else {
      if (idCapitulo == null) return res.status(200).json({ desde, hasta, cerdos: [], aves: [] });
      params.push(idCapitulo);
      alcance = delCapitulo(params.length);
    }

    const ubicacion = `
      COALESCE(NULLIF(TRIM(f.id_privincia::text), ''), 'Sin provincia') AS provincia,
      COALESCE(NULLIF(TRIM(f.id_distrito::text), ''), 'Sin distrito') AS distrito,
      COALESCE(NULLIF(TRIM(f.id_corregimiento::text), ''), 'Sin corregimiento') AS corregimiento,
      COALESCE(f.nombre_finca, 'Sin finca') AS nombre_finca, f.mapa_latitud::float AS lat, f.mapa_logitud::float AS lng`;
    const ev = (tabla, tipo, cant, extra = '') => `
      SELECT x.id_lote, to_char(x.fecha, 'YYYY-MM-DD') AS f, '${tipo}' AS t, x.${cant}::int AS n, ${tipo === 'v' || tipo === 'p' ? 'x.monto::float' : '0::float'} AS monto
      FROM public.${tabla} x WHERE x.id_lote = ANY($1::bigint[]) AND x.fecha <= $2 ${extra}`;

    const [rc, ra] = await Promise.all([
      query(
        `SELECT l.id_lote, l.nombre, l.origen AS clase, l.cabezas AS cantidad, l.estado, l.id_finca, l.id_propietario,
                to_char(l.fecha_compra, 'YYYY-MM-DD') AS alta, ${ubicacion}
         FROM public.cerdos_lotes l LEFT JOIN public.fincas f ON f.id_finca = l.id_finca
         WHERE ${alcance} AND l.fecha_compra <= $1
         ORDER BY l.fecha_compra LIMIT 20000`, params),
      query(
        `SELECT l.id_lote, l.nombre, l.tipo AS clase, l.aves AS cantidad, l.estado, l.id_finca, l.id_propietario,
                to_char(l.fecha_ingreso, 'YYYY-MM-DD') AS alta, ${ubicacion}
         FROM public.aves_lotes l LEFT JOIN public.fincas f ON f.id_finca = l.id_finca
         WHERE ${alcance} AND l.fecha_ingreso <= $1
         ORDER BY l.fecha_ingreso LIMIT 20000`, params)
    ]);
    const idsC = rc.rows.map(x => x.id_lote), idsA = ra.rows.map(x => x.id_lote);
    const [ec, ea] = await Promise.all([
      idsC.length ? query(`${ev('cerdos_ventas', 'v', 'cabezas')} UNION ALL ${ev('cerdos_bajas', 'b', 'cabezas')}`, [idsC, hasta]) : { rows: [] },
      idsA.length ? query(
        `${ev('aves_ventas', 'v', 'aves', "AND x.clase = 'pie'")} UNION ALL ${ev('aves_ventas', 'p', 'pollos', "AND x.clase = 'pelado'")}
         UNION ALL ${ev('aves_bajas', 'b', 'aves')} UNION ALL ${ev('aves_matanzas', 'm', 'aves')}`, [idsA, hasta]) : { rows: [] }
    ]);
    const unir = (lotes, eventos) => {
      const por = new Map();
      for (const e of eventos) {
        const k = String(e.id_lote);
        if (!por.has(k)) por.set(k, []);
        por.get(k).push({ f: e.f, t: e.t, n: Number(e.n) || 0, monto: Number(e.monto) || 0 });
      }
      return lotes.map(l => ({ ...l, ev: por.get(String(l.id_lote)) || [] }));
    };
    const cerdos = unir(rc.rows, ec.rows), aves = unir(ra.rows, ea.rows);
    return res.status(200).json({ desde, hasta, cerdos, aves, poligonos: await poligonosSinPunto([...cerdos, ...aves].filter(x => x.id_finca != null)) });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/reportes/ganaderia/demo { meses }
 * Simula un hato de PRUEBA (reses con demo = true) en las fincas propias de la
 * sesión: un inventario inicial y, mes a mes, nacimientos, compras, ventas y
 * muertes, para ver el reporte de ganadería y su proyección.
 */
export const generarDemoGanaderia = async (req, res, next) => {
  try {
    if (!(await puedeVer(req))) return res.status(403).json({ message: 'Su rol no tiene permiso para el reporte de producción.' });
    const fincas = (await query('SELECT id_finca FROM public.fincas WHERE id_propietario = $1 ORDER BY id_finca', [req.userId])).rows.map(f => Number(f.id_finca));
    if (!fincas.length) return res.status(400).json({ message: 'No tiene fincas propias donde crear reses de prueba.' });
    const razas = (await query('SELECT id FROM public.cat_raza WHERE activo = true ORDER BY id LIMIT 20')).rows.map(r => r.id);
    const meses = Math.min(Math.max(Number(req.body?.meses) || 18, 6), 36);

    const azar = (a, b) => a + Math.random() * (b - a);
    const elegir = (lista) => lista[Math.floor(Math.random() * lista.length)];
    const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const hoy = new Date();
    const diaDelMes = (k) => { // fecha al azar del mes que está k meses atrás
      const ini = new Date(hoy.getFullYear(), hoy.getMonth() - k, 1);
      const dias = new Date(ini.getFullYear(), ini.getMonth() + 1, 0).getDate();
      return new Date(ini.getFullYear(), ini.getMonth(), 1 + Math.floor(Math.random() * dias));
    };
    const restarAnios = (d, a) => new Date(d.getFullYear() - Math.floor(a), d.getMonth() - Math.round((a % 1) * 12), Math.min(d.getDate(), 28));
    const PERFILES = [
      { categoria: 'vaca', sexo: 'H', edad: [3, 9], peso: [380, 520] },
      { categoria: 'vaca', sexo: 'H', edad: [3, 9], peso: [380, 520] },
      { categoria: 'novilla', sexo: 'H', edad: [1.5, 3], peso: [260, 380] },
      { categoria: 'novillo', sexo: 'M', edad: [1.5, 3], peso: [280, 420] },
      { categoria: 'toro', sexo: 'M', edad: [3, 8], peso: [550, 800] },
      { categoria: 'ternera', sexo: 'H', edad: [0.2, 1], peso: [80, 180] },
      { categoria: 'ternero', sexo: 'M', edad: [0.2, 1], peso: [80, 190] }
    ];

    const reses = [];
    let n = 0;
    const nueva = (perfil, alta, origen) => {
      n++;
      const r = {
        id_finca: elegir(fincas), arete: `DEMO-${String(n).padStart(3, '0')}`, sexo: perfil.sexo,
        id_raza: razas.length ? elegir(razas) : null, categoria: perfil.categoria,
        proposito: elegir(['carne', 'carne', 'doble', 'leche']), peso: Math.round(azar(perfil.peso[0], perfil.peso[1])),
        origen, nacimiento: origen === 'nacida' ? alta : restarAnios(alta, azar(perfil.edad[0], perfil.edad[1])),
        ingreso: origen === 'nacida' ? null : alta, estado: 'activa', baja: null, motivo: null
      };
      reses.push(r);
      return r;
    };

    // 1) Inventario inicial (comprado al inicio del período)
    const inicial = Math.round(azar(18, 40));
    for (let i = 0; i < inicial; i++) nueva(elegir(PERFILES), diaDelMes(meses), 'comprada');
    // Cada hato tiene su propio ritmo: algunos crecen, otros bajan
    const ritmoVenta = azar(0.01, 0.07);
    const ritmoCompra = azar(0, 0.05);

    // 2) Mes a mes
    for (let k = meses - 1; k >= 1; k--) {
      const activas = reses.filter(r => r.estado === 'activa');
      const vacas = activas.filter(r => r.categoria === 'vaca' || r.categoria === 'novilla');
      // Nacimientos (~6 % mensual de las hembras adultas)
      const nac = Math.round(vacas.length * azar(0.03, 0.09));
      for (let i = 0; i < nac; i++) {
        const macho = Math.random() < 0.5;
        nueva({ categoria: macho ? 'ternero' : 'ternera', sexo: macho ? 'M' : 'H', edad: [0, 0], peso: [28, 40] }, diaDelMes(k), 'nacida');
      }
      // Compras ocasionales
      const comp = Math.round(activas.length * ritmoCompra * azar(0, 2));
      for (let i = 0; i < comp; i++) nueva(elegir(PERFILES.filter(p => p.categoria !== 'ternero' && p.categoria !== 'ternera')), diaDelMes(k), 'comprada');
      // Ventas (sobre todo novillos y toros) y muertes (raras)
      for (const r of activas) {
        const p = Math.random();
        const venta = r.categoria === 'novillo' || r.categoria === 'toro' ? ritmoVenta * 3 : ritmoVenta * 0.6;
        if (p < venta) { r.estado = 'vendida'; r.baja = diaDelMes(k); r.motivo = 'Venta (dato de prueba)'; }
        else if (p < venta + 0.005) { r.estado = 'muerta'; r.baja = diaDelMes(k); r.motivo = 'Muerte (dato de prueba)'; }
      }
    }
    // La baja no puede ser antes del alta
    for (const r of reses) {
      const alta = r.ingreso || r.nacimiento;
      if (r.baja && r.baja < alta) r.baja = alta;
    }

    for (let i = 0; i < reses.length; i += 300) {
      const bloque = reses.slice(i, i + 300);
      const params = [];
      const valores = bloque.map((r, j) => {
        const b = j * 14;
        params.push(r.id_finca, r.arete, r.sexo, r.id_raza, iso(r.nacimiento), r.categoria, r.proposito, r.peso, r.origen,
          r.ingreso ? iso(r.ingreso) : null, r.estado, r.baja ? iso(r.baja) : null, r.motivo, req.userId);
        return `($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5}, $${b + 6}, $${b + 7}, $${b + 8}, $${b + 9}, $${b + 10}, $${b + 11}, $${b + 12}, $${b + 13}, 'Dato de prueba', $${b + 14}, $${b + 14}, true)`;
      });
      await query(
        `INSERT INTO public.reses (id_finca, arete, sexo, id_raza, fecha_nacimiento, categoria, proposito, peso_actual, origen,
           fecha_ingreso, estado, fecha_baja, motivo_baja, notas, creado_por, id_propietario, demo)
         VALUES ${valores.join(', ')}`,
        params
      );
    }
    const activas = reses.filter(r => r.estado === 'activa').length;
    return res.status(201).json({ message: `Se generaron ${reses.length} reses de prueba (${activas} activas hoy) con ${meses} meses de historia. Aparecen con arete DEMO-… en Mis Reses.` });
  } catch (error) {
    next(error);
  }
};

/** DELETE /api/reportes/ganaderia/demo — borra las reses de prueba propias (las que no se usaron en ventas). */
export const borrarDemoGanaderia = async (req, res, next) => {
  try {
    if (!(await puedeVer(req))) return res.status(403).json({ message: 'Su rol no tiene permiso para el reporte de producción.' });
    const r = await query(
      `DELETE FROM public.reses r
       WHERE r.demo = true AND r.id_propietario = $1
         AND NOT EXISTS (SELECT 1 FROM public.venta_reses vr WHERE vr.id_res = r.id_res)`,
      [req.userId]
    );
    const quedan = await query('SELECT COUNT(*)::int AS n FROM public.reses WHERE demo = true AND id_propietario = $1', [req.userId]);
    const extra = quedan.rows[0].n ? ` Quedan ${quedan.rows[0].n} que se usaron en ventas: anule esas ventas y vuelva a borrar.` : '';
    return res.status(200).json({ message: (r.rowCount ? `Se borraron ${r.rowCount} reses de prueba.` : 'No había reses de prueba.') + extra });
  } catch (error) {
    next(error);
  }
};

/** Productos de las fincas PROPIAS de la sesión (dueño o propietario legal). */
async function productosPropios(req) {
  const r = await query(
    `SELECT fp.id, fp.precio::float AS precio
     FROM public.finca_productos fp JOIN public.fincas f ON f.id_finca = fp.finca_id
     WHERE (f.id_propietario = $1 OR f.id_propietario_legal = $1) AND fp.activo = true`,
    [req.userId]
  );
  return r.rows;
}

/**
 * POST /api/reportes/produccion/demo { meses }
 * Genera producción de PRUEBA (marcada demo = true) en las fincas propias de la
 * sesión, para ver el reporte y la proyección. No suma a la existencia.
 * Cada producto: base aleatoria, tendencia entre -2 % y +5 % mensual, estacionalidad
 * y ruido; de 2 a 4 registros por mes en meses ya terminados.
 */
export const generarDemoProduccion = async (req, res, next) => {
  try {
    if (!(await puedeVer(req))) return res.status(403).json({ message: 'Su rol no tiene permiso para el reporte de producción.' });
    const productos = await productosPropios(req);
    if (!productos.length) {
      return res.status(400).json({ message: 'No tiene productos activos en sus fincas. Agregue productos a una finca (Mis Fincas › Producción) y vuelva a intentar.' });
    }
    const meses = Math.min(Math.max(Number(req.body?.meses) || 18, 3), 36);
    const filas = [];
    const hoy = new Date();
    for (const p of productos) {
      const base = 50 + Math.random() * 950;
      const tendencia = -0.02 + Math.random() * 0.07;
      const fase = Math.random() * Math.PI * 2;
      for (let k = meses; k >= 1; k--) {
        const ini = new Date(hoy.getFullYear(), hoy.getMonth() - k, 1);
        const diasMes = new Date(ini.getFullYear(), ini.getMonth() + 1, 0).getDate();
        const t = meses - k;
        const estacion = 1 + 0.15 * Math.sin((2 * Math.PI * ini.getMonth()) / 12 + fase);
        const ruido = 0.85 + Math.random() * 0.3;
        const totalMes = Math.max(1, base * (1 + tendencia) ** t * estacion * ruido);
        const n = 2 + Math.floor(Math.random() * 3);
        for (let i = 0; i < n; i++) {
          const dia = 1 + Math.floor(Math.random() * diasMes);
          const fecha = `${ini.getFullYear()}-${String(ini.getMonth() + 1).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
          filas.push([p.id, fecha, Math.round((totalMes / n) * 100) / 100]);
        }
      }
    }
    // Inserción en bloques
    for (let i = 0; i < filas.length; i += 500) {
      const bloque = filas.slice(i, i + 500);
      const params = [];
      const valores = bloque.map((f, j) => {
        params.push(...f);
        return `($${j * 3 + 1}, $${j * 3 + 2}, $${j * 3 + 3}, 'Dato de prueba', ${Number(req.userId)}, true)`;
      });
      await query(
        `INSERT INTO public.produccion_registros (id_finca_producto, fecha, cantidad, notas, creado_por, demo) VALUES ${valores.join(', ')}`,
        params
      );
    }
    return res.status(201).json({ message: `Se generaron ${filas.length} registros de prueba (${productos.length} producto(s), ${meses} meses). No cambian la existencia.` });
  } catch (error) {
    next(error);
  }
};

/** DELETE /api/reportes/produccion/demo — borra los datos de prueba de las fincas propias. */
export const borrarDemoProduccion = async (req, res, next) => {
  try {
    if (!(await puedeVer(req))) return res.status(403).json({ message: 'Su rol no tiene permiso para el reporte de producción.' });
    const r = await query(
      `DELETE FROM public.produccion_registros pr
       USING public.finca_productos fp, public.fincas f
       WHERE pr.id_finca_producto = fp.id AND f.id_finca = fp.finca_id AND pr.demo = true
         AND (f.id_propietario = $1 OR f.id_propietario_legal = $1)`,
      [req.userId]
    );
    return res.status(200).json({ message: r.rowCount ? `Se borraron ${r.rowCount} registros de prueba.` : 'No había datos de prueba en sus fincas.' });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/reportes/produccion?desde=&hasta=&capitulo=
 * Producción registrada por mes, finca, tipo de producto, producto y sector
 * (provincia / distrito / corregimiento). Alcance:
 *  - superadmin: todo (o el capítulo indicado);
 *  - asociado (si se le dio el permiso): solo sus fincas;
 *  - demás roles (adm, tesorero…): las fincas de los miembros de su capítulo.
 */
export const getReporteProduccion = async (req, res, next) => {
  try {
    if (!(await puedeVer(req))) {
      return res.status(403).json({ message: 'Su rol no tiene permiso para ver el reporte de producción. Se asigna en Roles y Permisos.' });
    }
    const { esGlobal, idCapitulo } = resolverScope(req);
    const hoy = new Date().toISOString().slice(0, 10);
    const d = new Date();
    const hace24 = new Date(d.getFullYear(), d.getMonth() - 23, 1).toISOString().slice(0, 10);
    const desde = FECHA_RE.test(String(req.query.desde || '')) ? String(req.query.desde) : hace24;
    const hasta = FECHA_RE.test(String(req.query.hasta || '')) ? String(req.query.hasta) : hoy;

    const params = [desde, hasta];
    const delCapitulo = (n) => `f.id_propietario IN (SELECT ur.id_usuario FROM public.usuario_rol ur WHERE ur.activo = true AND ur.id_capitulo = $${n})`;
    let alcance;
    let modo;
    if (esGlobal) {
      const cap = Number(req.query.capitulo);
      if (Number.isInteger(cap) && cap > 0) {
        params.push(cap);
        alcance = delCapitulo(params.length);
      } else {
        alcance = 'TRUE';
      }
      modo = 'global';
    } else if (esAsociado(req)) {
      params.push(req.userId);
      alcance = `(f.id_propietario = $${params.length} OR f.id_propietario_legal = $${params.length})`;
      modo = 'propio';
    } else {
      if (idCapitulo == null) return res.status(200).json({ desde, hasta, modo: 'capitulo', filas: [], capitulos: [] });
      params.push(idCapitulo);
      alcance = delCapitulo(params.length);
      modo = 'capitulo';
    }

    const filas = await query(
      `SELECT to_char(date_trunc('month', pr.fecha), 'YYYY-MM') AS mes,
              f.id_finca, f.nombre_finca, f.id_propietario, f.mapa_latitud::float AS lat, f.mapa_logitud::float AS lng,
              COALESCE(c.nombre, 'Sin tipo') AS tipo,
              COALESCE(cp.nombre, c.nombre, 'Producto') AS producto,
              COALESCE(u.abrev, u.nombre, '') AS unidad,
              COALESCE(NULLIF(TRIM(f.id_privincia::text), ''), 'Sin provincia') AS provincia,
              COALESCE(NULLIF(TRIM(f.id_distrito::text), ''), 'Sin distrito') AS distrito,
              COALESCE(NULLIF(TRIM(f.id_corregimiento::text), ''), 'Sin corregimiento') AS corregimiento,
              SUM(pr.cantidad)::float AS cantidad,
              SUM(pr.cantidad * COALESCE(fp.precio, 0))::float AS valor,
              COUNT(*)::int AS registros,
              COUNT(*) FILTER (WHERE pr.demo)::int AS demo,
              COUNT(*) FILTER (WHERE pr.demo AND (f.id_propietario = ${Number(req.userId) || 0} OR f.id_propietario_legal = ${Number(req.userId) || 0}))::int AS demo_mio
       FROM public.produccion_registros pr
       JOIN public.finca_productos fp ON fp.id = pr.id_finca_producto
       JOIN public.fincas f ON f.id_finca = fp.finca_id
       LEFT JOIN public.categorias c ON c.id = fp.categoria_producto
       LEFT JOIN public.catalogo_productos cp ON cp.id = COALESCE(fp.subproducto_id, fp.producto_id)
       LEFT JOIN public.unidades_medida u ON u.id = cp.unidad_medida_id
       WHERE pr.fecha BETWEEN $1 AND $2 AND ${alcance}
       GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12
       ORDER BY 1`,
      params
    );

    const capitulos = esGlobal
      ? (await query('SELECT id_capitulo, nombre_capitulo FROM public.capitulo ORDER BY nombre_capitulo')).rows
      : [];
    return res.status(200).json({ desde, hasta, modo, filas: filas.rows, capitulos, poligonos: await poligonosSinPunto(filas.rows) });
  } catch (error) {
    next(error);
  }
};
