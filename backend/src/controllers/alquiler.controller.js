import { query, withTransaction } from '../db.js';
import { registrarAuditoria } from '../security/auditoria.service.js';
import { enSegundoPlano } from '../notificaciones/notificaciones.service.js';
import { avisarCobroAlquiler } from '../notificaciones/eventos.js';

/**
 * Alquiler de pasto. El dueño de una finca (arrendador) define cómo cobra
 * (por cabeza al mes, por cabeza al día, por hectárea al mes o monto fijo al
 * mes) y, si quiere, un precio distinto por potrero. Las reses de otros
 * asociados (arrendatarios) que pastan en su finca generan el cobro según los
 * días que estuvieron, tomados de res_estadias.
 *
 * Reglas del cálculo (un mes = 30 días):
 *  - cabeza_mes: precio / 30 por res y día.
 *  - cabeza_dia: precio por res y día.
 *  - hectarea_mes: precio × hectáreas del potrero / 30 por día ocupado, repartido
 *    entre las reses de terceros que estaban ese día en el potrero.
 *  - fijo_mes: precio / 30 por día ocupado, repartido entre las reses de terceros
 *    que estaban ese día en la finca (el precio por potrero no aplica).
 * Cada cobro cubre desde el día siguiente al último cobro (o la primera
 * estadía) hasta la fecha elegida, así ningún día se cobra dos veces.
 *
 * Alcance: solo datos propios (fincas propias o cobros donde la sesión es parte).
 */

export const MODALIDADES = ['cabeza_mes', 'cabeza_dia', 'hectarea_mes', 'fijo_mes'];
const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DIAS = 400;
const DIA_MS = 86400000;

const auditar = (req, evento, descripcion) =>
  registrarAuditoria({ idUsuario: req.userId, evento, descripcion, ip: req.ip, userAgent: req.headers['user-agent'] }).catch(() => {});
const entero = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};
const hoyISO = () => new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);
const sumarDias = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * DIA_MS).toISOString().slice(0, 10);
const diasEntre = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DIA_MS);
const r2 = (n) => Math.round(n * 100) / 100;
const fechaValida = (s) => FECHA_RE.test(s) && !Number.isNaN(Date.parse(s));
const NOMBRE = (a) => `TRIM(CONCAT(${a}.nombre, ' ', COALESCE(${a}.apellidos, '')))`;

/** Fincas propias con su tarifa y potreros. */
async function fincasPropias(idUsuario, idFinca = null) {
  const params = [idUsuario];
  if (idFinca) params.push(idFinca);
  const f = await query(
    `SELECT f.id_finca, f.nombre_finca, t.activo, t.modalidad, t.precio::float AS precio, t.notas,
            (SELECT COALESCE(SUM(fp.hectareas), 0)::float FROM public.finca_pastos fp WHERE fp.id_finca = f.id_finca) AS ha_pasto
     FROM public.fincas f LEFT JOIN public.alquiler_tarifas t ON t.id_finca = f.id_finca
     WHERE f.id_propietario = $1 ${idFinca ? 'AND f.id_finca = $2' : ''}
     ORDER BY f.nombre_finca`,
    params
  );
  if (!f.rows.length) return [];
  const p = await query(
    `SELECT p.id_potrero, p.id_finca, p.nombre, p.hectareas::float AS hectareas, p.precio_alquiler::float AS precio_alquiler,
            cp.nombre AS pasto
     FROM public.potreros p LEFT JOIN public.cat_pasto cp ON cp.id = p.id_pasto
     WHERE p.id_finca = ANY($1::bigint[]) ORDER BY p.nombre`,
    [f.rows.map(x => x.id_finca)]
  );
  return f.rows.map(x => ({ ...x, potreros: p.rows.filter(y => Number(y.id_finca) === Number(x.id_finca)) }));
}

