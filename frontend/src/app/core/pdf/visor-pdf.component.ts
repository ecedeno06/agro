import { Component, ElementRef, HostListener, ViewChild, computed, inject } from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { cerrarVisorPdf, pdfAbierto } from './visor-pdf';
import { avisar } from '../avisos/avisos';
import { environment } from '../../../environments/environment';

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
              <button type="button" (click)="compartir()" title="Enviar por WhatsApp un enlace al PDF (válido 7 días), sin descargarlo">📤 Compartir</button>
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

  compartiendo = false;

  /**
   * Comparte el PDF SIN descargarlo:
   *  - Celular: menú de compartir del teléfono con el PDF adjunto.
   *  - Computadora: sube el PDF y abre WhatsApp Web con un enlace privado que
   *    vence a los 7 días. La ventana se abre en el mismo clic (si no, el
   *    navegador la bloquea) y se completa cuando el enlace está listo.
   */
  async compartir(): Promise<void> {
    const p = this.pdf();
    if (!p || this.compartiendo) return;
    const archivo = new File([p.blob], p.nombreArchivo, { type: 'application/pdf' });
    const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
    if (this.esMovil && nav.share && nav.canShare?.({ files: [archivo] })) {
      nav.share({ files: [archivo], title: p.titulo }).catch(() => {});
      return;
    }
    const ventana = window.open('', '_blank');
    if (ventana) {
      ventana.opener = null;
      ventana.document.title = 'Preparando enlace…';
      ventana.document.body.innerHTML = '<p style="font-family:system-ui;padding:2rem">Preparando el enlace para WhatsApp…</p>';
    }
    this.compartiendo = true;
    try {
      const url = await this.crearEnlace(p.blob, p.nombreArchivo);
      const texto = `${p.titulo}: ${url}\n(enlace válido por 7 días)`;
      navigator.clipboard?.writeText(url).catch(() => {});
      if (ventana) {
        ventana.location.href = `https://web.whatsapp.com/send?text=${encodeURIComponent(texto)}`;
        avisar('Se abrió WhatsApp con el enlace del PDF (válido 7 días). También quedó copiado.', 'exito', 6000);
      } else {
        avisar('El navegador bloqueó la ventana de WhatsApp. El enlace del PDF quedó copiado: péguelo en el chat.', 'info', 8000);
      }
    } catch (e: any) {
      ventana?.close();
      avisar(e?.message || 'No se pudo crear el enlace para compartir.', 'error');
    } finally {
      this.compartiendo = false;
    }
  }

  /** Sube el PDF al servidor y devuelve el enlace privado (vence en 7 días). */
  private async crearEnlace(blob: Blob, nombre: string): Promise<string> {
    const dataUrl: string = await new Promise((ok, mal) => {
      const r = new FileReader();
      r.onload = () => ok(String(r.result).replace(/^data:[^;]*;/, 'data:application/pdf;'));
      r.onerror = () => mal(r.error);
      r.readAsDataURL(blob);
    });
    const token = localStorage.getItem('agro_session_token');
    const res = await fetch(`${environment.apiUrl}/compartir-pdf`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ nombre, pdf: dataUrl })
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.url) throw new Error(data?.message || 'No se pudo crear el enlace para compartir.');
    return data.url;
  }

  imprimir(): void {
    this.marco?.nativeElement.contentWindow?.print();
  }

  abrirPestana(): void {
    const p = this.pdf();
    if (p) window.open(p.url, '_blank');
  }
}
