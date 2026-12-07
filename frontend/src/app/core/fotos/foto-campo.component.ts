import { Component, ElementRef, EventEmitter, HostListener, Input, Output, ViewChild, signal } from '@angular/core';
import { environment } from '../../../environments/environment';
import { avisar, confirmar } from '../avisos/avisos';
import { reducirFoto } from './reducir-foto';
import { ZoomImagenComponent } from './zoom-imagen.component';

/**
 * Foto de una res, finca o potrero: miniatura (toque = ampliar) y, si se
 * puede editar, botón para tomar/elegir la foto y quitarla. La foto se reduce
 * en el navegador y se envía en base64 a `ruta` (PUT / GET / DELETE).
 */
@Component({
  selector: 'app-foto-campo',
  standalone: true,
  imports: [ZoomImagenComponent],
  template: `
    <div class="fc" [class.fc-chico]="tamano === 'chico'">
      <button type="button" class="fc-mini" (click)="ampliar()" [disabled]="!mini && !puedeEditar"
              [title]="mini ? 'Ver foto' : (puedeEditar ? 'Agregar foto' : 'Sin foto')">
        @if (mini) { <img [src]="mini" alt="Foto" /> } @else { <span>📷</span> }
      </button>
      @if (puedeEditar && tamano !== 'chico') {
        <div class="fc-acciones">
          <button type="button" class="fc-btn" (click)="archivo.click()" [disabled]="ocupado()">
            {{ ocupado() ? 'Guardando…' : (mini ? 'Cambiar foto' : 'Agregar foto') }}</button>
          @if (mini) { <button type="button" class="fc-btn fc-quitar" (click)="quitar()" [disabled]="ocupado()">Quitar</button> }
        </div>
      }
      <input #archivo type="file" accept="image/*" capture="environment" hidden (change)="elegido($event)" />
    </div>
    @if (grande()) {
      <div class="fc-velo" (click)="grande.set(null)">
        <div class="fc-marco" (click)="$event.stopPropagation()">
          <app-zoom-imagen [src]="grande()!" [alt]="titulo || 'Foto'"></app-zoom-imagen>
          <button type="button" class="fc-cerrar" (click)="grande.set(null)">✕ Cerrar</button>
          @if (puedeEditar) {
            <div class="fc-pie">
              <button type="button" class="fc-btn" (click)="archivo.click()" [disabled]="ocupado()">Cambiar foto</button>
              <button type="button" class="fc-btn fc-quitar" (click)="quitar()" [disabled]="ocupado()">Quitar</button>
            </div>
          }
        </div>
      </div>
    }
  `,
  styles: [`
    .fc { display: flex; align-items: center; gap: 0.6rem; }
    .fc-mini {
      width: 64px; height: 64px; border-radius: 0.6rem; border: 1px dashed var(--border-color); background: var(--surface-raised);
      padding: 0; overflow: hidden; cursor: pointer; display: grid; place-items: center; font-size: 1.4rem; flex: 0 0 auto;
      img { width: 100%; height: 100%; object-fit: cover; display: block; }
      &:disabled { cursor: default; opacity: 0.6; }
    }
    .fc-chico .fc-mini { width: 40px; height: 40px; font-size: 1rem; border-radius: 0.5rem; }
    .fc-acciones { display: flex; flex-direction: column; gap: 0.25rem; }
    .fc-btn {
      border: 1px solid var(--border-color); background: transparent; color: var(--text-main); border-radius: 0.5rem;
      padding: 0.3rem 0.6rem; font: inherit; font-size: 0.8rem; cursor: pointer;
      &:disabled { opacity: 0.5; cursor: not-allowed; }
    }
    .fc-quitar { color: var(--danger-color); }
    .fc-velo { position: fixed; inset: 0; z-index: 3000; background: rgba(0, 0, 0, 0.75); display: grid; place-items: center; padding: 1rem; }
    .fc-marco { position: relative; max-width: 95vw; }
    .fc-marco img { display: block; max-width: 95vw; max-height: calc(100vh - 90px); border-radius: 0.6rem; }
    .fc-cerrar {
      position: absolute; top: 0.5rem; right: 0.5rem; border: none; border-radius: 999px; padding: 0.4rem 0.8rem;
      background: rgba(0, 0, 0, 0.6); color: #fff; font: inherit; font-weight: 600; cursor: pointer;
    }
    .fc-pie { display: flex; gap: 0.5rem; justify-content: center; margin-top: 0.6rem; }
    .fc-pie .fc-btn { background: #fff; color: #111; }
  `]
})
export class FotoCampoComponent {
  /** Ruta de la API sin /api, p. ej. `/reses/12/foto`. */
  @Input({ required: true }) ruta!: string;
  @Input() mini: string | null = null;
  @Input() puedeEditar = false;
  @Input() titulo = '';
  @Input() tamano: 'normal' | 'chico' = 'normal';
  /** La foto cambió: entrega la miniatura nueva (o null si se quitó). */
  @Output() cambio = new EventEmitter<string | null>();

  @ViewChild('archivo') inputArchivo?: ElementRef<HTMLInputElement>;
  ocupado = signal(false);
  grande = signal<string | null>(null);

  @HostListener('document:keydown.escape') cerrarConEsc(): void { this.grande.set(null); }

  private headers(): Record<string, string> {
    const token = localStorage.getItem('agro_session_token');
    return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  }

  async ampliar(): Promise<void> {
    if (!this.mini) {
      if (this.puedeEditar) this.inputArchivo?.nativeElement.click();
      return;
    }
    this.grande.set(this.mini);
    try {
      const res = await fetch(`${environment.apiUrl}${this.ruta}`, { headers: this.headers(), cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.foto) this.grande.set(data.foto);
    } catch { /* se queda la miniatura */ }
  }

  async elegido(ev: Event): Promise<void> {
    const input = ev.target as HTMLInputElement;
    const archivo = input.files?.[0];
    input.value = '';
    if (!archivo) return;
    this.ocupado.set(true);
    try {
      const f = await reducirFoto(archivo);
      const res = await fetch(`${environment.apiUrl}${this.ruta}`, { method: 'PUT', headers: this.headers(), body: JSON.stringify(f) });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo guardar la foto.');
      this.mini = f.foto_mini;
      if (this.grande()) this.grande.set(f.foto);
      this.cambio.emit(f.foto_mini);
      avisar('Foto guardada.', 'exito');
    } catch (e: any) {
      avisar(e.message || 'No se pudo guardar la foto.', 'error');
    } finally {
      this.ocupado.set(false);
    }
  }

  async quitar(): Promise<void> {
    if (!(await confirmar('¿Quitar la foto?', { aceptar: 'Quitar', peligro: true }))) return;
    this.ocupado.set(true);
    try {
      const res = await fetch(`${environment.apiUrl}${this.ruta}`, { method: 'DELETE', headers: this.headers() });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo quitar la foto.');
      this.mini = null;
      this.grande.set(null);
      this.cambio.emit(null);
    } catch (e: any) {
      avisar(e.message, 'error');
    } finally {
      this.ocupado.set(false);
    }
  }
}