/** Primer día sin cobrar para un arrendatario en una finca (null si no hay estadías). */
async function inicioPendiente(idFinca, idArrendatario) {
  const c = await query(
    `SELECT to_char(MAX(hasta), 'YYYY-MM-DD') AS hasta FROM public.alquiler_cobros
     WHERE id_finca = $1 AND id_arrendatario = $2 AND estado <> 'anulado'`,
    [idFinca, idArrendatario]
  );
  if (c.rows[0]?.hasta) return sumarDias(c.rows[0].hasta, 1);
  const e = await query(
    'SELECT to_char(MIN(desde), \'YYYY-MM-DD\') AS desde FROM public.res_estadias WHERE id_finca = $1 AND id_propietario = $2',
    [idFinca, idArrendatario]
  );
  return e.rows[0]?.desde || null;
}

/**
 * Calcula lo que debe cada arrendatario de una finca entre `desde` y `hasta`
 * (ambos incluidos). Devuelve un Map idArrendatario -> { reses, dias_res, total }.
 * `desdePor` permite un inicio distinto por arrendatario (lo ya cobrado no cuenta).
 */
export async function calcularFinca(finca, desdePor, hasta) {
  const inicios = [...desdePor.values()].filter(Boolean);
  if (!inicios.length) return new Map();
  const desdeMin = inicios.sort()[0];
  const e = await query(
    `SELECT e.id_res, e.id_potrero, e.id_propietario, to_char(e.desde, 'YYYY-MM-DD') AS desde,
            to_char(e.hasta, 'YYYY-MM-DD') AS hasta, r.arete, r.nombre
     FROM public.res_estadias e JOIN public.reses r ON r.id_res = e.id_res
     WHERE e.id_finca = $1 AND e.id_propietario IS NOT NULL AND e.id_propietario <> $2
       AND e.desde <= $4::date AND (e.hasta IS NULL OR e.hasta > $3::date)`,
    [finca.id_finca, finca.id_propietario, desdeMin, hasta]
  );
  const precioBase = Number(finca.precio) || 0;
  const potreros = new Map(finca.potreros.map(p => [Number(p.id_potrero), p]));
  const precioDe = (idPotrero) => {
    const p = idPotrero ? potreros.get(Number(idPotrero)) : null;
    return p && p.precio_alquiler != null ? Number(p.precio_alquiler) : precioBase;
  };
  const haDe = (idPotrero) => {
    const p = idPotrero ? potreros.get(Number(idPotrero)) : null;
    return p ? Number(p.hectareas) || 0 : Number(finca.ha_pasto) || 0;
  };

  // Recorre día por día: quién estaba y dónde
  const porRes = new Map(); // id_res -> fila
  const totalDias = diasEntre(desdeMin, hasta) + 1;
  for (let i = 0; i < totalDias; i++) {
    const dia = sumarDias(desdeMin, i);
    const presentes = e.rows.filter(x => x.desde <= dia && (!x.hasta || x.hasta > dia));
    if (!presentes.length) continue;
    // Para repartir costos por área o fijos: reses de terceros por potrero / en la finca
    const porPotrero = new Map();
    for (const x of presentes) {
      const k = x.id_potrero ? Number(x.id_potrero) : 0;
      porPotrero.set(k, (porPotrero.get(k) || 0) + 1);
    }
    for (const x of presentes) {
      const idArr = Number(x.id_propietario);
      const inicio = desdePor.get(idArr);
      if (!inicio || dia < inicio) continue; // ya cobrado o no se pidió
      let monto = 0;
      const precio = precioDe(x.id_potrero);
      switch (finca.modalidad) {
        case 'cabeza_dia': monto = precio; break;
        case 'cabeza_mes': monto = precio / 30; break;
        case 'hectarea_mes': monto = (precio * haDe(x.id_potrero) / 30) / porPotrero.get(x.id_potrero ? Number(x.id_potrero) : 0); break;
        case 'fijo_mes': monto = (precioBase / 30) / presentes.length; break;
      }
      let fila = porRes.get(x.id_res);
      if (!fila) {
        fila = { id_res: Number(x.id_res), arete: x.arete, nombre: x.nombre, id_arrendatario: idArr, dias: 0, monto: 0, potreros: new Set() };
        porRes.set(x.id_res, fila);
      }
      fila.dias += 1;
      fila.monto += monto;
      const p = x.id_potrero ? potreros.get(Number(x.id_potrero)) : null;
      if (p) fila.potreros.add(p.nombre);
    }
  }

  const resultado = new Map();
  for (const f of porRes.values()) {
    let g = resultado.get(f.id_arrendatario);
    if (!g) { g = { reses: [], dias_res: 0, total: 0 }; resultado.set(f.id_arrendatario, g); }
    const monto = r2(f.monto);
    g.reses.push({ id_res: f.id_res, arete: f.arete, nombre: f.nombre, dias: f.dias, monto, potreros: [...f.potreros].join(', ') || null });
    g.dias_res += f.dias;
    g.total = r2(g.total + monto);
  }
  for (const g of resultado.values()) g.reses.sort((a, b) => b.monto - a.monto || String(a.arete).localeCompare(String(b.arete)));
  return resultado;
}

