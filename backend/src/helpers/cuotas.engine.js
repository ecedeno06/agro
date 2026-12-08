/**
 * Motor del estado de cuenta de cuotas de un asociado en un capítulo.
 *
 * Reglas:
 *  - El asociado debe una cuota por mes desde el mes en que se le asignó el rol
 *    de asociado en el capítulo.
 *  - El monto de cada mes sale de la configuración vigente en ese mes
 *    (cuota_config.vigente_desde), por lo que puede variar con el tiempo.
 *  - Cada mes vence el día `dia_vencimiento`; si tras los `dias_gracia` sigue sin
 *    cubrirse la cuota completa, se le suma un cargo por mora (fijo o %).
 *  - Los pagos APROBADOS se aplican en orden cronológico al mes más antiguo con
 *    saldo (primero su mora y cuota). Lo que sobra cubre meses futuros
 *    (adelanto). Se muestran los meses hasta diciembre del año en curso más los años futuros de la configuración (anios_visibles); si un pago grande cubre
 *    más, el horizonte se amplía hasta donde alcance (tope HORIZONTE_MAX_MESES)
 *    y solo lo que exceda ese tope queda como saldo a favor.
 *
 * El estado se recalcula siempre a partir de los pagos: no hay aplicaciones
 * guardadas que puedan desincronizarse.
 */

/** Años futuros que ve el asociado (cuota_config.anios_visibles): 0 = solo el año en curso. */
export const ANIOS_VISIBLES_DEFECTO = 1;
export const ANIOS_VISIBLES_MAX = 5;

/**
 * Meses a mostrar después del mes actual: hasta diciembre del año en curso más
 * los años futuros que definió tesorería en la configuración vigente.
 */
function horizonteInicial({ configs, hoy = hoyIso() }) {
  const [hy, hm] = String(hoy).split('-').map(Number);
  const vigente = [...(configs || [])]
    .map(c => ({ ...c, desde: isoFecha(c.vigente_desde) }))
    .filter(c => c.desde <= hoy)
    .sort((a, b) => a.desde.localeCompare(b.desde))
    .pop() || (configs || [])[0];
  const n = Number(vigente?.anios_visibles);
  const anios = Number.isInteger(n) && n >= 0 ? Math.min(n, ANIOS_VISIBLES_MAX) : ANIOS_VISIBLES_DEFECTO;
  return anios * 12 + (12 - hm);
}
/** Tope del adelanto visible: 50 años. */
export const HORIZONTE_MAX_MESES = 600;

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

const pad = (n) => String(n).padStart(2, '0');

/** 'YYYY-MM-DD' de una fecha (Date o string) sin desfases de zona horaria. */
export function isoFecha(v) {
  if (!v) return null;
  if (typeof v === 'string') return v.slice(0, 10);
  return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
}

export function hoyIso() {
  return isoFecha(new Date());
}

function sumarDias(iso, dias) {
  const [y, m, d] = iso.split('-').map(Number);
  const f = new Date(Date.UTC(y, m - 1, d + dias));
  return `${f.getUTCFullYear()}-${pad(f.getUTCMonth() + 1)}-${pad(f.getUTCDate())}`;
}

function siguienteMes(anio, mes) {
  return mes === 12 ? [anio + 1, 1] : [anio, mes + 1];
}

/** Configuración vigente para el mes (la última con vigente_desde <= primer día del mes). */
function configDelMes(configs, primerDia) {
  let vigente = null;
  for (const c of configs) {
    if (c.vigente_desde <= primerDia) vigente = c;
    else break;
  }
  return vigente;
}

function calcularMora(config, cuota) {
  if (!config || config.mora_tipo === 'ninguno') return 0;
  const valor = Number(config.mora_valor) || 0;
  if (valor <= 0) return 0;
  return config.mora_tipo === 'porcentaje' ? r2((cuota * valor) / 100) : r2(valor);
}

/**
 * @param {object} p
 * @param {string} p.inicio        Fecha de asignación del rol (YYYY-MM-DD)
 * @param {Array}  p.configs       [{vigente_desde, monto_mensual, dia_vencimiento, mora_tipo, mora_valor, dias_gracia}]
 * @param {Array}  p.pagos         Pagos aprobados [{id_pago, fecha_pago, monto}]
 * @param {string} [p.hoy]
 * @param {object} [p.simulado]    Pago hipotético {monto, fecha_pago} para la vista previa
 */
