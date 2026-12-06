import { Component, EventEmitter, Input, OnInit, Output, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { avisar } from '../avisos/avisos';
import { AnunciosService, TIPOS_ANUNCIO, TipoAnuncio, iconoAnuncio } from './anuncios.service';

/**
 * Formulario de anuncio con vista previa de la cinta. Se usa en la pantalla
 * Anuncios y en la ventana rápida "＋ Anunciar" de la barra superior.
 */
@Component({
  selector: 'app-form-anuncio',
  standalone: true,
  imports: [FormsModule],
  template: `
    <form class="fa" (ngSubmit)="publicar()">
      <label class="fa-campo">
        <span>Mensaje <small>{{ mensaje().length }}/200</small></span>
        <textarea rows="3" maxlength="200" required placeholder="Ej.: Venta de terneros el sábado 14 en la finca El Roble"
                  [ngModel]="mensaje()" (ngModelChange)="mensaje.set($event)" name="mensaje"></textarea>
      </label>
      <div class="fa-tipos" role="radiogroup" aria-label="Tipo de anuncio">
        @for (t of tipos; track t.v) {
          <button type="button" role="radio" [attr.aria-checked]="tipo() === t.v" [class]="'fa-tipo ' + t.v" [class.activo]="tipo() === t.v" (click)="tipo.set(t.v)">{{ t.icono }} {{ t.t }}</button>
        }
      </div>
      <div class="fa-fila">
        <label class="fa-campo"><span>Duración</span>
          <select [ngModel]="dias()" (ngModelChange)="dias.set(+$event)" name="dias">
            @for (d of opcionesDias; track d) { <option [value]="d">{{ d }} {{ d === 1 ? 'día' : 'días' }}</option> }
          </select></label>
        <label class="fa-campo"><span>Desde</span>
          <input type="date" [min]="hoy" [max]="maxInicio" [ngModel]="inicio()" (ngModelChange)="inicio.set($event || hoy)" name="inicio" /></label>
        <label class="fa-campo fa-ancho"><span>Enlace (opcional)</span>
          <input type="url" maxlength="300" placeholder="https://…" [ngModel]="enlace()" (ngModelChange)="enlace.set($event)" name="enlace" /></label>
      </div>

      <div class="fa-previa" aria-label="Vista previa">
        <small>Vista previa en la cinta</small>
        <div class="fa-cinta">
          <span class="fa-cinta-etq">📢 Anuncios</span>
          <span class="fa-item" [class.urgente]="tipo() === 'urgente'">
            {{ icono(tipo()) }} <b>{{ remitente || 'Usted' }}</b> · ahora — {{ mensaje() || 'Su mensaje aquí' }}
          </span>
        </div>
        <small>Lo verán los usuarios de su capítulo {{ inicio() === hoy ? 'desde ahora' : 'desde el ' + fechaTxt(inicio()) }} hasta el {{ fechaTxt(vence()) }}. Puede desactivarlo antes.</small>
      </div>

      <div class="fa-acciones">
        @if (cancelable) { <button type="button" class="fa-btn" (click)="cerrar.emit(false)">Cancelar</button> }
        <button type="submit" class="fa-btn fa-primario" [disabled]="guardando() || mensaje().trim().length < 5">
          {{ guardando() ? 'Publicando…' : inicio() === hoy ? '📢 Publicar' : '🗓 Programar' }}
        </button>
      </div>
    </form>
  `,
  styles: [`
    .fa { display: flex; flex-direction: column; gap: 12px; }
    .fa-campo {
      display: flex; flex-direction: column; gap: 4px; min-width: 0;
      > span { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.03em; color: var(--text-muted); display: flex; justify-content: space-between; }
      small { font-weight: 500; text-transform: none; }
      textarea, input, select {
        padding: 0.55rem 0.7rem; border-radius: 8px; border: 1px solid var(--border-color); background: var(--surface-raised, var(--surface-color));
        color: var(--text-main); font: inherit; font-size: 0.9rem;
      }
      textarea { resize: vertical; min-height: 70px; }
    }
    .fa-fila { display: grid; grid-template-columns: 140px 160px 1fr; gap: 10px; }
    @media (max-width: 640px) { .fa-fila { grid-template-columns: 1fr 1fr; } .fa-ancho { grid-column: 1 / -1; } }
    .fa-tipos { display: flex; flex-wrap: wrap; gap: 6px; }
    .fa-tipo {
      padding: 6px 12px; border-radius: 999px; border: 1px solid var(--border-color); background: none; color: var(--text-main);
      font: inherit; font-size: 13px; font-weight: 600; cursor: pointer;
      &.activo { border-color: var(--brand-600); background: rgba(13, 148, 136, 0.14); }
      &.urgente.activo { border-color: #dc3c3d; background: rgba(220, 60, 61, 0.12); }
      &.aviso.activo { border-color: #fbb315; background: rgba(251, 179, 21, 0.14); }
    }
    .fa-previa { display: flex; flex-direction: column; gap: 6px; small { color: var(--text-muted); font-size: 11.5px; } }
    .fa-cinta {
      display: flex; align-items: center; gap: 10px; height: 36px; overflow: hidden; border-radius: 8px; border: 1px solid var(--border-color);
      background: var(--surface-color);
    }
    .fa-cinta-etq { height: 100%; display: flex; align-items: center; padding: 0 10px; background: var(--brand-600); color: #fff; font-size: 12px; font-weight: 800; white-space: nowrap; }
    .fa-item { font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--text-main); b { color: var(--text-muted); } &.urgente { color: #ef4444; font-weight: 700; animation: fa-brillo 1.6s ease-in-out infinite; } }
    @keyframes fa-brillo { 0%, 100% { text-shadow: 0 0 0 rgba(255, 70, 70, 0); } 50% { text-shadow: 0 0 6px rgba(255, 70, 70, 0.95), 0 0 14px rgba(255, 70, 70, 0.7), 0 0 22px rgba(255, 120, 120, 0.45); } }
    @media (prefers-reduced-motion: reduce) { .fa-item.urgente { animation: none; } }
    .fa-acciones { display: flex; justify-content: flex-end; gap: 8px; }
    .fa-btn {
      padding: 0.55rem 1rem; border-radius: 0.6rem; border: 1px solid var(--border-color); background: none; color: var(--text-main);
      font: inherit; font-weight: 700; font-size: 0.88rem; cursor: pointer;
      &.fa-primario { background: var(--brand-600); border-color: var(--brand-600); color: #fff; }
      &:disabled { opacity: 0.55; cursor: not-allowed; }
    }
  `]
})
export class FormAnuncioComponent implements OnInit {
  private readonly svc = inject(AnunciosService);
  @Input() remitente = '';
  @Input() cancelable = false;
  /** Precargar con el borrador del servicio (Duplicar). */
  @Input() usarBorrador = false;
  /** true = se publicó. */
  @Output() cerrar = new EventEmitter<boolean>();

  readonly tipos = TIPOS_ANUNCIO;
  readonly opcionesDias = [1, 2, 3, 5, 7, 10, 15, 20, 30];
  readonly hoy = this.fechaLocal(0);
  readonly maxInicio = this.fechaLocal(60);
  mensaje = signal('');
  tipo = signal<TipoAnuncio>('info');
  dias = signal(7);
  inicio = signal(this.hoy);
  enlace = signal('');
  guardando = signal(false);
  vence = computed(() => {
    const d = new Date(this.inicio() + 'T12:00:00');
    d.setDate(d.getDate() + this.dias());
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  icono = iconoAnuncio;

  ngOnInit(): void {
    const b = this.usarBorrador ? this.svc.borrador() : null;
    if (b) { this.mensaje.set(b.mensaje); this.tipo.set(b.tipo); this.enlace.set(b.enlace); this.svc.borrador.set(null); }
  }

  async publicar(): Promise<void> {
    if (this.guardando() || this.mensaje().trim().length < 5) return;
    this.guardando.set(true);
    try {
      const msg = await this.svc.crear({ mensaje: this.mensaje().trim(), tipo: this.tipo(), enlace: this.enlace().trim(), dias: this.dias(), inicio: this.inicio() });
      avisar(msg, 'exito');
      this.mensaje.set(''); this.enlace.set(''); this.tipo.set('info'); this.inicio.set(this.hoy);
      this.cerrar.emit(true);
    } catch (e: any) {
      avisar(e.message || 'No se pudo publicar.', 'error');
    } finally {
      this.guardando.set(false);
    }
  }
  fechaTxt(iso: string): string { return iso ? iso.split('-').reverse().join('/') : ''; }
  private fechaLocal(masDias: number): string {
    const d = new Date(); d.setDate(d.getDate() + masDias);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
}