/** Arrendatarios con estadías en la finca que aún tienen días sin cobrar hasta `hasta`. */
async function pendientesDeFinca(finca, hasta) {
  const a = await query(
    `SELECT DISTINCT e.id_propietario AS id, ${NOMBRE('u')} AS nombre
     FROM public.res_estadias e LEFT JOIN public.usuarios u ON u."idUsuario" = e.id_propietario
     WHERE e.id_finca = $1 AND e.id_propietario IS NOT NULL AND e.id_propietario <> $2 AND e.desde <= $3::date`,
    [finca.id_finca, finca.id_propietario, hasta]
  );
  const desdePor = new Map();
  const nombres = new Map();
  for (const x of a.rows) {
    const inicio = await inicioPendiente(finca.id_finca, x.id);
    if (inicio && inicio <= hasta) {
      desdePor.set(Number(x.id), inicio);
      nombres.set(Number(x.id), x.nombre);
    }
  }
  const calculo = await calcularFinca(finca, desdePor, hasta);
  const filas = [];
  for (const [idArr, g] of calculo) {
    if (!g.dias_res) continue;
    filas.push({
      id_finca: Number(finca.id_finca), nombre_finca: finca.nombre_finca, modalidad: finca.modalidad, precio: finca.precio,
      id_arrendatario: idArr, nombre_arrendatario: nombres.get(idArr) || '—',
      desde: desdePor.get(idArr), hasta, total_reses: g.reses.length, dias_res: g.dias_res, total: g.total, reses: g.reses
    });
  }
  return filas;
}

function leerHasta(v) {
  const hoy = hoyISO();
  const hasta = v ? String(v).slice(0, 10) : hoy;
  if (!fechaValida(hasta)) return { error: 'La fecha "hasta" no es válida.' };
  if (hasta > hoy) return { error: 'No se puede cobrar días futuros.' };
  return { hasta };
}

async function fincaConTarifa(idUsuario, idFinca) {
  if (!idFinca) return { error: 'Seleccione la finca.', status: 400 };
  const [f] = await fincasPropias(idUsuario, idFinca);
  if (!f) return { error: 'La finca no existe o no es suya.', status: 404 };
  if (!f.modalidad) return { error: `${f.nombre_finca} no tiene tarifa de alquiler.`, status: 400 };
  if (!f.activo) return { error: `El alquiler de ${f.nombre_finca} está desactivado.`, status: 400 };
  return { finca: { ...f, id_propietario: idUsuario } };
}

/** GET /api/alquiler/tarifas — fincas propias con su tarifa y potreros */
export const getTarifas = async (req, res, next) => {
  try {
    return res.status(200).json(await fincasPropias(req.userId));
  } catch (error) {
    next(error);
  }
};

