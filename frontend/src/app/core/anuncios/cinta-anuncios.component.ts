import { Component, computed, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { avisar, confirmar } from '../avisos/avisos';
import { Anuncio, AnunciosService, haceCuanto, iconoAnuncio } from './anuncios.service';

/**
 * Cinta de anuncios bajo la barra superior: los anuncios activos del capítulo
 * van uno tras otro, cada uno con su remitente, desplazándose sin fin. Se
 * detiene al pasar el mouse. Con "reducir
 * movimiento" no se desplaza sola: se recorre deslizando.
 * Solo el creador y la administración pueden abrir un anuncio (para desactivarlo).
 */
@Component({
  selector: 'app-cinta-anuncios',
  standalone: true,
  imports: [NgTemplateOutlet],
  template: `
    @if (lista().length) {
      <div class="ca" [class.ca-pausa]="pausa()" role="region" aria-label="Anuncios del capítulo"
           (mouseenter)="pausa.set(true)" (mouseleave)="pausa.set(false)">
        <span class="ca-etiqueta" aria-hidden="true">📢 Anuncios</span>
        <div class="ca-ventana">
          <div class="ca-pista" [style.animation-duration.s]="duracion()">
            @for (vuelta of [0, 1]; track vuelta) {
              <div class="ca-grupo" [attr.aria-hidden]="vuelta === 1">
                @for (a of lista(); track a.id) {
                  <!-- Solo el creador / la administración pueden abrirlo (para desactivarlo); los demás solo lo leen -->
                  <ng-template #contenido>
                    <span class="ca-icono">{{ icono(a.tipo) }}</span>
                    <span class="ca-remitente">{{ a.remitente || 'Usuario' }}{{ a.rol_remitente ? ' · ' + a.rol_remitente : '' }} · {{ hace(a.inicio) }}</span>
                    <span class="ca-sep">—</span>
                    <span class="ca-mensaje">{{ a.mensaje }}</span>
                  </ng-template>
                  @if (a.puede_desactivar) {
                    <button type="button" [class]="'ca-item ca-accion ' + a.tipo" (click)="abrir(a)" [attr.tabindex]="vuelta === 1 ? -1 : 0"
                            title="Su anuncio: toque para desactivarlo"><ng-container [ngTemplateOutlet]="contenido"></ng-container></button>
                  } @else {
                    <span [class]="'ca-item ' + a.tipo"><ng-container [ngTemplateOutlet]="contenido"></ng-container></span>
                  }
                  @if (a.enlace) {
                    <a class="ca-link" [href]="a.enlace" target="_blank" rel="noopener noreferrer" [attr.tabindex]="vuelta === 1 ? -1 : 0" title="Abrir enlace">↗</a>
                  }
                  <span class="ca-punto" aria-hidden="true">•</span>
                }
              </div>
            }
          </div>
        </div>
        <span class="ca-cuenta" [title]="lista().length + ' anuncio(s)'">{{ lista().length }}</span>
      </div>
    }

    @if (abierto(); as a) {
      <div class="ca-fondo" (click)="abierto.set(null)">
        <div class="ca-modal" [class]="'ca-modal ' + a.tipo" role="dialog" aria-modal="true" (click)="$event.stopPropagation()">
          <div class="ca-modal-cab">
            <span class="ca-modal-icono">{{ icono(a.tipo) }}</span>
            <div>
              <strong>{{ a.remitente || 'Usuario' }}</strong>
              <small>{{ a.rol_remitente || '' }} · {{ hace(a.inicio) }} · vence {{ fecha(a.fin) }}</small>
            </div>
          </div>
          <p class="ca-modal-texto">{{ a.mensaje }}</p>
          @if (a.enlace) { <a class="ca-enlace" [href]="a.enlace" target="_blank" rel="noopener noreferrer">Abrir enlace ↗</a> }
          <div class="ca-modal-acciones">
            @if (a.puede_desactivar) {
              <button type="button" class="ca-btn ca-peligro" (click)="desactivar(a)" title="Lo quita de la cinta de todo el capítulo">Desactivar anuncio</button>
            }
            <button type="button" class="ca-btn ca-primario" (click)="abierto.set(null)">Cerrar</button>
          </div>
        </div>
      </div>
    }
  `,
  styles: [`
    :host { display: block; }
    .ca {
      display: flex; align-items: center; gap: 10px; height: 38px; padding: 0 10px 0 0; overflow: hidden;
      background: var(--surface-color); border-bottom: 1px solid var(--border-color);
    }
    .ca-etiqueta {
      flex: none; height: 100%; display: flex; align-items: center; padding: 0 12px; font-size: 12px; font-weight: 800;
      color: #fff; background: var(--brand-600); white-space: nowrap;
    }
    .ca-ventana { flex: 1; min-width: 0; overflow: hidden; mask-image: linear-gradient(to right, transparent, #000 24px, #000 calc(100% - 24px), transparent); }
    .ca-pista { display: flex; width: max-content; animation: ca-correr linear infinite; }
    .ca-pausa .ca-pista, .ca-pista:focus-within { animation-play-state: paused; }
    .ca-grupo { display: flex; align-items: center; flex: none; padding-right: 8px; }
    @keyframes ca-correr { from { transform: translateX(0); } to { transform: translateX(-50%); } }
    .ca-item {
      display: inline-flex; align-items: center; gap: 6px; padding: 4px 8px; border: none; border-radius: 6px; background: none;
      color: var(--text-main); font: inherit; font-size: 13px; white-space: nowrap; cursor: default;
      &.ca-accion { cursor: pointer; &:hover, &:focus-visible { background: rgba(148, 163, 184, 0.12); } }
    }
    .ca-link { color: var(--brand-600); font-weight: 800; text-decoration: none; padding: 2px 4px; }
    .ca-remitente { font-weight: 700; color: var(--text-muted); font-size: 12px; }
    .ca-sep { color: var(--text-muted); }
    /* Urgente: el texto brilla (resplandor rojo que late; fijo con "reducir movimiento") */
    .ca-item.urgente .ca-mensaje { color: #ef4444; font-weight: 700; animation: ca-brillo 1.6s ease-in-out infinite; }
    @keyframes ca-brillo { 0%, 100% { text-shadow: 0 0 0 rgba(255, 70, 70, 0); } 50% { text-shadow: 0 0 6px rgba(255, 70, 70, 0.95), 0 0 14px rgba(255, 70, 70, 0.7), 0 0 22px rgba(255, 120, 120, 0.45); } }
    .ca-item.aviso .ca-mensaje { font-weight: 600; }
    .ca-punto { color: var(--text-muted); padding: 0 10px; }
    .ca-cuenta {
      flex: none; min-width: 22px; height: 22px; padding: 0 6px; border-radius: 11px; display: grid; place-items: center;
      font-size: 11px; font-weight: 800; color: var(--brand-600); background: rgba(13, 148, 136, 0.14);
    }
    /* Reducir movimiento: sin desplazamiento automático; se recorre deslizando */
    @media (prefers-reduced-motion: reduce) { .ca-pista, .ca-item.urgente .ca-mensaje { animation: none; } .ca-ventana { overflow-x: auto; mask-image: none; } .ca-grupo[aria-hidden="true"] { display: none; } }

    .ca-fondo { position: fixed; inset: 0; z-index: 3000; display: grid; place-items: center; padding: 16px; background: rgba(0, 0, 0, 0.5); }
    .ca-modal {
      width: min(460px, 100%); padding: 18px; border-radius: 14px; background: var(--surface-color); color: var(--text-main);
      border: 1px solid var(--border-color); border-top: 4px solid var(--brand-600); box-shadow: 0 20px 50px rgba(0, 0, 0, 0.4);
      &.aviso { border-top-color: #fbb315; } &.urgente { border-top-color: #dc3c3d; } &.celebracion { border-top-color: #ee7fac; }
    }
    .ca-modal-cab { display: flex; gap: 10px; align-items: center; strong { display: block; } small { color: var(--text-muted); font-size: 12px; } }
    .ca-modal-icono { font-size: 26px; }
    .ca-modal-texto { font-size: 15px; line-height: 1.5; margin: 14px 0; white-space: pre-wrap; word-break: break-word; }
    .ca-enlace { display: inline-block; margin-bottom: 12px; color: var(--brand-600); font-weight: 700; }
    .ca-modal-acciones { display: flex; justify-content: flex-end; gap: 8px; }
    .ca-btn {
      padding: 0.5rem 0.9rem; border-radius: 0.6rem; border: 1px solid var(--border-color); background: none; color: var(--text-main);
      font: inherit; font-weight: 600; font-size: 0.85rem; cursor: pointer;
      &.ca-primario { background: var(--brand-600); border-color: var(--brand-600); color: #fff; }
      &.ca-peligro { color: #dc3c3d; border-color: rgba(220, 60, 61, 0.45); }
    }
  `]
})
export class CintaAnunciosComponent {
  private readonly svc = inject(AnunciosService);
  readonly lista = this.svc.activos;
  pausa = signal(false);
  abierto = signal<Anuncio | null>(null);
  /** Velocidad constante: más texto, más segundos (≈ 70 px/s). */
  duracion = computed(() => Math.max(20, this.lista().reduce((s, a) => s + a.mensaje.length + (a.remitente || '').length + 30, 0) * 7 / 70));
  icono = iconoAnuncio;
  hace = haceCuanto;
  fecha(iso: string): string { return iso.slice(0, 10).split('-').reverse().join('/'); }
  abrir(a: Anuncio): void { this.abierto.set(a); }
  async desactivar(a: Anuncio): Promise<void> {
    const ok = await confirmar('Dejará de verse en la cinta de todos los usuarios del capítulo.', { titulo: 'Desactivar anuncio', aceptar: 'Desactivar', peligro: true });
    if (!ok) return;
    this.abierto.set(null);
    try { avisar(await this.svc.desactivar(a.id), 'exito'); } catch (e: any) { avisar(e.message, 'error'); }
  }
}
