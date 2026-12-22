import { Injectable, signal } from '@angular/core';
import { environment } from '../../../environments/environment';

/** Margen de ganancia que se propone si el asociado no ha guardado otro en «Mi perfil». */
export const MARGEN_DEFECTO = 25;

const r2 = (n: number): number => Math.round(n * 100) / 100;
/** Redondea hacia arriba al centavo: con ese precio se llega al margen (no queda un centavo corto). */
export const arribaCentavo = (n: number): number => Math.ceil(Math.round(n * 1e6) / 1e4) / 100;

/**
 * Precio mínimo de venta para ganar un margen sobre lo que se recibe (neto):
 *   neto mínimo  = costo ÷ (1 − margen)
 *   total mínimo = neto mínimo + gastos de la venta (transporte, comisión…)
 * Con varios renglones (reses, productos), los gastos se reparten según el precio de cada uno,
 * igual que al registrar la venta: cada renglón sube en la misma proporción.
 */
export function precioMinimo(costos: number[], gastos: number, margenPct: number): { total: number; neto: number; renglones: number[] } | null {
  const m = Number(margenPct) / 100;
  if (!(m >= 0 && m < 1)) return null;
  const netos = costos.map(c => Math.max(0, Number(c) || 0) / (1 - m));
  const neto = netos.reduce((s, n) => s + n, 0);
  if (!(neto > 0)) return null;
  const g = Math.max(0, Number(gastos) || 0);
  const factor = (neto + g) / neto;
  return { total: r2(neto + g), neto: r2(neto), renglones: netos.map(n => r2(n * factor)) };
}

/** Margen de una venta: ganancia ÷ neto recibido × 100 (null si no hay neto). */
export function margenDe(neto: number, costo: number): number | null {
  return neto > 0 ? ((neto - costo) / neto) * 100 : null;
}

/** El margen que el asociado guardó en «Mi perfil» (se pide una vez por sesión). */
@Injectable({ providedIn: 'root' })
export class MargenVentaService {
  readonly margen = signal<number>(MARGEN_DEFECTO);
  private carga: Promise<number> | null = null;

  private headers(): Record<string, string> {
    const token = localStorage.getItem('agro_session_token');
    return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  }

  cargar(): Promise<number> {
    this.carga ??= fetch(`${environment.apiUrl}/usuarios/margen-venta`, { headers: this.headers(), cache: 'no-store' })
      .then(r => r.json().then(d => ({ ok: r.ok, d })))
      .then(({ ok, d }) => {
        if (ok && Number.isFinite(Number(d?.margen))) this.margen.set(Number(d.margen));
        return this.margen();
      })
      .catch(() => { this.carga = null; return this.margen(); });
    return this.carga;
  }

  async guardar(margen: number): Promise<string> {
    const res = await fetch(`${environment.apiUrl}/usuarios/margen-venta`, { method: 'PUT', headers: this.headers(), body: JSON.stringify({ margen }) });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.message || 'No se pudo guardar el margen.');
    this.margen.set(Number(data.margen));
    return data.message;
  }
}