/** PUT /api/alquiler/tarifas/:idFinca { activo, modalidad, precio, notas, potreros: [{ id_potrero, precio }] } */
export const guardarTarifa = async (req, res, next) => {
  try {
    const idFinca = entero(req.params.idFinca);
    const [finca] = idFinca ? await fincasPropias(req.userId, idFinca) : [];
    if (!finca) return res.status(404).json({ message: 'La finca no existe o no es suya.' });
    const b = req.body || {};
    const modalidad = String(b.modalidad || '');
    const precio = Number(b.precio);
    if (!MODALIDADES.includes(modalidad)) return res.status(400).json({ message: 'Elija la forma de cobro.' });
    if (!Number.isFinite(precio) || precio < 0 || precio > 9999999) return res.status(400).json({ message: 'Indique un precio válido (0 o más).' });
    if (modalidad === 'hectarea_mes' && !finca.potreros.length && !(finca.ha_pasto > 0)) {
      return res.status(400).json({ message: 'Para cobrar por hectárea registre los potreros o las hectáreas de pasto en Pastos y Agua.' });
    }
    const precios = [];
    for (const p of Array.isArray(b.potreros) ? b.potreros : []) {
      const id = entero(p?.id_potrero);
      if (!id || !finca.potreros.some(x => Number(x.id_potrero) === id)) continue;
      const v = p.precio === '' || p.precio == null ? null : Number(p.precio);
      if (v != null && (!Number.isFinite(v) || v < 0 || v > 9999999)) return res.status(400).json({ message: 'Hay un precio de potrero inválido.' });
      precios.push([id, v == null ? null : r2(v)]);
    }
    const notas = b.notas ? String(b.notas).trim().slice(0, 500) || null : null;
    await withTransaction(async (tx) => {
      await tx(
        `INSERT INTO public.alquiler_tarifas (id_finca, activo, modalidad, precio, notas, actualizado_por, actualizado_en)
         VALUES ($1, $2, $3, $4, $5, $6, now())
         ON CONFLICT (id_finca) DO UPDATE SET activo = EXCLUDED.activo, modalidad = EXCLUDED.modalidad, precio = EXCLUDED.precio,
           notas = EXCLUDED.notas, actualizado_por = EXCLUDED.actualizado_por, actualizado_en = now()`,
        [idFinca, b.activo !== false, modalidad, r2(precio), notas, req.userId]
      );
      for (const [id, v] of precios) {
        await tx('UPDATE public.potreros SET precio_alquiler = $2 WHERE id_potrero = $1 AND id_finca = $3', [id, v, idFinca]);
      }
    });
    auditar(req, 'ALQUILER_TARIFA', `Finca #${idFinca}: ${modalidad} ${precio}${b.activo === false ? ' (desactivado)' : ''}`);
    return res.status(200).json({ message: `Tarifa de ${finca.nombre_finca} guardada.` });
  } catch (error) {
    next(error);
  }
};

/** GET /api/alquiler/pendientes?hasta=YYYY-MM-DD — lo que falta cobrar en mis fincas */
export const getPendientes = async (req, res, next) => {
  try {
    const { hasta, error } = leerHasta(req.query.hasta);
    if (error) return res.status(400).json({ message: error });
    const fincas = (await fincasPropias(req.userId)).filter(f => f.modalidad && f.activo);
    const filas = [];
    for (const f of fincas) filas.push(...await pendientesDeFinca({ ...f, id_propietario: req.userId }, hasta));
    // Fincas propias con reses de terceros pero sin tarifa (para avisar)
    const sinTarifa = await query(
      `SELECT f.nombre_finca, COUNT(r.id_res)::int AS reses
       FROM public.fincas f JOIN public.reses r ON r.id_finca = f.id_finca AND r.estado = 'activa'
       LEFT JOIN public.alquiler_tarifas t ON t.id_finca = f.id_finca
       WHERE f.id_propietario = $1 AND r.id_propietario IS NOT NULL AND r.id_propietario <> $1
         AND (t.id_finca IS NULL OR NOT t.activo)
       GROUP BY f.nombre_finca ORDER BY f.nombre_finca`,
      [req.userId]
    );
    return res.status(200).json({ hasta, filas, sin_tarifa: sinTarifa.rows });
  } catch (error) {
    next(error);
  }
};

