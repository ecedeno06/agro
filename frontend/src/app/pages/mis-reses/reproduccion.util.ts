import { environment } from '../../../environments/environment';

export type TipoEvento = 'celo' | 'servicio' | 'diagnostico' | 'aborto' | 'secado' | 'parto';
export type EstadoRepro = 'vacia' | 'servida' | 'prenada' | 'seca' | 'parida';

export interface CriaParto { sexo: 'M' | 'H'; viva: boolean; peso?: number | null; arete?: string | null; nombre?: string | null; id_res?: number; /** La cría ya no está en Mis Reses. */ borrada?: boolean; }

export interface EventoRepro {
  id: number;
  tipo: TipoEvento;
  fecha: string;
  metodo?: string | null;
  resultado?: string | null;
  id_toro?: number | null;
  toro_texto?: string | null;
  toro_arete?: string | null;
  toro_nombre?: string | null;
  crias?: CriaParto[] | null;
  notas?: string | null;
}

export interface EstadoReproRes {
  estado: EstadoRepro;
  desde: string | null;
  parto_probable: string | null;
  secar_el: string | null;
  partos: number;
  ultimo_parto: string | null;
  servicios_ciclo: number;
  dias_abiertos: number | null;
}

export const TIPOS_EVENTO: { v: TipoEvento; t: string; i: string }[] = [
  { v: 'celo', t: 'Celo', i: '💗' },
  { v: 'servicio', t: 'Servicio', i: '🐂' },
  { v: 'diagnostico', t: 'Diagnóstico', i: '🩺' },
  { v: 'secado', t: 'Secado', i: '🥛' },
  { v: 'parto', t: 'Parto', i: '🐮' },
  { v: 'aborto', t: 'Aborto', i: '⚠️' }
];

export const ESTADOS_REPRO: Record<EstadoRepro, { t: string; i: string; c: string }> = {
  vacia: { t: 'Vacía', i: '⚪', c: '#64748b' },
  servida: { t: 'Servida', i: '🐂', c: '#b45309' },
  prenada: { t: 'Preñada', i: '🤰', c: '#0d9488' },
  seca: { t: 'Seca (preñada)', i: '🥛', c: '#2563eb' },
  parida: { t: 'Recién parida', i: '🐮', c: '#7c3aed' }
};

/** Pendiente de «📌 Qué le toca» (L7). */
export interface TocaItem {
  id_res: number; arete?: string | null; nombre?: string | null; nombre_finca?: string | null;
  tipo: 'celo' | 'diagnostico' | 'secado' | 'parto' | 'vacia' | 'novilla' | 'retiro' | 'retiro_fin';
  /** Evento que conviene anotar; null en los avisos del retiro de la leche (L8). */
  titulo: string; detalle: string; fecha: string; atrasado: boolean; accion: TipoEvento | null; avisar: boolean;
}

/** La leche de la vaca en su ficha (L8): días en leche y controles de la lactancia. */
export interface LecheVaca {
  del: number | null; seca: boolean; lactancia: number;
  controles: { fecha: string; total: number; del: number | null }[];
  promedio: number | null; pico: { fecha: string; total: number } | null;
}

export const ICONOS_TOCA: Record<string, string> = { celo: '💗', diagnostico: '🩺', secado: '🥛', parto: '🐮', vacia: '⚪', novilla: '🐂', retiro: '🚫', retiro_fin: '✅' };

export interface ReferenciaRepro { clave: string; nombre: string; unidad: string; valor: number; inicial: number; min: number; max: number; ayuda: string; }

export const tipoEvento = (v: string) => TIPOS_EVENTO.find(t => t.v === v) || { v, t: v, i: '•' };

/** Texto corto del detalle de un evento. */
export function detalleEvento(e: EventoRepro): string {
  if (e.tipo === 'servicio') {
    const toro = e.id_toro ? (e.toro_arete || e.toro_nombre || `res ${e.id_toro}`) : e.toro_texto;
    return `${e.metodo === 'inseminacion' ? 'Inseminación' : 'Monta'}${toro ? ' · ' + toro : ''}`;
  }
  if (e.tipo === 'diagnostico') return `${e.metodo === 'ecografia' ? 'Ecografía' : 'Palpación'} · ${e.resultado === 'prenada' ? 'preñada' : 'vacía'}`;
  if (e.tipo === 'parto') {
    return (e.crias || []).map(c => `${c.sexo === 'H' ? 'hembra' : 'macho'}${c.viva ? '' : ' (nació muerta)'}${c.peso ? ` ${c.peso} kg` : ''}${c.viva ? (c.borrada ? ' · cría borrada' : ' · ' + ([c.arete, c.nombre].filter(Boolean).join(' · ') || 'sin arete')) : ''}`).join(', ');
  }
  return '';
}

/**
 * Fecha en letras: «jueves 17 de septiembre de 2026». Va debajo de los campos de fecha,
 * porque el navegador puede mostrarlos como mes/día/año y se cruzan el día y el mes.
 */
export function fechaLetras(iso?: string | null): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
  const [a, m, d] = iso.split('-').map(Number);
  const meses = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const dias = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  return `${dias[new Date(Date.UTC(a, m - 1, d)).getUTCDay()]} ${d} de ${meses[m - 1]} de ${a}`;
}

/** Fecha corta: 20 oct 2026. */
export function fechaCorta(iso?: string | null): string {
  if (!iso) return '—';
  const [a, m, d] = iso.split('-').map(Number);
  const meses = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  return `${d} ${meses[m - 1]} ${a}`;
}

/** Días desde hoy (Panamá) hasta la fecha; negativo si ya pasó. */
export function diasHasta(iso?: string | null): number | null {
  if (!iso) return null;
  const hoy = new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);
  return Math.round((Date.parse(iso + 'T12:00:00Z') - Date.parse(hoy + 'T12:00:00Z')) / 86400000);
}

export const hoyPanama = () => new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);

export const API_REPRO = `${environment.apiUrl}/reproduccion`;

export function headersRepro(): Record<string, string> {
  const token = localStorage.getItem('agro_session_token');
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}
