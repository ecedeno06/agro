import { query } from '../db.js';
import { crearNotificaciones } from './notificaciones.service.js';
import { hoyIso } from '../helpers/cuotas.engine.js';

/**
 * Recordatorio de ventas a crédito con saldo (lechería L1), una vez al día entre las 8:00 y las 18:59 de Panamá.
 * Al vendedor (el asociado):
 *  - "por vencer": vence dentro de 3 días (un aviso por venta).
 *  - "vence hoy":  el día del vencimiento (un aviso por venta).
 * La tabla avisos_venta evita repetir el mismo aviso. Sin montos en el mensaje.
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
  return crearNotificaciones(filas);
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