/** POST /api/alquiler/cobros { id_finca, id_arrendatario, hasta, notas } — genera el cobro */
export const crearCobro = async (req, res, next) => {
  try {
    const b = req.body || {};
    const { hasta, error } = leerHasta(b.hasta);
    if (error) return res.status(400).json({ message: error });
    const idArr = entero(b.id_arrendatario);
    const t = await fincaConTarifa(req.userId, entero(b.id_finca));
    if (t.error) return res.status(t.status).json({ message: t.error });
    if (!idArr || idArr === Number(req.userId)) return res.status(400).json({ message: 'Seleccione a quién cobrar.' });
    const notas = b.notas ? String(b.notas).trim().slice(0, 500) || null : null;
    const finca = t.finca;

    const resultado = await withTransaction(async (tx) => {
      // Un cobro a la vez por finca y arrendatario (evita cobrar dos veces el mismo período)
      await tx('SELECT pg_advisory_xact_lock($1, $2)', [Number(finca.id_finca), idArr]);
      const desde = await inicioPendiente(finca.id_finca, idArr);
      if (!desde || desde > hasta) return { error: 'No hay días sin cobrar en ese período.' };
      if (diasEntre(desde, hasta) + 1 > MAX_DIAS) return { error: `El período es muy largo (máximo ${MAX_DIAS} días): elija una fecha "hasta" anterior.` };
      const g = (await calcularFinca(finca, new Map([[idArr, desde]]), hasta)).get(idArr);
      if (!g || !g.dias_res) return { error: 'Sus reses no estuvieron en la finca en ese período.' };
      const ins = await tx(
        `INSERT INTO public.alquiler_cobros (id_finca, id_arrendador, id_arrendatario, desde, hasta, modalidad, precio,
           total_reses, dias_res, total, detalle, notas, creado_por)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $2) RETURNING id_cobro`,
        [finca.id_finca, req.userId, idArr, desde, hasta, finca.modalidad, finca.precio, g.reses.length, g.dias_res, g.total,
         JSON.stringify(g.reses), notas]
      );
      const id = ins.rows[0].id_cobro;
      for (const r of g.reses) {
        if (!(r.monto > 0)) continue;
        await tx(
          `INSERT INTO public.res_gastos (id_res, fecha, tipo, descripcion, cantidad, unidad, monto, proveedor, notas, creado_por,
             id_cobro_alquiler, id_propietario)
           VALUES ($1, $2, 'alquiler', $3, $4, 'días', $5, $6, $7, $8, $9, $10)`,
          [r.id_res, hasta, `Alquiler de pasto en ${finca.nombre_finca}`.slice(0, 200), r.dias, r.monto,
           String(finca.nombre_finca).slice(0, 120), `Cobro de alquiler #${id} (${desde} al ${hasta})`, req.userId, id, idArr]
        );
      }
      return { id, desde, g };
    });
    if (resultado.error) return res.status(400).json({ message: resultado.error });
    enSegundoPlano(() => avisarCobroAlquiler(resultado.id, 'nuevo'));
    auditar(req, 'ALQUILER_COBRO', `Cobro #${resultado.id}: finca #${finca.id_finca} a usuario #${idArr}, ${resultado.desde} al ${hasta}, ${resultado.g.total}`);
    return res.status(201).json({ message: `Cobro generado: ${resultado.g.reses.length} res(es), ${resultado.g.dias_res} días-res.`, id_cobro: resultado.id });
  } catch (error) {
    next(error);
  }
};

/** GET /api/alquiler/cobros — cobros donde la sesión cobra o paga */
export const getCobros = async (req, res, next) => {
  try {
    const r = await query(
      `SELECT c.id_cobro, c.id_finca, f.nombre_finca, c.id_arrendador, ${NOMBRE('ua')} AS nombre_arrendador,
              c.id_arrendatario, ${NOMBRE('ub')} AS nombre_arrendatario,
              to_char(c.desde, 'YYYY-MM-DD') AS desde, to_char(c.hasta, 'YYYY-MM-DD') AS hasta, c.modalidad,
              c.precio::float AS precio, c.total_reses, c.dias_res, c.total::float AS total, c.detalle, c.estado, c.notas,
              c.pagado_en, c.motivo_anulacion, c.anulado_en, c.creado_en,
              CASE WHEN c.id_arrendador = $1 THEN 'cobro' ELSE 'pago' END AS rol
       FROM public.alquiler_cobros c
       JOIN public.fincas f ON f.id_finca = c.id_finca
       LEFT JOIN public.usuarios ua ON ua."idUsuario" = c.id_arrendador
       LEFT JOIN public.usuarios ub ON ub."idUsuario" = c.id_arrendatario
       WHERE c.id_arrendador = $1 OR c.id_arrendatario = $1
       ORDER BY c.creado_en DESC LIMIT 500`,
      [req.userId]
    );
    return res.status(200).json(r.rows);
  } catch (error) {
    next(error);
  }
};

