import { Component, ElementRef, HostListener, ViewChild, computed, inject } from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { cerrarVisorPdf, pdfAbierto } from './visor-pdf';
import { avisar } from '../avisos/avisos';

/**
 * Ventana para ver un PDF sin descargarlo. En celulares, donde el navegador no
 * muestra PDF dentro de la página, ofrece abrirlo en una pestaña nueva.
 */
@Component({
  selector: 'app-visor-pdf',
  standalone: true,
  template: `
    @if (pdf(); as p) {
      <div class="vp-fondo" (click)="cerrar()">
        <div class="vp-ventana" role="dialog" aria-modal="true" [attr.aria-label]="p.titulo" (click)="$event.stopPropagation()">
          <div class="vp-cabecera">
            <strong>📄 {{ p.titulo }}</strong>
            <div class="vp-botones">
              <button type="button" (click)="compartir()">📤 Compartir</button>
              <button type="button" (click)="descargar()">⬇ Descargar</button>
              @if (!esMovil) { <button type="button" (click)="imprimir()">🖨 Imprimir</button> }
              @if (esMovil) { <button type="button" (click)="abrirPestana()">↗ Abrir</button> }
              <button type="button" class="vp-cerrar" (click)="cerrar()" title="Cerrar (Esc)">✕</button>
            </div>
          </div>
          @if (!esMovil) {
            <iframe #marco class="vp-marco" [src]="urlSegura()" [title]="p.titulo"></iframe>
          } @else {
            <div class="vp-movil">
              <p>En el celular el PDF se abre en una pestaña nueva.</p>
              <button type="button" (click)="abrirPestana()">↗ Abrir comprobante</button>
            </div>
          }
        </div>
      </div>
    }
  `,
  styles: [`
    .vp-fondo { position: fixed; inset: 0; z-index: 10002; display: flex; align-items: center; justify-content: center; padding: 1rem;
      background: rgba(2, 6, 23, 0.6); backdrop-filter: blur(2px); }
    .vp-ventana { width: min(900px, 100%); height: min(92vh, 1100px); display: flex; flex-direction: column; border-radius: 14px; overflow: hidden;
      background: var(--surface-raised, #1e2636); border: 1px solid var(--border-color, #33405a); box-shadow: 0 20px 50px rgba(0, 0, 0, 0.6); }
    .vp-cabecera { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; flex-wrap: wrap; padding: 0.7rem 0.9rem;
      border-bottom: 1px solid var(--border-color, #33405a); color: var(--text-main, #f1f5f9); }
    .vp-botones { display: flex; gap: 0.4rem; }
    .vp-botones button, .vp-movil button { padding: 0.45rem 0.85rem; border-radius: 0.55rem; border: 1px solid var(--border-color, #33405a);
      background: var(--surface-color, #0f172a); color: var(--text-main, #f1f5f9); font-weight: 600; font-size: 0.82rem; cursor: pointer; }
    .vp-botones button:hover { border-color: var(--primary-color, #14b8a6); }
    .vp-cerrar { width: 2.2rem; padding: 0.45rem 0 !important; }
    .vp-marco { flex: 1; width: 100%; border: none; background: #525659; }
    .vp-movil { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 0.8rem; color: var(--text-muted, #94a3b8); }
  `]
})
export class VisorPdfComponent {
  private readonly sanitizer = inject(DomSanitizer);
  @ViewChild('marco') marco?: ElementRef<HTMLIFrameElement>;

  readonly pdf = pdfAbierto;
  readonly esMovil = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  /** URL del PDF en memoria (blob:), generada por la propia app. */
  readonly urlSegura = computed<SafeResourceUrl | null>(() => {
    const p = this.pdf();
    return p ? this.sanitizer.bypassSecurityTrustResourceUrl(p.url) : null;
  });

  @HostListener('document:keydown.escape')
  alEscape(): void {
    if (this.pdf()) this.cerrar();
  }

  cerrar(): void {
    cerrarVisorPdf();
  }

  descargar(): void {
    const p = this.pdf();
    if (!p) return;
    const a = document.createElement('a');
    a.href = p.url;
    a.download = p.nombreArchivo;
    a.click();
  }

  /**
   * Comparte el PDF: en celular (y navegadores que lo permiten) con el menú de
   * compartir del sistema, adjuntando el archivo; si no, descarga el PDF y abre
   * WhatsApp Web para enviarlo. Todo en el mismo clic (si no, se bloquea la ventana).
   */
  compartir(): void {
    const p = this.pdf();
    if (!p) return;
    const archivo = new File([p.blob], p.nombreArchivo, { type: 'application/pdf' });
    const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
    // Solo en el celular: en Windows el menú del sistema no lleva a WhatsApp
    if (this.esMovil && nav.share && nav.canShare?.({ files: [archivo] })) {
      nav.share({ files: [archivo], title: p.titulo }).catch(() => {});
      return;
    }
    const ventana = window.open(`https://web.whatsapp.com/send?text=${encodeURIComponent(p.titulo + ' (adjunto el PDF)')}`, '_blank');
    if (ventana) ventana.opener = null;
    this.descargar();
    avisar('Se descargó el PDF y se abrió WhatsApp: adjúntelo con el clip 📎 en el chat.', 'info', 7000);
  }

  imprimir(): void {
    this.marco?.nativeElement.contentWindow?.print();
  }

  abrirPestana(): void {
    const p = this.pdf();
    if (p) window.open(p.url, '_blank');
  }
}
