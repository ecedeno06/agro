import { Component, EventEmitter, Input, Output, signal } from '@angular/core';
import { abrirVisorPdf } from '../pdf/visor-pdf';

export interface Adjunto { dataUrl: string; nombre: string; }

const TIPOS = /^(image\/(png|jpe?g|webp|gif)|application\/pdf)$/i;
const MAX_BYTES = 3 * 1024 * 1024;
const MAX_LADO = 1800;

/**
 * Adjuntar un comprobante (imagen o PDF) para guardarlo en base64:
 *  - Pegar (Ctrl+V) una captura o imagen copiada, o con el botón "Pegar".
 *  - Subir desde el equipo (o tomar foto en el celular).
 *  - Arrastrar y soltar el archivo.
 * Las fotos grandes se reducen (máx. 1800 px, JPEG) para no pasar de 3 MB.
 */
@Component({
  selector: 'app-adjunto-comprobante',
  standalone: true,
  template: `
    @if (!valor) {
      <div class="ac-zona" tabindex="0" [class.arrastrando]="arrastrando()" [class.deshabilitada]="deshabilitado"
           (paste)="alPegar($event)" (dragover)="alArrastrar($event, true)" (dragleave)="alArrastrar($event, false)" (drop)="alSoltar($event)"
           title="Haga clic aquí y pegue con Ctrl+V, o arrastre el archivo">
        <span class="ac-texto">{{ procesando() ? 'Procesando…' : 'Pegue (Ctrl+V), arrastre o suba una imagen o PDF' }}</span>
        <div class="ac-botones">
          <button type="button" (click)="pegarDesdePortapapeles()" [disabled]="deshabilitado || procesando()">📋 Pegar</button>
          <label class="ac-btn" [class.deshabilitada]="deshabilitado || procesando()">📁 Subir archivo
            <input type="file" accept="image/png,image/jpeg,image/webp,application/pdf" (change)="alElegir($event)" [disabled]="deshabilitado || procesando()" />
          </label>
          @if (esMovil) {
            <label class="ac-btn" [class.deshabilitada]="deshabilitado || procesando()">📷 Foto
              <input type="file" accept="image/*" capture="environment" (change)="alElegir($event)" [disabled]="deshabilitado || procesando()" />
            </label>
          }
        </div>
      </div>
    } @else {
      <div class="ac-cargado">
        @if (esImagen()) { <img [src]="valor.dataUrl" alt="Comprobante" (click)="ver()" /> }
        @else { <span class="ac-pdf" (click)="ver()">📄</span> }
        <div class="ac-info">
          <strong>{{ valor.nombre }}</strong>
          <small>{{ tamano() }}</small>
        </div>
        <button type="button" (click)="ver()">Ver</button>
        <button type="button" class="ac-quitar" (click)="quitar()" [disabled]="deshabilitado">Quitar</button>
      </div>
    }
    @if (error()) { <small class="ac-error">{{ error() }}</small> }
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .ac-zona { display: flex; flex-direction: column; gap: 0.45rem; padding: 0.6rem 0.75rem; border-radius: 0.6rem; outline: none;
      border: 1px dashed var(--border-color); background: var(--surface-raised); color: var(--text-muted); font-size: 0.78rem; }
    .ac-zona:focus { border-color: var(--brand-600); box-shadow: 0 0 0 2px rgba(13, 148, 136, 0.25); }
    .ac-zona.arrastrando { border-color: var(--brand-600); background: rgba(13, 148, 136, 0.1); }
    .ac-zona.deshabilitada { opacity: 0.6; }
    .ac-botones { display: flex; flex-wrap: wrap; gap: 0.35rem; }
    .ac-botones button, .ac-btn { position: relative; padding: 0.3rem 0.6rem; border-radius: 0.45rem; border: 1px solid var(--border-color);
      background: var(--surface-color); color: var(--text-main); font-size: 0.74rem; font-weight: 600; cursor: pointer; overflow: hidden; }
    .ac-btn input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
    .ac-btn.deshabilitada { opacity: 0.5; pointer-events: none; }
    .ac-cargado { display: flex; align-items: center; gap: 0.6rem; padding: 0.45rem 0.6rem; border-radius: 0.6rem;
      border: 1px solid var(--brand-600); background: var(--surface-raised); min-width: 0; }
    .ac-cargado img { width: 44px; height: 44px; object-fit: cover; border-radius: 0.4rem; cursor: zoom-in; flex-shrink: 0; }
    .ac-pdf { font-size: 1.6rem; cursor: pointer; }
    .ac-info { flex: 1; min-width: 0; display: flex; flex-direction: column;
      strong { font-size: 0.78rem; color: var(--text-main); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      small { font-size: 0.7rem; color: var(--text-muted); } }
    .ac-cargado button { padding: 0.3rem 0.55rem; border-radius: 0.45rem; border: 1px solid var(--border-color); background: var(--surface-color);
      color: var(--text-main); font-size: 0.72rem; font-weight: 600; cursor: pointer; }
    .ac-quitar { color: #e11d48 !important; }
    .ac-error { display: block; margin-top: 0.3rem; color: #f43f5e; font-size: 0.74rem; }
  `]
})
export class AdjuntoComprobanteComponent {
  @Input() valor: Adjunto | null = null;
  @Input() deshabilitado = false;
  @Output() valorChange = new EventEmitter<Adjunto | null>();

  readonly esMovil = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  arrastrando = signal(false);
  procesando = signal(false);
  error = signal('');

