import { Component, EventEmitter, Input, OnInit, Output, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { avisar } from '../avisos/avisos';
import { AnunciosService, OPCIONES_VOTACION, TIPOS_ANUNCIO, TipoAnuncio, UnidadDuracion, iconoAnuncio } from './anuncios.service';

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
        @for (t of tiposVisibles(); track t.v) {
          <button type="button" role="radio" [attr.aria-checked]="tipo() === t.v" [class]="'fa-tipo ' + t.v" [class.activo]="tipo() === t.v" (click)="tipo.set(t.v)">{{ t.icono }} {{ t.t }}</button>
        }
      </div>
      @if (tipo() === 'votacion') {
        <div class="fa-votacion">
          <span class="fa-etq">Opciones de la votación</span>
          <div class="fa-modo" role="radiogroup" aria-label="Opciones de la votación">
            <label><input type="radio" name="modoVot" [checked]="!opcionesPropias()" (change)="opcionesPropias.set(false)" /> Sí / No / Me abstengo</label>
            <label><input type="radio" name="modoVot" [checked]="opcionesPropias()" (change)="opcionesPropias.set(true)" /> Escribir mis opciones (2 a 5)</label>
          </div>
          @if (opcionesPropias()) {
            @for (o of opciones(); track $index; let i = $index) {
              <div class="fa-opcion">
                <input type="text" maxlength="60" [placeholder]="'Opción ' + (i + 1)" [ngModel]="o" (ngModelChange)="cambiarOpcion(i, $event)" [name]="'op' + i" />
                @if (opciones().length > 2) { <button type="button" class="fa-btn" (click)="quitarOpcion(i)" aria-label="Quitar opción">✕</button> }
              </div>
            }
            @if (opciones().length < 5) { <button type="button" class="fa-btn fa-mas" (click)="agregarOpcion()">＋ Agregar opción</button> }
          }
          <label class="fa-quorum"><span>Quórum mínimo</span>
            <input type="number" min="1" max="100" step="1" [ngModel]="quorum()" (ngModelChange)="quorum.set(+$event || 0)" name="quorum" aria-label="Quórum mínimo en porcentaje" /> %
            <small>de los usuarios del capítulo deben votar para que sea válida</small></label>
          <small class="fa-ayuda">Votan todos los usuarios del capítulo (asociados, tesorería y administración) tocando el anuncio en la cinta. El voto es secreto: solo se ve el conteo. Cada uno puede cambiar su voto mientras la votación esté abierta; cierra cuando vence el anuncio.</small>
        </div>
      }
      <div class="fa-fila">
        <div class="fa-campo"><span>Duración</span>
          <div class="fa-duracion">
            <input type="number" min="1" [max]="maximo()" step="1" inputmode="numeric" aria-label="Cantidad"
                   [ngModel]="cantidad()" (ngModelChange)="cantidad.set(+$event || 0)" name="cantidad" />
            <select [ngModel]="unidad()" (ngModelChange)="cambiarUnidad($event)" name="unidad" aria-label="Unidad">
              <option value="minutos">minutos</option>
              <option value="horas">horas</option>
              <option value="dias">días</option>
            </select>
          </div></div>
        <label class="fa-campo"><span>Desde <small>(cámbielo para programarlo)</small></span>
          <input type="datetime-local" [min]="minInicio()" [max]="maxInicio" [ngModel]="inicio()" (ngModelChange)="inicio.set($event || '')" name="inicio" /></label>
        <label class="fa-campo fa-ancho"><span>Enlace (opcional)</span>
          <input type="url" maxlength="300" placeholder="https://… (ubicación, foto, formulario, página)" [ngModel]="enlace()" (ngModelChange)="enlace.set($event)" name="enlace" />
          <small class="fa-ayuda">Para dar más información: la ubicación en Google Maps, un álbum de fotos, un formulario de inscripción o una página. En la cinta sale un «↗» para abrirlo.</small></label>
      </div>

      <div class="fa-previa" aria-label="Vista previa">
        <small>Vista previa en la cinta</small>
        <div class="fa-cinta">
          <span class="fa-cinta-etq">📢 Anuncios</span>
          <span class="fa-item" [class.urgente]="tipo() === 'urgente'">
            {{ icono(tipo()) }} <b>{{ remitente || 'Usted' }}</b> · ahora — {{ mensaje() || 'Su mensaje aquí' }}
          </span>
        </div>
        @if (errorDuracion() || errorOpciones()) {
          <small class="fa-error">{{ errorDuracion() || errorOpciones() }}</small>
        } @else {
          <small>Lo verán los usuarios de su capítulo {{ esAhora() ? 'desde ahora' : 'desde el ' + fechaHoraTxt(inicio()) }} durante {{ duracionTxt() }}, hasta el {{ fechaHoraTxt(vence()) }} (puede desactivarlo antes).</small>
        }
      </div>

      <div class="fa-acciones">
        @if (cancelable) { <button type="button" class="fa-btn" (click)="cerrar.emit(false)">Cancelar</button> }
        <button type="submit" class="fa-btn fa-primario" [disabled]="guardando() || mensaje().trim().length < 5 || !!errorDuracion() || !!errorOpciones()">
          {{ guardando() ? 'Publicando…' : esAhora() ? '📢 Publicar' : '🗓 Programar' }}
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
      .fa-ayuda { font-size: 11px; line-height: 1.35; color: var(--text-muted); }
      textarea, input, select {
        padding: 0.55rem 0.7rem; border-radius: 8px; border: 1px solid var(--border-color); background: var(--surface-raised, var(--surface-color));
        color: var(--text-main); font: inherit; font-size: 0.9rem;
      }
      textarea { resize: vertical; min-height: 70px; }
    }
    .fa-fila { display: grid; grid-template-columns: 190px 200px 1fr; gap: 10px; }
    .fa-duracion { display: grid; grid-template-columns: 70px 1fr; gap: 6px; }
    .fa-error { color: #dc3c3d !important; font-weight: 600; }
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
    .fa-votacion { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border-radius: 10px; border: 1px dashed var(--brand-600); background: rgba(13, 148, 136, 0.06);
      .fa-etq { font-size: 11px; font-weight: 700; text-transform: uppercase; color: var(--text-muted); }
      .fa-ayuda { font-size: 11px; color: var(--text-muted); line-height: 1.35; } }
    .fa-modo { display: flex; flex-wrap: wrap; gap: 14px; font-size: 13px; label { display: inline-flex; gap: 6px; align-items: center; cursor: pointer; } }
    .fa-opcion { display: flex; gap: 6px; input { flex: 1; padding: 0.45rem 0.6rem; border-radius: 8px; border: 1px solid var(--border-color); background: var(--surface-raised, var(--surface-color)); color: var(--text-main); font: inherit; font-size: 0.9rem; } }
    .fa-quorum { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 13px; span { font-weight: 700; } small { color: var(--text-muted); font-size: 11.5px; }
      input { width: 70px; padding: 0.4rem 0.5rem; border-radius: 8px; border: 1px solid var(--border-color); background: var(--surface-raised, var(--surface-color)); color: var(--text-main); font: inherit; } }
    .fa-mas { align-self: flex-start; padding: 0.35rem 0.8rem; font-size: 0.8rem; }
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

  /** «Votación» solo para administración, tesorería y superadmin. */
  readonly tiposVisibles = computed(() => TIPOS_ANUNCIO.filter(t => t.v !== 'votacion' || this.svc.puedeVotacion()));
  opcionesPropias = signal(false);
  /** % mínimo de usuarios del capítulo que deben votar (por defecto 51). */
  quorum = signal(51);
  opciones = signal<string[]>(['', '']);
  cambiarOpcion(i: number, v: string): void { this.opciones.set(this.opciones().map((o, j) => (j === i ? v : o))); }
  agregarOpcion(): void { this.opciones.set([...this.opciones(), '']); }
  quitarOpcion(i: number): void { this.opciones.set(this.opciones().filter((_, j) => j !== i)); }
  readonly errorOpciones = computed(() => {
    if (this.tipo() !== 'votacion') return '';
    const q = this.quorum();
    if (!Number.isInteger(q) || q < 1 || q > 100) return 'El quórum debe ser un porcentaje de 1 a 100.';
    if (!this.opcionesPropias()) return '';
    const l = this.opciones().map(o => o.trim()).filter(Boolean);
    if (l.length < 2) return 'Escriba al menos 2 opciones.';
    if (new Set(l.map(o => o.toLowerCase())).size !== l.length) return 'Hay opciones repetidas.';
    return '';
  });
  /** Máximo por unidad (en total, hasta 30 días); mínimo 5 minutos. */
  private static readonly MAX: Record<UnidadDuracion, number> = { minutos: 43200, horas: 720, dias: 30 };
  private static readonly MIN_POR_UNIDAD: Record<UnidadDuracion, number> = { minutos: 1, horas: 60, dias: 1440 };
  readonly maxInicio = this.fechaHoraLocal(60 * 1440);
  mensaje = signal('');
  tipo = signal<TipoAnuncio>('info');
  cantidad = signal(7);
  unidad = signal<UnidadDuracion>('dias');
  /** Vacío = ahora. Formato del input datetime-local (hora del equipo). */
  inicio = signal('');
  enlace = signal('');
  guardando = signal(false);
  private readonly reloj = signal(Date.now());
  readonly minInicio = computed(() => { this.reloj(); return this.fechaHoraLocal(0); });
  readonly maximo = computed(() => FormAnuncioComponent.MAX[this.unidad()]);
  readonly minutos = computed(() => this.cantidad() * FormAnuncioComponent.MIN_POR_UNIDAD[this.unidad()]);
  readonly esAhora = computed(() => { this.reloj(); return !this.inicio() || this.inicio() <= this.fechaHoraLocal(0); });
  readonly errorDuracion = computed(() => {
    const c = this.cantidad();
    if (!Number.isInteger(c) || c < 1) return 'Indique la duración: un número entero.';
    if (this.minutos() < 5) return 'La duración mínima es de 5 minutos.';
    if (this.minutos() > 43200) return 'La duración máxima es de 30 días.';
    return '';
  });
  readonly vence = computed(() => {
    this.reloj();
    const base = this.esAhora() ? new Date() : new Date(this.inicio());
    return this.fechaHoraLocal(0, new Date(base.getTime() + this.minutos() * 60000));
  });
  readonly duracionTxt = computed(() => {
    const c = this.cantidad(), u = this.unidad();
    return `${c} ${u === 'dias' ? (c === 1 ? 'día' : 'días') : u === 'horas' ? (c === 1 ? 'hora' : 'horas') : (c === 1 ? 'minuto' : 'minutos')}`;
  });

  /** Al cambiar la unidad se propone un valor típico (30 min, 2 h, 7 días) si el actual queda fuera de rango. */
  cambiarUnidad(u: UnidadDuracion): void {
    this.unidad.set(u);
    const tipico: Record<UnidadDuracion, number> = { minutos: 30, horas: 2, dias: 7 };
    if (this.cantidad() > FormAnuncioComponent.MAX[u] || this.minutos() < 5) this.cantidad.set(tipico[u]);
  }
  icono = iconoAnuncio;

  ngOnInit(): void {
    this.inicio.set(this.fechaHoraLocal(0)); // por defecto, el momento actual
    // Siempre se consulta: el permiso cambia si se entra con otro rol sin recargar la página
    this.svc.lista().catch(() => this.svc.puedeVotacion.set(false));
    const b = this.usarBorrador ? this.svc.borrador() : null;
    if (b) { this.mensaje.set(b.mensaje); this.tipo.set(b.tipo); this.enlace.set(b.enlace); this.svc.borrador.set(null); }
  }

  async publicar(): Promise<void> {
    if (this.guardando() || this.mensaje().trim().length < 5) return;
    this.guardando.set(true);
    try {
      this.reloj.set(Date.now());
      const msg = await this.svc.crear({
        mensaje: this.mensaje().trim(), tipo: this.tipo(), enlace: this.enlace().trim(),
        duracion: { cantidad: this.cantidad(), unidad: this.unidad() },
        inicio: this.esAhora() ? '' : this.inicio(),
        ...(this.tipo() === 'votacion' ? { opciones: this.opcionesPropias() ? this.opciones().map(o => o.trim()).filter(Boolean) : OPCIONES_VOTACION, quorum: this.quorum() } : {})
      });
      avisar(msg, 'exito');
      this.mensaje.set(''); this.enlace.set(''); this.tipo.set('info'); this.opcionesPropias.set(false); this.opciones.set(['', '']); this.quorum.set(51); this.inicio.set(this.fechaHoraLocal(0));
      this.cerrar.emit(true);
    } catch (e: any) {
      avisar(e.message || 'No se pudo publicar.', 'error');
    } finally {
      this.guardando.set(false);
    }
  }
  /** "2026-12-06T21:30" → "06/12/2026 9:30 p. m." */
  fechaHoraTxt(v: string): string {
    if (!v) return '';
    const d = new Date(v);
    return d.toLocaleDateString('es-PA', { day: '2-digit', month: '2-digit', year: 'numeric' }) + ' ' + d.toLocaleTimeString('es-PA', { hour: 'numeric', minute: '2-digit' });
  }
  /** Fecha y hora local en formato datetime-local, desplazada en minutos. */
  private fechaHoraLocal(masMinutos: number, desde = new Date()): string {
    const d = new Date(desde.getTime() + masMinutos * 60000);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  }
}
