import { Injectable, signal } from '@angular/core';
import { environment } from '../../../environments/environment';

/**
 * Pagos de cuotas por verificar (contador junto a «Tesorería» en el menú).
 * Solo responde para tesoreros y superadmin; a los demás no se les consulta otra vez.
 */
@Injectable({ providedIn: 'root' })
export class PendientesTesoreriaService {
  readonly total = signal(0);
  private temporizador: ReturnType<typeof setInterval> | null = null;
  private sinAcceso = false;

  iniciar(): void {
    if (this.temporizador) return;
    this.sinAcceso = false;
    void this.cargar();
    this.temporizador = setInterval(() => void this.cargar(), 2 * 60 * 1000);
  }

  detener(): void {
    if (this.temporizador) clearInterval(this.temporizador);
    this.temporizador = null;
    this.total.set(0);
  }

  async cargar(): Promise<void> {
    if (this.sinAcceso) return;
    const token = localStorage.getItem('agro_session_token');
    if (!token) return;
    try {
      const r = await fetch(`${environment.apiUrl}/tesoreria/pendientes`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
      if (r.status === 403) { this.sinAcceso = true; this.detener(); return; }
      if (!r.ok) return;
      const d = await r.json();
      this.total.set(Number(d.total) || 0);
    } catch { /* sin conexión: se intenta en el próximo ciclo */ }
  }
}
