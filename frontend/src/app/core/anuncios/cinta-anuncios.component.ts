import { Component, computed, inject, signal } from '@angular/core';
import { avisar, pedirIdentidad } from '../avisos/avisos';
import { Anuncio, AnunciosService, haceCuanto, iconoAnuncio } from './anuncios.service';
import { enlaceWhatsapp } from './whatsapp';

/**
 * Cinta de anuncios bajo la barra superior: los anuncios activos del capítulo
 * van uno tras otro, cada uno con su remitente, desplazándose sin fin. Se
 * detiene al pasar el mouse. Con "reducir
 * movimiento" no se desplaza sola: se recorre deslizando.
 * Al tocar un anuncio se abre su detalle con el teléfono del remitente y los botones
 * «Llamar» y «WhatsApp»; el creador y la administración ven además «Desactivar anuncio».
 */
@Component({
  selector: 'app-cinta-anuncios',
  standalone: true,
  imports: [],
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
                  <!-- Toque el anuncio para ver el detalle, el teléfono del remitente y los botones Llamar / WhatsApp -->
                  <button type="button" [class]="'ca-item ca-accion ' + a.tipo" (click)="abrir(a)" [attr.tabindex]="vuelta === 1 ? -1 : 0"
                          title="Ver el anuncio y contactar al remitente">
                    <span class="ca-icono">{{ icono(a.tipo) }}</span>
                    <span class="ca-remitente">{{ a.remitente || 'Usuario' }}{{ a.rol_remitente ? ' · ' + a.rol_remitente : '' }} · {{ hace(a.inicio) }}</span>
                    <span class="ca-sep">—</span>
                    <span class="ca-mensaje">{{ a.mensaje }}</span>
                    @if (a.tipo === 'votacion' && a.puede_votar) { <span class="ca-votar">{{ a.mi_voto == null ? '🗳️ Votar' : '✓ Votó' }}</span> }
                  </button>
                  @if (wa(a); as url) {
                    <a class="ca-wa" [href]="url" target="_blank" rel="noopener noreferrer" [attr.tabindex]="vuelta === 1 ? -1 : 0"
                       [title]="'Escribir a ' + a.remitente + ' por WhatsApp'" [attr.aria-label]="'Escribir a ' + a.remitente + ' por WhatsApp'"><svg width="15" height="15" viewBox="0 0 24 24" fill="#25d366" aria-hidden="true"><path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38a9.9 9.9 0 0 0 4.74 1.21h.01c5.46 0 9.91-4.45 9.91-9.91A9.85 9.85 0 0 0 12.04 2Zm5.8 14.13c-.24.68-1.42 1.3-1.950 1.34-.5.05-.97.23-3.27-.68-2.76-1.090-4.5-3.91-4.64-4.09-.13-.18-1.1-1.47-1.1-2.8 0-1.33.7-1.99.95-2.26.24-.27.53-.34.71-.34h.51c.16 0 .38-.06.6.46.23.54.77 1.87.84 2 .07.14.11.3.02.48-.09.18-.14.29-.27.45-.14.16-.29.35-.41.47-.14.14-.28.28-.12.55.16.27.7 1.16 1.51 1.88 1.04.93 1.91 1.21 2.18 1.35.27.14.43.11.59-.07.16-.18.68-.79.86-1.070.18-.27.36-.23.6-.14.25.09 1.57.74 1.84.88.27.14.45.2.52.32.07.11.07.66-.17 1.33Z"/></svg></a>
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
          @if (a.tipo === 'votacion') {
            <div class="ca-votacion">
              @if (a.puede_votar) {
                <p class="ca-vot-ayuda">{{ a.mi_voto == null ? 'Toque su opción para votar:' : 'Ya votó. Puede cambiar su voto mientras la votación esté abierta:' }}</p>
              } @else {
                <p class="ca-vot-ayuda">Solo votan los usuarios de este capítulo. Resultados hasta ahora:</p>
              }
              @for (o of (a.opciones || []); track $index; let i = $index) {
                <button type="button" class="ca-opcion" [class.elegida]="a.mi_voto === i" [disabled]="!a.puede_votar || votando()" (click)="votar(a, i)">
                  @if (verConteo(a)) { <span class="ca-barra" [style.width.%]="pct(a, i)"></span> }
                  <span class="ca-op-texto">{{ a.mi_voto === i ? '✓ ' : '' }}{{ o }}</span>
                  @if (verConteo(a)) { <span class="ca-op-pct">{{ pct(a, i) }}% · {{ (a.conteo || [])[i] || 0 }}</span> }
                </button>
              }
              <small class="ca-vot-quorum" [class.ok]="a.quorum_alcanzado">Votaron {{ a.total_votos || 0 }} de {{ a.miembros || 0 }} ({{ a.participacion || 0 }}%) · quórum {{ a.quorum || 51 }}%: {{ a.quorum_alcanzado ? '✅ alcanzado' : 'faltan ' + (a.faltan_votos || 0) + ' voto(s)' }}</small>
              <small class="ca-vot-nota">🔒 Voto secreto · {{ a.total_votos || 0 }} voto(s) · cierra el {{ fecha(a.fin) }}{{ verConteo(a) ? '' : ' · el conteo se ve después de votar' }}</small>
            </div>
          } @else if (a.telefono_remitente) {
            <div class="ca-contacto">
              <span class="ca-tel">📞 {{ a.telefono_remitente }}</span>
              <div class="ca-contacto-btns">
                <a class="ca-btn ca-llamar" [href]="'tel:' + tel(a.telefono_remitente)">📞 Llamar</a>
                <a class="ca-btn ca-whatsapp" [href]="waDetalle(a)" target="_blank" rel="noopener noreferrer">💬 WhatsApp</a>
              </div>
            </div>
          } @else {
            <p class="ca-sin-tel">El remitente no tiene teléfono registrado.</p>
          }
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
    /* Cinta como barra flotante con esquinas redondeadas */
    .ca {
      display: flex; align-items: center; gap: 10px; height: 40px; margin: 8px 14px 4px; padding: 0 6px 0 0; overflow: hidden;
      background: var(--surface-color); border: 1px solid var(--border-color); border-radius: 14px;
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.12);
    }
    .ca-etiqueta {
      flex: none; height: 100%; display: flex; align-items: center; padding: 0 12px; font-size: 12px; font-weight: 800;
      color: #fff; background: var(--brand-600); white-space: nowrap; border-radius: 13px 0 0 13px;
    }
    .ca-ventana { flex: 1; min-width: 0; overflow: hidden; mask-image: linear-gradient(to right, transparent, #000 24px, #000 calc(100% - 24px), transparent); }
    .ca-pista { display: flex; width: max-content; animation: ca-correr linear infinite; }
    .ca-pausa .ca-pista, .ca-pista:focus-within { animation-play-state: paused; }
    .ca-grupo { display: flex; align-items: center; flex: none; padding-right: 8px; }
    @keyframes ca-correr { from { transform: translateX(0); } to { transform: translateX(-50%); } }
    .ca-item {
      display: inline-flex; align-items: center; gap: 6px; padding: 5px 12px; border: 1px solid transparent; border-radius: 999px; background: none;
      color: var(--text-main); font: inherit; font-size: 13px; white-space: nowrap; cursor: default;
      &.ca-accion { cursor: pointer; &:hover, &:focus-visible { background: rgba(148, 163, 184, 0.12); border-color: var(--border-color); } }
      &.votacion { background: rgba(124, 58, 237, 0.08); border-color: rgba(124, 58, 237, 0.35); }
      &.urgente { background: rgba(239, 68, 68, 0.07); border-color: rgba(239, 68, 68, 0.3); }
    }
    .ca-link { display: inline-grid; place-items: center; width: 24px; height: 24px; margin-left: 2px; border-radius: 50%; color: var(--brand-600); font-weight: 800; text-decoration: none; background: rgba(13, 148, 136, 0.12); &:hover { background: rgba(13, 148, 136, 0.25); } }
    .ca-wa { display: inline-grid; place-items: center; width: 24px; height: 24px; border-radius: 50%; background: rgba(37, 211, 102, 0.14); margin-left: 2px; &:hover { background: rgba(37, 211, 102, 0.3); } }
    .ca-remitente { font-weight: 700; color: var(--text-muted); font-size: 12px; }
    .ca-sep { color: var(--text-muted); }
    /* Urgente: el texto brilla (resplandor rojo que late; fijo con "reducir movimiento") */
    .ca-item.urgente .ca-mensaje { color: #ef4444; font-weight: 700; animation: ca-brillo 1.6s ease-in-out infinite; }
    @keyframes ca-brillo { 0%, 100% { text-shadow: 0 0 0 rgba(255, 70, 70, 0); } 50% { text-shadow: 0 0 6px rgba(255, 70, 70, 0.95), 0 0 14px rgba(255, 70, 70, 0.7), 0 0 22px rgba(255, 120, 120, 0.45); } }
    .ca-item.aviso .ca-mensaje { font-weight: 600; }
    .ca-punto { color: var(--text-muted); padding: 0 10px; }
    .ca-cuenta {
      flex: none; min-width: 26px; height: 26px; padding: 0 6px; border-radius: 11px; display: grid; place-items: center;
      font-size: 11px; font-weight: 800; color: var(--brand-600); background: rgba(13, 148, 136, 0.14);
    }
    /* Reducir movimiento: sin desplazamiento automático; se recorre deslizando */
    @media (prefers-reduced-motion: reduce) { .ca-pista, .ca-item.urgente .ca-mensaje { animation: none; } .ca-ventana { overflow-x: auto; mask-image: none; } .ca-grupo[aria-hidden="true"] { display: none; } }

    .ca-fondo { position: fixed; inset: 0; z-index: 3000; display: grid; place-items: center; padding: 16px; background: rgba(0, 0, 0, 0.55); backdrop-filter: blur(3px); }
    .ca-modal {
      width: min(460px, 100%); padding: 20px; border-radius: 18px; background: var(--surface-color); color: var(--text-main);
      border: 1px solid var(--border-color); border-top: 4px solid var(--brand-600); box-shadow: 0 20px 50px rgba(0, 0, 0, 0.4);
      &.aviso { border-top-color: #fbb315; } &.urgente { border-top-color: #dc3c3d; } &.celebracion { border-top-color: #ee7fac; } &.votacion { border-top-color: #7c3aed; }
    }
    .ca-modal-cab { display: flex; gap: 10px; align-items: center; strong { display: block; } small { color: var(--text-muted); font-size: 12px; } }
    .ca-modal-icono { font-size: 26px; }
    .ca-modal-texto { font-size: 15px; line-height: 1.5; margin: 14px 0; white-space: pre-wrap; word-break: break-word; }
    .ca-enlace { display: inline-block; margin-bottom: 12px; color: var(--brand-600); font-weight: 700; }
    .ca-contacto { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 12px; margin-bottom: 12px; border-radius: 10px; background: rgba(148, 163, 184, 0.1); }
    .ca-tel { font-weight: 700; font-size: 15px; }
    .ca-contacto-btns { display: flex; gap: 8px; }
    .ca-sin-tel { color: var(--text-muted); font-size: 13px; margin: 0 0 12px; }
    .ca-btn.ca-llamar { background: var(--brand-600); border-color: var(--brand-600); color: #fff; text-decoration: none; }
    .ca-btn.ca-whatsapp { background: #25d366; border-color: #25d366; color: #fff; text-decoration: none; }
    .ca-votar { margin-left: 6px; padding: 1px 8px; border-radius: 999px; font-size: 11px; font-weight: 800; color: #fff; background: #7c3aed; }
    .ca-votacion { display: flex; flex-direction: column; gap: 6px; margin-bottom: 12px; }
    .ca-vot-ayuda { margin: 0 0 2px; font-size: 13px; color: var(--text-muted); }
    .ca-opcion { position: relative; overflow: hidden; display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 10px 12px;
      border-radius: 10px; border: 1px solid var(--border-color); background: var(--surface-raised, var(--surface-color)); color: var(--text-main);
      font: inherit; font-size: 14px; font-weight: 600; text-align: left; cursor: pointer;
      &:hover:not(:disabled) { border-color: #7c3aed; } &:disabled { cursor: default; }
      /* Su respuesta: fondo verde */
      &.elegida { border-color: #16a34a; box-shadow: 0 0 0 1px #16a34a inset; background: rgba(22, 163, 74, 0.22);
        .ca-barra { background: rgba(22, 163, 74, 0.28); } .ca-op-pct { color: var(--text-main); } } }
    .ca-barra { position: absolute; inset: 0 auto 0 0; background: rgba(124, 58, 237, 0.16); transition: width .3s; }
    .ca-op-texto, .ca-op-pct { position: relative; }
    .ca-op-pct { font-size: 12px; color: var(--text-muted); white-space: nowrap; }
    .ca-vot-quorum { font-size: 12px; font-weight: 700; padding: 4px 8px; border-radius: 6px; background: rgba(251, 179, 21, 0.12); &.ok { background: rgba(10, 172, 35, 0.14); } }
    .ca-vot-nota { color: var(--text-muted); font-size: 11.5px; }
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
  votando = signal(false);
  /** Conteo visible: después de votar, o para quien no vota (administración, etc.). */
  verConteo(a: Anuncio): boolean { return !a.puede_votar || a.mi_voto != null; }
  pct(a: Anuncio, i: number): number { const t = a.total_votos || 0; return t ? Math.round(((a.conteo || [])[i] || 0) * 100 / t) : 0; }
  async votar(a: Anuncio, i: number): Promise<void> {
    if (this.votando() || a.mi_voto === i) return;
    this.votando.set(true);
    try {
      const r = await this.svc.votar(a.id, i);
      const { message, ...datos } = r;
      this.abierto.set({ ...a, ...datos });
      avisar(r.message, 'exito');
    } catch (e: any) {
      avisar(e.message || 'No se pudo registrar su voto.', 'error');
    } finally {
      this.votando.set(false);
    }
  }
  /** Número para marcar: los locales de Panamá (8 dígitos o menos) con +507. */
  tel(t: string): string { const d = t.replace(/\D/g, ''); return d.length <= 8 ? '+507' + d : '+' + d; }
  private textoWa(a: Anuncio): string {
    return `Hola ${a.remitente || ''}, te escribo por tu anuncio en AgroAzuero: "${a.mensaje.slice(0, 80)}${a.mensaje.length > 80 ? '…' : ''}"`;
  }
  /** WhatsApp del remitente; si no marcó WhatsApp en su perfil se intenta con su teléfono. */
  waDetalle(a: Anuncio): string { return enlaceWhatsapp(a.whatsapp_remitente || a.telefono_remitente, this.textoWa(a)) || '#'; }
  wa(a: Anuncio): string | null { return enlaceWhatsapp(a.whatsapp_remitente, this.textoWa(a)); }
  async desactivar(a: Anuncio): Promise<void> {
    const clave = await pedirIdentidad('Dejará de verse en la cinta de todos los usuarios del capítulo. Para confirmar que es usted, use su contraseña' + (this.svc.con2FA() ? ' o el código de su autenticador.' : '.'), { titulo: 'Desactivar anuncio', aceptar: 'Desactivar', con2FA: this.svc.con2FA() });
    if (clave == null) return;
    try { avisar(await this.svc.desactivar(a.id, clave), 'exito'); this.abierto.set(null); } catch (e: any) { avisar(e.message, 'error'); }
  }
}
