import { Injectable, signal } from '@angular/core';
import { environment } from '../../../environments/environment';

export interface RespuestaIA { respuesta: string; restantes: number; }
export interface MensajeIA { role: 'user' | 'assistant'; content: string; }
/** Pantalla de la guía que más usó la IA (para «Ir a la pantalla»). */
export interface PasoIA { id: string; titulo: string; ruta: string | null; }

/**
 * IA generativa del servidor: asistente de la guía, resúmenes de reportes y
 * recomendaciones de potreros. Cada consulta cuenta para el límite diario del usuario.
 */
@Injectable({ providedIn: 'root' })
export class IaService {
  private readonly api = `${environment.apiUrl}/ia`;
  /** null = todavía no se sabe. */
  readonly activa = signal<boolean | null>(null);
  readonly restantes = signal<number | null>(null);
  readonly limite = signal<number | null>(null);

  private async pedir<T>(ruta: string, cuerpo?: unknown): Promise<T> {
    const token = localStorage.getItem('agro_session_token');
    const r = await fetch(`${this.api}${ruta}`, {
      method: cuerpo === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.message || 'No se pudo consultar a la IA.');
    return d as T;
  }
  private alResponder(d: RespuestaIA): RespuestaIA { this.restantes.set(d.restantes); return d; }

  async cargarEstado(): Promise<void> {
    try {
      const d = await this.pedir<{ activa: boolean; restantes: number; limite: number }>('/estado');
      this.activa.set(d.activa); this.restantes.set(d.restantes); this.limite.set(d.limite);
    } catch { this.activa.set(false); }
  }
  guia(pregunta: string, contexto: { id: string; titulo: string; texto: string; ruta: string | null }[], historial: MensajeIA[]): Promise<RespuestaIA & { paso: PasoIA | null }> {
    return this.pedir<RespuestaIA & { paso: PasoIA | null }>('/guia', { pregunta, contexto, historial: historial.map(m => ({ role: m.role, content: m.content })) })
      .then(d => { this.alResponder(d); return d; });
  }
  resumen(reporte: 'produccion' | 'ganaderia' | 'cerdos' | 'aves' | 'lecheria' | 'alquiler' | 'potreros', datos: unknown): Promise<RespuestaIA> {
    return this.pedir<RespuestaIA>('/resumen', { reporte, datos }).then(d => this.alResponder(d));
  }
  potreros(): Promise<RespuestaIA> { return this.pedir<RespuestaIA>('/potreros', {}).then(d => this.alResponder(d)); }
}