export function calcularEstadoCuenta(args) {
  let horizonte = horizonteInicial(args);
  let r = calcularConHorizonte(args, horizonte);
  // Pago adelantado mayor que el horizonte: se amplía hasta cubrirlo.
  while (!r.sin_cuota && r.resumen.saldo_favor > 0 && horizonte < HORIZONTE_MAX_MESES) {
    const cuota = r.meses[r.meses.length - 1]?.cuota || 0;
    if (cuota <= 0) break;
    horizonte = Math.min(HORIZONTE_MAX_MESES, horizonte + Math.ceil(r.resumen.saldo_favor / cuota) + 1);
    r = calcularConHorizonte(args, horizonte);
  }
  // Todo el horizonte quedó pagado: se muestra un mes más para que siempre haya «próximo vencimiento».
  if (!r.sin_cuota && !r.resumen.proximo && horizonte < HORIZONTE_MAX_MESES) {
    const siguiente = calcularConHorizonte(args, horizonte + 1);
    if (siguiente.resumen.proximo) r = siguiente;
  }
  return r;
}

function calcularConHorizonte({ inicio, configs, pagos, hoy = hoyIso(), simulado = null }, horizonte) {
  const cfgs = [...(configs || [])]
    .map(c => ({ ...c, vigente_desde: isoFecha(c.vigente_desde).slice(0, 7) + '-01' }))
    .sort((a, b) => a.vigente_desde.localeCompare(b.vigente_desde));

  const resultadoVacio = (motivo) => ({
    sin_cuota: true,
    motivo,
    meses: [],
    pagos: [],
    resumen: { deuda_vencida: 0, meses_vencidos: 0, mora_total: 0, mora_pendiente: 0, saldo_favor: 0, total_pagado: 0, proximo: null, cubierto_hasta: null, meses_adelantados: 0 },
    opciones: []
  });
  if (!inicio) return resultadoVacio('No tiene rol de asociado en este capítulo.');
  if (cfgs.length === 0) return resultadoVacio('El capítulo aún no tiene configurado el monto de la cuota.');

  // 1. Meses desde el inicio hasta hoy + horizonte
  const [hy, hm] = hoy.split('-').map(Number);
  const inicioIso = isoFecha(inicio);
  let [y, m] = inicioIso.split('-').map(Number);
  let [ly, lm] = [hy, hm];
  for (let i = 0; i < horizonte; i++) [ly, lm] = siguienteMes(ly, lm);

  const meses = [];
  while (y < ly || (y === ly && m <= lm)) {
    const primerDia = `${y}-${pad(m)}-01`;
    const cfg = configDelMes(cfgs, primerDia);
    const cuota = cfg ? r2(cfg.monto_mensual) : 0;
    const dia = cfg ? Math.min(Math.max(Number(cfg.dia_vencimiento) || 1, 1), 28) : 1;
    // El primer mes no puede vencer antes de la fecha en que se asignó el rol.
    const vencimiento = [`${y}-${pad(m)}-${pad(dia)}`, inicioIso].sort()[1];
    meses.push({
      anio: y,
      mes: m,
      cuota,
      vencimiento,
      fecha_mora: sumarDias(vencimiento, cfg ? Number(cfg.dias_gracia) || 0 : 0),
      mora_posible: cfg ? calcularMora(cfg, cuota) : 0,
      mora: 0,
      pagado: 0,
      aplicaciones: []
    });
    [y, m] = siguienteMes(y, m);
  }

  // 2. Asignar mora a los meses cuya fecha límite pasó antes de `fecha` sin cubrir la cuota
  const evaluarMora = (fecha) => {
    for (const x of meses) {
      if (x.mora === 0 && x.cuota > 0 && x.mora_posible > 0 && x.fecha_mora < fecha && x.pagado < x.cuota) {
        x.mora = x.mora_posible;
      }
    }
  };

  // 3. Aplicar pagos en orden cronológico
  const lista = [...(pagos || [])].map(p => ({ ...p, fecha_pago: isoFecha(p.fecha_pago), monto: r2(p.monto) }));
  if (simulado) lista.push({ id_pago: 'simulado', fecha_pago: isoFecha(simulado.fecha_pago) || hoy, monto: r2(simulado.monto), simulado: true });
  lista.sort((a, b) => a.fecha_pago.localeCompare(b.fecha_pago) || (a.simulado ? 1 : 0) - (b.simulado ? 1 : 0) || Number(a.id_pago) - Number(b.id_pago));

  let saldoFavor = 0;
  let totalPagado = 0;
  const detallePagos = [];
  for (const p of lista) {
    evaluarMora(p.fecha_pago);
    let resto = p.monto;
    const aplicado = [];
    for (const x of meses) {
      if (resto <= 0) break;
      const debe = r2(x.cuota + x.mora - x.pagado);
      if (debe <= 0) continue;
      const toma = r2(Math.min(debe, resto));
      x.pagado = r2(x.pagado + toma);
      x.aplicaciones.push({ id_pago: p.id_pago, monto: toma });
      aplicado.push({ anio: x.anio, mes: x.mes, monto: toma });
      resto = r2(resto - toma);
    }
    if (resto > 0) saldoFavor = r2(saldoFavor + resto);
    if (!p.simulado) totalPagado = r2(totalPagado + p.monto);
    detallePagos.push({ id_pago: p.id_pago, simulado: !!p.simulado, aplicado, a_favor: resto > 0 ? resto : 0 });
  }
  evaluarMora(hoy);

  // 4. Estado por mes y resumen
  const mesActual = `${hy}-${pad(hm)}`;
  let deudaVencida = 0;
  let mesesVencidos = 0;
  let moraTotal = 0;
  let moraPendiente = 0;
  let proximo = null;
  for (const x of meses) {
    const total = r2(x.cuota + x.mora);
    x.total = total;
    x.saldo = r2(Math.max(0, total - x.pagado));
    const clave = `${x.anio}-${pad(x.mes)}`;
    const vencido = x.vencimiento < hoy;
    if (x.cuota === 0) x.estado = 'sin_cuota';
    else if (x.saldo === 0) x.estado = clave > mesActual ? 'adelantado' : 'pagado';
    else if (x.pagado > 0) x.estado = vencido ? 'parcial_vencido' : 'parcial';
    else if (vencido) x.estado = 'vencido';
    else x.estado = clave > mesActual ? 'futuro' : 'por_vencer';

    moraTotal = r2(moraTotal + x.mora);
    // Mora aún no cubierta: los pagos cubren primero la mora y luego la cuota del mes
    if (x.mora > 0 && x.saldo > 0) moraPendiente = r2(moraPendiente + Math.max(0, x.mora - x.pagado));
    if (vencido && x.saldo > 0) {
      deudaVencida = r2(deudaVencida + x.saldo);
      mesesVencidos++;
    } else if (!vencido && x.saldo > 0 && !proximo) {
      proximo = { anio: x.anio, mes: x.mes, vencimiento: x.vencimiento, monto: x.saldo };
    }
    delete x.mora_posible;
    delete x.fecha_mora;
  }

  // Último mes de la racha pagada sin huecos desde el inicio, y meses adelantados.
  let cubiertoHasta = null;
  for (const x of meses) {
    if (x.cuota > 0 && x.saldo > 0) break;
    if (x.cuota > 0) cubiertoHasta = { anio: x.anio, mes: x.mes };
  }
  const mesesAdelantados = meses.filter(x => x.estado === 'adelantado').length;

  // 5. Atajos de pago
  const opciones = [];
  if (deudaVencida > 0) opciones.push({ clave: 'al_dia', etiqueta: 'Ponerme al día', monto: deudaVencida });
  const pendientesFuturos = meses.filter(x => x.vencimiento >= hoy && x.saldo > 0);
  for (const n of [1, 3, 6, 12]) {
    if (pendientesFuturos.length < n) break;
    const monto = r2(deudaVencida + pendientesFuturos.slice(0, n).reduce((s, x) => s + x.saldo, 0));
    opciones.push({
      clave: `adelantar_${n}`,
      etiqueta: n === 1 ? (deudaVencida > 0 ? 'Al día + próximo mes' : 'Próximo mes') : `${deudaVencida > 0 ? 'Al día + ' : ''}${n} meses`,
      monto
    });
  }

  return {
    sin_cuota: false,
    meses,
    pagos: detallePagos,
    resumen: {
      deuda_vencida: deudaVencida,
      meses_vencidos: mesesVencidos,
      mora_total: moraTotal,
      mora_pendiente: moraPendiente,
      saldo_favor: saldoFavor,
      total_pagado: totalPagado,
      proximo,
      cubierto_hasta: cubiertoHasta,
      meses_adelantados: mesesAdelantados
    },
    opciones
  };
}
