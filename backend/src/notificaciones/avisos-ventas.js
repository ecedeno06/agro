import { query } from '../db.js';
import { crearNotificaciones } from './notificaciones.service.js';
import { hoyIso } from '../helpers/cuotas.engine.js';

/**
 * Recordatorio de ventas a crédito con saldo (lechería L1), una vez al día entre las 8:00 y las 18:59 de Panamá.
 * Al vendedor (el asociado):
 *  - "por vencer": vence dentro de 3 días (un aviso por venta).
 *  - "vence hoy":  el día del vencimiento (un aviso por venta).
 * También la leche de «Mi Lechería» con plazo de pago (avisos_leche).
 * Las tablas avisos_venta y avisos_leche evitan repetir el mismo aviso. Sin montos en el mensaje.
 */
const DIAS_ANTES = 3;
const HORA_PANAMA = 8;
let ultimoDia = null;
let tarea = null;

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const fechaCorta = (iso) => { const [, m, d] = iso.split('-').map(Number); return `${d} de ${MESES[m - 1]}`; };
const sumarDias = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const queEs = (t) => ({ reses: 'reses', cerdos: 'cerdos', aves: 'aves', productos: 'productos' }[t] || 'productos');

async function reservar(idVenta, clave) {
  const r = await query(
    'INSERT INTO public.avisos_venta (id_venta, clave) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING id_venta', [idVenta, clave]);
  return r.rowCount > 0;
}

export async function revisarVentasCredito() {
  const hoy = hoyIso();
  const r = await query(
    `SELECT v.id_venta, v.id_vendedor, v.tipo, (v.liquidacion IS NOT NULL) AS es_leche,
            COALESCE(NULLIF(TRIM(v.comprador_nombre), ''), 'el comprador') AS comprador,
            to_char(v.fecha_vencimiento, 'YYYY-MM-DD') AS vence
     FROM public.ventas v
     WHERE v.estado = 'activa' AND v.forma_pago = 'credito' AND v.saldo > 0 AND v.id_vendedor IS NOT NULL
       AND v.fecha_vencimiento BETWEEN $1::date AND $2::date`,
    [hoy, sumarDias(hoy, DIAS_ANTES)]);
  const filas = [];
  for (const v of r.rows) {
    const que = v.es_leche ? 'el pago de leche' : `la venta de ${queEs(v.tipo)}`;
    if (v.vence === hoy) {
      if (await reservar(v.id_venta, 'hoy')) filas.push({
        idUsuario: v.id_vendedor, tipo: 'venta', titulo: '⏰ Un cobro vence hoy',
        mensaje: `Hoy vence ${que} #${v.id_venta} a ${v.comprador} y todavía tiene saldo. Si ya le pagaron, anote el abono en Mis Ventas.`,
        enlace: '/dashboard/mis-ventas',
      });
    } else if (await reservar(v.id_venta, 'antes')) {
      filas.push({
        idUsuario: v.id_vendedor, tipo: 'venta', titulo: '💵 Un cobro vence pronto',
        mensaje: `${que[0].toUpperCase() + que.slice(1)} #${v.id_venta} a ${v.comprador} vence el ${fechaCorta(v.vence)} y todavía tiene saldo.`,
        enlace: '/dashboard/mis-ventas',
      });
    }
  }
  // Leche de «Mi Lechería»: compradores con plazo. Se avisa por la entrega más antigua sin pagar
  // (3 días antes y el día que vence); al pagarla, la siguiente trae su propio aviso.
  const leche = await query(
    `SELECT c.id, c.nombre, c.id_finca_producto, f.id_propietario,
            to_char(MIN(pe.fecha + c.plazo_dias), 'YYYY-MM-DD') AS vence
     FROM public.leche_compradores c
     JOIN public.finca_productos fp ON fp.id = c.id_finca_producto
     JOIN public.fincas f ON f.id_finca = fp.finca_id
     JOIN public.produccion_entregas pe ON pe.id_comprador = c.id AND pe.id_venta IS NULL
     WHERE c.activo AND c.plazo_dias IS NOT NULL AND f.id_propietario IS NOT NULL
     GROUP BY c.id, c.nombre, c.id_finca_producto, f.id_propietario
     HAVING MIN(pe.fecha + c.plazo_dias) BETWEEN $1::date AND $2::date`,
    [hoy, sumarDias(hoy, DIAS_ANTES)]);
  for (const c of leche.rows) {
    const enlace = `/dashboard/mi-lecheria?producto=${c.id_finca_producto}`;
    if (c.vence === hoy) {
      if (await reservarLeche(c.id, `hoy:${c.vence}`)) filas.push({
        idUsuario: c.id_propietario, tipo: 'venta', titulo: '⏰ Hoy le deben pagar la leche',
        mensaje: `Hoy vence el plazo de pago de ${c.nombre} por la leche que le entregó. Si ya le pagó, anótelo en Mi Lechería.`,
        enlace,
      });
    } else if (await reservarLeche(c.id, `antes:${c.vence}`)) {
      filas.push({
        idUsuario: c.id_propietario, tipo: 'venta', titulo: '🥛 Pago de leche por vencer',
        mensaje: `El ${fechaCorta(c.vence)} vence el plazo de pago de ${c.nombre} por la leche que le entregó.`,
        enlace,
      });
    }
  }
  return crearNotificaciones(filas);
}

async function reservarLeche(idComprador, clave) {
  const r = await query(
    'INSERT INTO public.avisos_leche (id_comprador, clave) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING id_comprador', [idComprador, clave]);
  return r.rowCount > 0;
}

function horaPanama() {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Panama', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
}

export async function ensureAvisosVentas() {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS public.avisos_venta (
        id_venta integer NOT NULL,
        clave varchar(20) NOT NULL,
        creado_en timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (id_venta, clave)
      )`);
    await query(`
      CREATE TABLE IF NOT EXISTS public.avisos_leche (
        id_comprador integer NOT NULL,
        clave varchar(30) NOT NULL,
        creado_en timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (id_comprador, clave)
      )`);
    if (tarea) return;
    const revisar = async () => {
      const hoy = hoyIso();
      const h = horaPanama();
      if (ultimoDia === hoy || h < HORA_PANAMA || h > 18) return;
      ultimoDia = hoy;
      try {
        const n = await revisarVentasCredito();
        if (n) console.log(`[Avisos de ventas] ${n} aviso(s) enviados.`);
      } catch (e) {
        ultimoDia = null;
        console.error('[Avisos de ventas]', e.message);
      }
    };
    tarea = setInterval(revisar, 10 * 60 * 1000);
    tarea.unref();
    setTimeout(revisar, 60 * 1000).unref();
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar los avisos de ventas:', error.message);
  }
}
