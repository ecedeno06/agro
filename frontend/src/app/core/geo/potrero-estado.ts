/**
 * Estado de ocupación/descanso de un potrero a partir de su último registro
 * de entrada o salida de ganado y de los días de descanso de su pasto.
 */
export interface DatosOcupacion {
  ocupado_desde?: string | null;
  descanso_desde?: string | null;
  reses_ocupacion?: number | null;
}

export type TipoEstado = 'ocupado' | 'descanso' | 'listo' | 'sin';

export interface EstadoPotrero {
  tipo: TipoEstado;
  /** Días ocupado o días de descanso, según el tipo. */
  dias: number;
  /** Días de descanso que pide el pasto. */
  requeridos: number;
  /** % del descanso cumplido (0-100). */
  avance: number;
  /** Fecha (YYYY-MM-DD) en que el potrero queda listo. */
  listoEl: string | null;
  /** Días de ocupación sugeridos: descanso ÷ (potreros − 1). */
  sugerido: number | null;
  /** Lleva más días ocupado que lo sugerido. */
  excedido: boolean;
  /** Etiqueta corta para el mapa. */
  corto: string;
}

/** Fecha local de hoy (YYYY-MM-DD). */
export function hoyLocal(): string {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

const diasEntre = (desde: string, hasta: string): number =>
  Math.max(0, Math.round((Date.parse(hasta + 'T00:00:00Z') - Date.parse(desde + 'T00:00:00Z')) / 86400000));

const sumarDias = (fecha: string, dias: number): string =>
  new Date(Date.parse(fecha + 'T00:00:00Z') + dias * 86400000).toISOString().slice(0, 10);

export function estadoPotrero(p: DatosOcupacion, diasRequeridos: number, totalPotreros: number, hoy = hoyLocal()): EstadoPotrero {
  const requeridos = Math.max(0, Number(diasRequeridos) || 0);
  const sugerido = totalPotreros > 1 && requeridos > 0 ? Math.max(1, Math.round(requeridos / (totalPotreros - 1))) : null;
  const base = { requeridos, sugerido, listoEl: null, excedido: false, avance: 0 };

  if (p.ocupado_desde) {
    const dias = diasEntre(p.ocupado_desde, hoy);
    return { ...base, tipo: 'ocupado', dias, excedido: sugerido != null && dias > sugerido, corto: `🐄 ${dias} d` };
  }
  if (p.descanso_desde) {
    const dias = diasEntre(p.descanso_desde, hoy);
    const listoEl = sumarDias(p.descanso_desde, requeridos);
    if (dias >= requeridos) {
      return { ...base, tipo: 'listo', dias, listoEl, avance: 100, corto: '✅ Listo' };
    }
    return {
      ...base, tipo: 'descanso', dias, listoEl,
      avance: requeridos ? Math.round((dias / requeridos) * 100) : 100,
      corto: `⏳ ${dias}/${requeridos} d`
    };
  }
  return { ...base, tipo: 'sin', dias: 0, corto: '' };
}

/** dd-mmm (ej. 20-dic) para mostrar fechas cortas. */
export function fechaCorta(iso: string | null): string {
  if (!iso) return '';
  const meses = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const [a, m, d] = iso.split('-').map(Number);
  return `${d}-${meses[m - 1]}${a !== new Date().getFullYear() ? ' ' + a : ''}`;
}
