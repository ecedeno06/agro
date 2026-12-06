import { Injectable, computed, signal } from '@angular/core';
import { environment } from '../../../environments/environment';
import { ClaveProgreso, TODOS_LOS_PASOS } from './guia-pasos';

export type ProgresoGuia = Partial<Record<ClaveProgreso, boolean | null>>;

/** Progreso de la Guía del asociado (qué pasos ya hizo el usuario de la sesión). */
@Injectable({ providedIn: 'root' })
export class GuiaService {
  readonly progreso = signal<ProgresoGuia>({});
  readonly cargado = signal(false);
  /** Pasos principales (no opcionales y con verificación) hechos / total. */
  readonly avance = computed(() => {
    const p = this.progreso();
    const principales = TODOS_LOS_PASOS.filter(x => x.hecho && !x.opcional);
    const hechos = principales.filter(x => p[x.hecho!]).length;
    return { hechos, total: principales.length, pct: principales.length ? Math.round((hechos / principales.length) * 100) : 0 };
  });

  async cargar(): Promise<void> {
    try {
      const token = localStorage.getItem('agro_session_token');
      const r = await fetch(`${environment.apiUrl}/guia/progreso`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      if (r.ok) this.progreso.set(await r.json());
    } catch { /* sin progreso: la guía se muestra igual */ }
    this.cargado.set(true);
  }
}
