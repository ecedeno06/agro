import { query } from '../db.js';
import { crearNotificaciones } from './notificaciones.service.js';
import { estadosCuentaCapitulo } from '../controllers/cuotas-v2.controller.js';
import { hoyIso } from '../helpers/cuotas.engine.js';

/**
 * Recordatorio diario de cuotas (fase 6), una vez al día entre las 8:00 y las 18:59 de Panamá:
 *  - "por vencer": la próxima cuota vence en 3 días o menos (una vez por mes de cuota).
 *  - "vencida":    tiene cuota(s) vencida(s) sin pagar (una vez por mes de cuota vencido).
 * La tabla avisos_cuota evita repetir el mismo aviso (también si hay dos procesos o un reinicio).
 */
const DIAS_ANTES = 3;
const HORA_PANAMA = 8;
let ultimoDia = null;
let tarea = null;

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const nombreMes = (anio, mes) => `${MESES[mes - 1]} ${anio}`;
const fechaCorta = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${d} de ${MESES[m - 1]}`; };
const sumarDias = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const clave = (x) => `${x.anio}-${String(x.mes).padStart(2, '0')}`;

/** Reserva el aviso (idUsuario, clave); devuelve true si es la primera vez. */
async function reservar(idUsuario, k) {
  const r = await query(
    'INSERT INTO public.avisos_cuota (id_usuario, clave) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING id_usuario', [idUsuario, k]);
  return r.rowCount > 0;
}

export async function revisarCuotas() {
  const hoy = hoyIso();
  const limite = sumarDias(hoy, DIAS_ANTES);
  const caps = await query('SELECT id_capitulo FROM public.capitulo WHERE activo = true');
  let enviados = 0;
  for (const { id_capitulo } of caps.rows) {
    const cuentas = await estadosCuentaCapitulo(id_capitulo);
    const filas = [];
    for (const { id_usuario, est } of cuentas) {
      if (est.sin_cuota) continue;
      // Vencida: la más reciente con saldo; un aviso por cada mes que vence.
      const vencidos = est.meses.filter(x => x.cuota > 0 && x.saldo > 0 && x.vencimiento < hoy);
      if (vencidos.length) {
        const ultimo = vencidos[vencidos.length - 1];
        if (await reservar(id_usuario, `vencida:${clave(ultimo)}`)) {
          filas.push({
            idUsuario: id_usuario, tipo: 'cuota', titulo: '⚠️ Cuota vencida',
            mensaje: vencidos.length === 1
              ? `Su cuota de ${nombreMes(ultimo.anio, ultimo.mes)} venció el ${fechaCorta(ultimo.vencimiento)}. Póngase al día con el tesorero de su capítulo.`
              : `Tiene ${vencidos.length} cuotas vencidas (la última, ${nombreMes(ultimo.anio, ultimo.mes)}). Póngase al día con el tesorero de su capítulo.`,
            enlace: '/dashboard/mis-cuotas',
          });
        }
      }
      // Por vencer: la próxima cuota con saldo vence dentro de 3 días.
      const p = est.resumen.proximo;
      if (p && p.vencimiento >= hoy && p.vencimiento <= limite && await reservar(id_usuario, `por_vencer:${clave(p)}`)) {
        filas.push({
          idUsuario: id_usuario, tipo: 'cuota', titulo: '💳 Su cuota vence pronto',
          mensaje: p.vencimiento === hoy
            ? `Su cuota de ${nombreMes(p.anio, p.mes)} vence hoy.`
            : `Su cuota de ${nombreMes(p.anio, p.mes)} vence el ${fechaCorta(p.vencimiento)}.`,
          enlace: '/dashboard/mis-cuotas',
        });
      }
    }
    enviados += await crearNotificaciones(filas);
  }
  return enviados;
}

function horaPanama() {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Panama', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
}

export async function ensureAvisosCuotas() {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS public.avisos_cuota (
        id_usuario bigint NOT NULL,
        clave varchar(40) NOT NULL,
        creado_en timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (id_usuario, clave)
      )`);
    if (tarea) return;
    const revisar = async () => {
      const hoy = hoyIso();
      // Entre las 8:00 y las 18:59 de Panamá la fecha del servidor (UTC) coincide con la de Panamá.
      const h = horaPanama();
      if (ultimoDia === hoy || h < HORA_PANAMA || h > 18) return;
      ultimoDia = hoy;
      try {
        const n = await revisarCuotas();
        if (n) console.log(`[Avisos de cuotas] ${n} aviso(s) enviados.`);
      } catch (e) {
        ultimoDia = null; // se reintenta en la próxima vuelta
        console.error('[Avisos de cuotas]', e.message);
      }
    };
    tarea = setInterval(revisar, 10 * 60 * 1000);
    tarea.unref();
    setTimeout(revisar, 60 * 1000).unref();
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar los avisos de cuotas:', error.message);
  }
}
