import { Component, Input, OnInit, inject, signal } from '@angular/core';
import { avisar } from '../avisos/avisos';
import { IaService, RespuestaIA } from './ia.service';

/**
 * Botón «✨ …» que pide algo a la IA y muestra la respuesta en un panel debajo
 * (copiar, volver a generar, cerrar). Uso:
 *   <app-ia-boton etiqueta="Explicar con IA" titulo="Resumen del reporte" [ejecutar]="explicar"></app-ia-boton>
 * Si la IA no está activa en el servidor, no se muestra.
 */
@Component({
  selector: 'app-ia-boton',
  standalone: true,
  template: `
    @if (ia.activa()) {
      <button type="button" class="ia-btn" (click)="generar()" [disabled]="cargando()" [title]="ayuda || etiqueta">
        ✨ {{ cargando() ? 'Pensando…' : etiqueta }}
      </button>
      @if (abierto()) {
        <div class="ia-panel" role="region" [attr.aria-label]="titulo" aria-live="polite">
          <div class="ia-cab">
            <strong>✨ {{ titulo }}</strong>
            <button type="button" class="ia-x" (click)="abierto.set(false)" aria-label="Cerrar">✕</button>
          </div>
          @if (cargando()) {
            <p class="ia-cargando"><span class="ia-punto"></span><span class="ia-punto"></span><span class="ia-punto"></span> La IA está revisando sus datos…</p>
          } @else if (error()) {
            <p class="ia-error">{{ error() }}</p>
          } @else {
            <div class="ia-texto">{{ respuesta() }}</div>
          }
          <div class="ia-pie">
            <small>Generado con IA a partir de sus datos: revíselo antes de decidir.{{ ia.restantes() !== null ? ' Le quedan ' + ia.restantes() + ' consultas hoy.' : '' }}</small>
            <span>
              @if (respuesta() && !cargando()) { <button type="button" class="ia-link" (click)="copiar()">📋 Copiar</button> }
              <button type="button" class="ia-link" (click)="generar()" [disabled]="cargando()">↻ Volver a generar</button>
            </span>
          </div>
        </div>
      }
    }
  `,
  styles: [`
    :host { display: contents; }
    .ia-btn {
      display: inline-flex; align-items: center; gap: 0.35rem; padding: 0.5rem 0.9rem; border-radius: 0.7rem; cursor: pointer;
      border: 1px solid rgba(139, 92, 246, 0.55); color: #7c3aed; font: inherit; font-weight: 700; font-size: 0.85rem;
      background: linear-gradient(135deg, rgba(139, 92, 246, 0.12), rgba(13, 148, 136, 0.12));
      &:hover:not(:disabled) { background: linear-gradient(135deg, rgba(139, 92, 246, 0.22), rgba(13, 148, 136, 0.22)); }
      &:disabled { opacity: 0.7; cursor: progress; }
    }
    :host-context(.dark-theme) .ia-btn { color: #c4b5fd; }
    .ia-panel {
      flex-basis: 100%; width: 100%; margin: 0.6rem 0; padding: 0.9rem 1rem; border-radius: 0.9rem;
      border: 1px solid rgba(139, 92, 246, 0.4); background: var(--surface-color); color: var(--text-main);
      box-shadow: 0 6px 20px rgba(124, 58, 237, 0.08);
    }
    .ia-cab { display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; margin-bottom: 0.5rem; }
    .ia-x { border: none; background: none; color: var(--text-muted); cursor: pointer; font-size: 1rem; }
    .ia-texto { white-space: pre-wrap; line-height: 1.55; font-size: 0.92rem; }
    .ia-error { color: #dc3c3d; margin: 0.3rem 0; }
    .ia-cargando { color: var(--text-muted); display: flex; align-items: center; gap: 0.3rem; margin: 0.3rem 0; }
    .ia-punto { width: 0.45rem; height: 0.45rem; border-radius: 50%; background: #8b5cf6; animation: ia-latido 1s infinite ease-in-out; }
    .ia-punto:nth-child(2) { animation-delay: 0.15s; } .ia-punto:nth-child(3) { animation-delay: 0.3s; }
    @keyframes ia-latido { 0%, 100% { opacity: 0.3; transform: scale(0.8); } 50% { opacity: 1; transform: scale(1); } }
    @media (prefers-reduced-motion: reduce) { .ia-punto { animation: none; } }
    .ia-pie { display: flex; justify-content: space-between; align-items: center; gap: 0.6rem; flex-wrap: wrap; margin-top: 0.7rem;
      small { color: var(--text-muted); font-size: 0.75rem; } span { display: flex; gap: 0.7rem; } }
    .ia-link { border: none; background: none; color: var(--brand-600, #0d9488); font: inherit; font-size: 0.8rem; font-weight: 700; cursor: pointer; padding: 0; }
  `]
})
export class IaBotonComponent implements OnInit {
  readonly ia = inject(IaService);
  @Input({ required: true }) etiqueta = '';
  @Input({ required: true }) titulo = '';
  @Input() ayuda = '';
  /** Función que hace la consulta (p. ej. () => ia.resumen('produccion', datos)). */
  @Input({ required: true }) ejecutar!: () => Promise<RespuestaIA>;
  abierto = signal(false);
  cargando = signal(false);
  respuesta = signal('');
  error = signal('');

  ngOnInit(): void { if (this.ia.activa() === null) void this.ia.cargarEstado(); }

  async generar(): Promise<void> {
    this.abierto.set(true); this.cargando.set(true); this.error.set('');
    try { this.respuesta.set((await this.ejecutar()).respuesta); }
    catch (e: any) { this.respuesta.set(''); this.error.set(e?.message || 'No se pudo consultar a la IA.'); }
    finally { this.cargando.set(false); }
  }
  async copiar(): Promise<void> {
    try { await navigator.clipboard.writeText(this.respuesta()); avisar('Texto copiado.', 'exito'); } catch { avisar('No se pudo copiar.', 'error'); }
  }
}