async function cobroDelArrendador(req) {
  const id = entero(req.params.id);
  const r = id ? await query('SELECT id_cobro, id_finca, id_arrendador, id_arrendatario, estado, total_reses, hasta FROM public.alquiler_cobros WHERE id_cobro = $1', [id]) : { rows: [] };
  const c = r.rows[0];
  if (!c) return { error: 'Cobro no encontrado.', status: 404 };
  if (Number(c.id_arrendador) !== Number(req.userId)) return { error: 'Solo el dueño de la finca puede cambiar este cobro.', status: 403 };
  return { c };
}

/** POST /api/alquiler/cobros/:id/pagado { pagado } — marca (o desmarca) el cobro como pagado */
export const marcarPagado = async (req, res, next) => {
  try {
    const { c, error, status } = await cobroDelArrendador(req);
    if (error) return res.status(status).json({ message: error });
    if (c.estado === 'anulado') return res.status(409).json({ message: 'El cobro está anulado.' });
    const pagado = req.body?.pagado !== false;
    await query(
      `UPDATE public.alquiler_cobros SET estado = $2, pagado_en = CASE WHEN $2 = 'pagado' THEN now() END WHERE id_cobro = $1`,
      [c.id_cobro, pagado ? 'pagado' : 'pendiente']
    );
    if (pagado) enSegundoPlano(() => avisarCobroAlquiler(c.id_cobro, 'pagado'));
    auditar(req, 'ALQUILER_PAGADO', `Cobro #${c.id_cobro} ${pagado ? 'pagado' : 'pendiente de nuevo'}`);
    return res.status(200).json({ message: pagado ? `Cobro #${c.id_cobro} marcado como pagado.` : `Cobro #${c.id_cobro} vuelve a pendiente.` });
  } catch (error) {
    next(error);
  }
};

/** POST /api/alquiler/cobros/:id/anular { motivo } — quita el gasto de las reses; esos días se pueden volver a cobrar */
export const anularCobro = async (req, res, next) => {
  try {
    const { c, error, status } = await cobroDelArrendador(req);
    if (error) return res.status(status).json({ message: error });
    if (c.estado === 'anulado') return res.status(409).json({ message: 'El cobro ya está anulado.' });
    // Solo el último cobro: anular uno anterior dejaría sus días sin poder volver a cobrarse
    const posterior = await query(
      `SELECT id_cobro FROM public.alquiler_cobros
       WHERE id_finca = $1 AND id_arrendatario = $2 AND estado <> 'anulado' AND hasta > $3 ORDER BY hasta LIMIT 1`,
      [c.id_finca, c.id_arrendatario, c.hasta]
    );
    if (posterior.rows[0]) {
      return res.status(409).json({ message: `Primero anule el cobro #${posterior.rows[0].id_cobro}, que es posterior: solo se puede anular el último cobro.` });
    }
    const motivo = req.body?.motivo ? String(req.body.motivo).trim().slice(0, 300) || null : null;
    await withTransaction(async (tx) => {
      await tx('DELETE FROM public.res_gastos WHERE id_cobro_alquiler = $1', [c.id_cobro]);
      await tx(
        `UPDATE public.alquiler_cobros SET estado = 'anulado', motivo_anulacion = $2, anulado_en = now() WHERE id_cobro = $1`,
        [c.id_cobro, motivo]
      );
    });
    enSegundoPlano(() => avisarCobroAlquiler(c.id_cobro, 'anulado'));
    auditar(req, 'ALQUILER_ANULADO', `Cobro #${c.id_cobro} anulado${motivo ? ': ' + motivo : ''}`);
    return res.status(200).json({ message: `Cobro #${c.id_cobro} anulado: se quitó el gasto de sus ${c.total_reses} res(es).` });
  } catch (error) {
    next(error);
  }
};