  esImagen(): boolean { return !!this.valor && this.valor.dataUrl.startsWith('data:image/'); }

  tamano(): string {
    if (!this.valor) return '';
    const bytes = Math.round((this.valor.dataUrl.length - this.valor.dataUrl.indexOf(',') - 1) * 0.75);
    return bytes > 1024 * 1024 ? (bytes / 1024 / 1024).toFixed(1) + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' KB';
  }

  // --- Entradas ----------------------------------------------------------------
  alPegar(ev: ClipboardEvent): void {
    if (this.deshabilitado) return;
    const datos = ev.clipboardData;
    let archivo: File | null = datos?.files?.length ? datos.files[0] : null;
    if (!archivo && datos?.items) {
      for (let i = 0; i < datos.items.length && !archivo; i++) {
        if (datos.items[i].kind === 'file') archivo = datos.items[i].getAsFile();
      }
    }
    if (archivo) { ev.preventDefault(); this.procesar(archivo, 'pegado'); }
    else this.error.set('El portapapeles no tiene una imagen ni un PDF. Copie una captura o un archivo y vuelva a pegar.');
  }

  async pegarDesdePortapapeles(): Promise<void> {
    this.error.set('');
    const cb = navigator.clipboard as Clipboard & { read?: () => Promise<ClipboardItem[]> };
    if (!cb?.read) { this.error.set('Este navegador no permite leer el portapapeles con el botón: haga clic en el recuadro y pulse Ctrl+V.'); return; }
    try {
      for (const item of await cb.read()) {
        const tipo = item.types.find(t => TIPOS.test(t));
        if (tipo) {
          const blob = await item.getType(tipo);
          await this.procesar(new File([blob], `comprobante-pegado.${tipo.split('/')[1].replace('jpeg', 'jpg')}`, { type: tipo }), 'pegado');
          return;
        }
      }
      this.error.set('El portapapeles no tiene una imagen. Copie una captura (Impr Pant o Win+Shift+S) y vuelva a intentar.');
    } catch {
      this.error.set('No se pudo leer el portapapeles: haga clic en el recuadro y pulse Ctrl+V.');
    }
  }

  alElegir(ev: Event): void {
    const input = ev.target as HTMLInputElement;
    const archivo = input.files?.[0];
    if (archivo) this.procesar(archivo);
    input.value = '';
  }

  alArrastrar(ev: DragEvent, dentro: boolean): void {
    ev.preventDefault();
    if (!this.deshabilitado) this.arrastrando.set(dentro);
  }

  alSoltar(ev: DragEvent): void {
    ev.preventDefault();
    this.arrastrando.set(false);
    const archivo = ev.dataTransfer?.files?.[0];
    if (archivo && !this.deshabilitado) this.procesar(archivo);
  }

  // --- Procesamiento -------------------------------------------------------------
  private async procesar(archivo: File, origen: 'pegado' | 'archivo' = 'archivo'): Promise<void> {
    this.error.set('');
    if (!TIPOS.test(archivo.type)) { this.error.set('Solo imágenes (PNG, JPG, WEBP) o PDF.'); return; }
    this.procesando.set(true);
    try {
      let dataUrl = await this.leer(archivo);
      let nombre = origen === 'pegado' ? `Comprobante pegado ${new Date().toLocaleString('es-PA')}` : archivo.name;
      // Fotos grandes: se reducen para no pasar del límite
      if (archivo.type.startsWith('image/') && archivo.type !== 'image/gif' && (archivo.size > 900 * 1024 || origen === 'pegado')) {
        const reducida = await this.reducir(dataUrl);
        if (reducida.length < dataUrl.length) { dataUrl = reducida; nombre = nombre.replace(/\.(png|webp|jpe?g)$/i, '') + '.jpg'; }
      }
      const bytes = (dataUrl.length - dataUrl.indexOf(',') - 1) * 0.75;
      if (bytes > MAX_BYTES) { this.error.set('El archivo pesa más de 3 MB. Use una imagen más liviana o un PDF más pequeño.'); return; }
      this.valorChange.emit({ dataUrl, nombre });
    } catch {
      this.error.set('No se pudo leer el archivo.');
    } finally {
      this.procesando.set(false);
    }
  }

  private leer(f: Blob): Promise<string> {
    return new Promise((ok, mal) => {
      const r = new FileReader();
      r.onload = () => ok(String(r.result));
      r.onerror = () => mal(r.error);
      r.readAsDataURL(f);
    });
  }

  /** Redimensiona a máx. 1800 px por lado y la pasa a JPEG (calidad 0.85). */
  private reducir(dataUrl: string): Promise<string> {
    return new Promise(ok => {
      const img = new Image();
      img.onload = () => {
        const escala = Math.min(1, MAX_LADO / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * escala);
        c.height = Math.round(img.height * escala);
        const ctx = c.getContext('2d');
        if (!ctx) { ok(dataUrl); return; }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        ok(c.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = () => ok(dataUrl);
      img.src = dataUrl;
    });
  }

  // --- Acciones ------------------------------------------------------------------
  async ver(): Promise<void> {
    if (!this.valor) return;
    const blob = await (await fetch(this.valor.dataUrl)).blob();
    abrirVisorPdf({ titulo: this.valor.nombre, nombreArchivo: this.valor.nombre, blob });
  }

  quitar(): void {
    this.error.set('');
    this.valorChange.emit(null);
  }
}
