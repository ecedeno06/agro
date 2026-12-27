import { Component, EventEmitter, Input, OnChanges, Output, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { confirmar } from '../../core/avisos/avisos';
import {
  API_REPRO, CriaParto, LecheVaca, fechaLetras, ESTADOS_REPRO, EstadoReproRes, EventoRepro, ICONOS_TOCA, TIPOS_EVENTO, TipoEvento, TocaItem,
  detalleEvento, diasHasta, fechaCorta, headersRepro, hoyPanama, tipoEvento
} from './reproduccion.util';

interface Toro { id_res: number; arete?: string | null; nombre?: string | null; raza?: string | null; }

/**
 * Pestaña «🐄 Reproducción» de la ficha de una hembra: estado (vacía, servida, preñada, seca,
 * recién parida), fechas calculadas y la historia de celos, servicios, diagnósticos y partos.
 * Solo el dueño anota; al anotar un parto, las crías vivas quedan registradas en Mis Reses.
 */
@Component({
  selector: 'app-reproduccion-res',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="rp">
      <div *ngIf="error()" class="alert danger">{{ error() }}</div>
      <div *ngIf="ok()" class="alert success">{{ ok() }}</div>
      <p class="rp-sub" *ngIf="cargando() && !estado()">Cargando...</p>

      <div class="rp-estado" *ngIf="estado() as e">
        <div class="rp-estado-main" [style.borderColor]="estados[e.estado].c">
          <span class="rp-estado-icono">{{ estados[e.estado].i }}</span>
          <div>
            <div class="rp-estado-texto" [style.color]="estados[e.estado].c">{{ estados[e.estado].t }}</div>
            <div class="rp-sub" *ngIf="e.desde">desde el {{ fecha(e.desde) }}</div>
          </div>
        </div>
        <div class="rp-dato" *ngIf="e.parto_probable">
          <span>Parto probable</span><strong>{{ fecha(e.parto_probable) }}</strong>
          <small>{{ faltan(e.parto_probable) }}</small>
        </div>
        <div class="rp-dato" *ngIf="e.secar_el && e.estado !== 'seca'">
          <span>Secar el</span><strong>{{ fecha(e.secar_el) }}</strong>
          <small>{{ faltan(e.secar_el) }}</small>
        </div>
        <div class="rp-dato"><span>Partos</span><strong>{{ e.partos }}</strong>
          <small *ngIf="e.ultimo_parto">último {{ fecha(e.ultimo_parto) }}</small></div>
        <div class="rp-dato" *ngIf="e.dias_abiertos != null"><span>Días abiertos</span><strong>{{ e.dias_abiertos }}</strong>
          <small>meta: menos de 120</small></div>
        <div class="rp-dato" *ngIf="e.servicios_ciclo"><span>Servicios en este ciclo</span><strong>{{ e.servicios_ciclo }}</strong></div>
      </div>
      <p class="rp-sub" *ngIf="estado()?.parto_probable">
        El parto probable se cuenta {{ gestacion() }} días después del servicio que la preñó. Conviene secarla unos {{ secadoAntes() }} días antes.
      </p>

      <div class="rp-leche" *ngIf="leche() as lv">
        <p class="rp-titulo">🥛 Leche{{ lv.lactancia ? ' · lactancia ' + lv.lactancia : '' }}</p>
        <div class="rp-datos">
          <div class="rp-dato" *ngIf="lv.del != null"><span>Días en leche</span><strong>{{ lv.del }}</strong><small>desde el último parto</small></div>
          <div class="rp-dato" *ngIf="lv.seca"><span>Días en leche</span><strong>Seca</strong></div>
          <div class="rp-dato" *ngIf="lv.controles.length"><span>Último control</span><strong>{{ lv.controles[lv.controles.length - 1].total | number:'1.0-1' }} l</strong>
            <small>{{ fecha(lv.controles[lv.controles.length - 1].fecha) }}</small></div>
          <div class="rp-dato" *ngIf="lv.promedio != null"><span>Promedio de la lactancia</span><strong>{{ lv.promedio | number:'1.0-1' }} l</strong>
            <small>{{ lv.controles.length }} control(es)</small></div>
          <div class="rp-dato" *ngIf="lv.pico"><span>Pico</span><strong>{{ lv.pico.total | number:'1.0-1' }} l</strong><small>{{ fecha(lv.pico.fecha) }}</small></div>
        </div>
        <p class="rp-sub" *ngIf="!lv.controles.length">Sin controles de leche en esta lactancia. Anótelos en «🥛 Mi Lechería» › «🐄 Producción por vaca».</p>
      </div>

      <div class="rp-toca" *ngFor="let t of toca()" [class.rp-atrasado]="t.atrasado">
        <span class="rp-ev-icono">{{ iconoToca(t.tipo) }}</span>
        <div class="rp-ev-info"><strong>📌 {{ t.titulo }}</strong><div class="rp-sub">{{ t.detalle }}</div></div>
        <button type="button" class="rp-link" *ngIf="puedeEditar && t.accion" (click)="elegirTipo(t.accion!)">Anotar {{ tipoTexto(t.accion!).toLowerCase() }}</button>
      </div>

      <form class="rp-form" *ngIf="puedeEditar" (submit)="$event.preventDefault(); guardar()">
        <p class="rp-titulo">Anotar</p>
        <div class="rp-tipos">
          <button type="button" *ngFor="let t of tipos" [class.active]="tipo() === t.v" (click)="elegirTipo(t.v)" [disabled]="guardando()">
            {{ t.i }} {{ t.t }}
          </button>
        </div>

        <div class="rp-campos">
          <label class="rp-campo">
            <span>Fecha</span>
            <input type="date" name="rp_fecha" [max]="hoy" [(ngModel)]="fechaEv" [disabled]="guardando()" />
            <small class="rp-fecha-letras" *ngIf="fechaLetras(fechaEv) as fl">📅 {{ fl }}</small>
          </label>

          <ng-container *ngIf="tipo() === 'servicio'">
            <label class="rp-campo">
              <span>¿Cómo?</span>
              <select name="rp_metodo" [(ngModel)]="metodo" [disabled]="guardando()">
                <option value="monta">🐂 Monta (toro)</option>
                <option value="inseminacion">🧪 Inseminación</option>
              </select>
            </label>
            <label class="rp-campo" *ngIf="metodo === 'monta' && toros().length">
              <span>Toro de sus reses</span>
              <select name="rp_toro" [(ngModel)]="idToro" [disabled]="guardando()">
                <option [ngValue]="null">Otro (escribir el nombre)</option>
                <option *ngFor="let t of toros()" [ngValue]="t.id_res">{{ t.arete || t.nombre || ('Res ' + t.id_res) }}{{ t.raza ? ' · ' + t.raza : '' }}</option>
              </select>
            </label>
            <label class="rp-campo rp-full" *ngIf="metodo === 'inseminacion' || !idToro">
              <span>{{ metodo === 'inseminacion' ? 'Pajilla: raza y código del toro' : 'Nombre del toro' }}</span>
              <input type="text" name="rp_toro_txt" maxlength="120" [(ngModel)]="toroTexto" [disabled]="guardando()"
                     [placeholder]="metodo === 'inseminacion' ? 'Ej.: Gyr lechero, 7GY123' : 'Ej.: el toro del vecino'" />
            </label>
          </ng-container>

          <ng-container *ngIf="tipo() === 'diagnostico'">
            <label class="rp-campo">
              <span>Resultado</span>
              <select name="rp_res" [(ngModel)]="resultado" [disabled]="guardando()">
                <option value="prenada">🤰 Preñada</option>
                <option value="vacia">⚪ Vacía</option>
              </select>
            </label>
            <label class="rp-campo">
              <span>¿Cómo se revisó?</span>
              <select name="rp_met_d" [(ngModel)]="metodoDiag" [disabled]="guardando()">
                <option value="palpacion">Palpación</option>
                <option value="ecografia">Ecografía</option>
              </select>
            </label>
          </ng-container>

          <div class="rp-full" *ngIf="tipo() === 'parto'">
            <p class="rp-sub">Las crías vivas quedan registradas solas en Mis Reses, con esta vaca como madre.</p>
            <div class="rp-cria" *ngFor="let c of crias(); let i = index">
              <strong>Cría {{ i + 1 }}</strong>
              <select [name]="'rp_cs' + i" [(ngModel)]="c.sexo" [disabled]="guardando()">
                <option value="H">Hembra</option>
                <option value="M">Macho</option>
              </select>
              <select [name]="'rp_cv' + i" [(ngModel)]="c.viva" [disabled]="guardando()">
                <option [ngValue]="true">Nació viva</option>
                <option [ngValue]="false">Nació muerta</option>
              </select>
              <input type="number" [name]="'rp_cp' + i" min="1" max="100" step="0.5" placeholder="Peso al nacer (kg)" title="Peso al nacer en kg. Queda en la cría y en la historia del parto." [(ngModel)]="c.peso" [disabled]="guardando()" />
              <input type="text" [name]="'rp_ca' + i" maxlength="40" placeholder="Arete" *ngIf="c.viva" [(ngModel)]="c.arete" [disabled]="guardando()" />
              <button type="button" class="rp-quitar" *ngIf="crias().length > 1" (click)="quitarCria(i)" title="Quitar">✕</button>
            </div>
            <button type="button" class="rp-link" *ngIf="crias().length < 3" (click)="agregarCria()">+ Otra cría (mellizos)</button>
          </div>

          <label class="rp-campo rp-full">
            <span>Notas</span>
            <input type="text" name="rp_notas" maxlength="500" [(ngModel)]="notas" [disabled]="guardando()" />
          </label>
        </div>
        <p class="rp-sub" *ngIf="ayudaTipo()">{{ ayudaTipo() }}</p>
        <div class="rp-acciones">
          <button type="submit" class="ui-btn-brand" [disabled]="guardando() || !fechaEv">
            {{ guardando() ? 'Guardando...' : 'Anotar ' + tipoTexto(tipo()).toLowerCase() }}
          </button>
        </div>
      </form>
      <p class="rp-sub" *ngIf="!puedeEditar">Solo el dueño de la res anota su reproducción.</p>

      <p class="rp-titulo">Historia</p>
      <p class="rp-sub" *ngIf="!cargando() && eventos().length === 0">Todavía no hay nada anotado.</p>
      <div class="rp-ev" *ngFor="let e of eventosOrden()">
        <span class="rp-ev-icono">{{ icono(e.tipo) }}</span>
        <div class="rp-ev-info">
          <div><strong>{{ tipoTexto(e.tipo) }}</strong> · {{ fecha(e.fecha) }}</div>
          <div class="rp-sub" *ngIf="detalle(e)">{{ detalle(e) }}</div>
          <div class="rp-sub rp-notas" *ngIf="e.notas">{{ e.notas }}</div>
        </div>
        <button type="button" class="rp-quitar" *ngIf="puedeEditar" (click)="borrar(e)" [disabled]="guardando()" title="Borrar">🗑️</button>
      </div>
    </div>
  `,
  styles: [`
    .rp { display: flex; flex-direction: column; gap: 0.75rem; }
    .rp-sub { font-size: 0.75rem; color: var(--text-muted); margin: 0; }
    .rp-titulo { margin: 0.25rem 0 0; font-size: 0.7rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--text-muted); }
    .rp-estado { display: grid; grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr)); gap: 0.5rem; }
    .rp-estado-main { grid-column: 1 / -1; display: flex; align-items: center; gap: 0.75rem; padding: 0.75rem 1rem;
      border-radius: 0.85rem; border: 2px solid; background: var(--surface-color); }
    .rp-estado-icono { font-size: 1.75rem; }
    .rp-estado-texto { font-size: 1.15rem; font-weight: 800; }
    .rp-dato { display: flex; flex-direction: column; padding: 0.6rem 0.75rem; border-radius: 0.75rem;
      border: 1px solid var(--border-color); background: var(--surface-color);
      span { font-size: 0.68rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted); }
      strong { font-size: 1rem; }
      small { font-size: 0.72rem; color: var(--text-muted); } }
    .rp-form { display: flex; flex-direction: column; gap: 0.6rem; padding: 1rem; border-radius: 0.85rem;
      border: 1px solid var(--brand-600); background: var(--surface-color); }
    .rp-tipos { display: flex; flex-wrap: wrap; gap: 0.35rem;
      button { padding: 0.45rem 0.75rem; border-radius: 999px; border: 1px solid var(--border-color); background: var(--surface-raised);
        color: var(--text-main); font-size: 0.8rem; font-weight: 600; cursor: pointer;
        &.active { background: var(--brand-600); border-color: var(--brand-600); color: #fff; } } }
    .rp-campos { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.6rem; }
    .rp-full { grid-column: 1 / -1; }
    .rp-campo { display: flex; flex-direction: column; gap: 0.25rem;
      span { font-size: 0.75rem; font-weight: 600; color: var(--text-muted); } }
    .rp-campo input, .rp-campo select, .rp-cria input, .rp-cria select {
      padding: 0.5rem 0.65rem; border-radius: 0.6rem; border: 1px solid var(--border-color);
      background: var(--input-bg, var(--surface-color)); color: var(--text-main); font-size: 0.875rem; min-width: 0; }
    .rp-cria { display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem; margin-top: 0.4rem;
      strong { font-size: 0.8rem; min-width: 3.5rem; } input[type=number] { width: 7rem; } input[type=text] { flex: 1 1 7rem; } }
    .rp-link { border: none; background: none; color: var(--brand-700); font-weight: 600; cursor: pointer; padding: 0.4rem 0; font-size: 0.8rem; }
    .rp-quitar { border: none; background: none; cursor: pointer; font-size: 0.95rem; padding: 0.25rem; opacity: 0.75;
      &:hover { opacity: 1; } &:disabled { opacity: 0.3; cursor: not-allowed; } }
    .rp-fecha-letras { display: block; margin-top: 3px; font-size: .78rem; color: var(--primary-color); font-weight: 600; }
    .rp-leche { margin: 10px 0; padding: 8px 10px; border: 1px solid var(--border-color); border-radius: 10px; }
    .rp-toca { display: flex; align-items: center; gap: 0.75rem; padding: 0.6rem 0.8rem; border-radius: 0.75rem;
      border: 1px solid #f59e0b; background: rgba(245, 158, 11, .12); color: var(--text-main); .rp-sub { color: var(--text-muted); } }
    .rp-atrasado { border-color: #dc2626; background: var(--danger-bg); }
    .rp-acciones { display: flex; justify-content: flex-end; }
    .rp-ev { display: flex; align-items: flex-start; gap: 0.75rem; padding: 0.6rem 0.8rem; border-radius: 0.75rem;
      border: 1px solid var(--border-color); background: var(--surface-color); }
    .rp-ev-icono { font-size: 1.2rem; line-height: 1.5; }
    .rp-ev-info { flex: 1; min-width: 0; font-size: 0.875rem; }
    .rp-notas { white-space: pre-wrap; overflow-wrap: anywhere; }
    @media (max-width: 520px) { .rp-campos { grid-template-columns: minmax(0, 1fr); } }
  `]
})
export class ReproduccionResComponent implements OnChanges {
  @Input({ required: true }) idRes!: number;
  @Input() puedeEditar = false;
  /** Se emite tras un parto con crías vivas, para recargar la lista de reses. */
  @Output() criasCreadas = new EventEmitter<void>();
  /** Se emite tras cada cambio, para refrescar el estado en la lista. */
  @Output() cambio = new EventEmitter<void>();

  readonly tipos = TIPOS_EVENTO;
  readonly estados = ESTADOS_REPRO;
  readonly hoy = hoyPanama();

  cargando = signal(false);
  guardando = signal(false);
  error = signal('');
  ok = signal('');
  estado = signal<EstadoReproRes | null>(null);
  eventos = signal<EventoRepro[]>([]);
  /** «📌 Qué le toca» de esta vaca (L7). */
  toca = signal<TocaItem[]>([]);
  leche = signal<LecheVaca | null>(null);
  gestacion = signal(283);
  secadoAntes = signal(60);
  iconoToca = (t: string) => ICONOS_TOCA[t] || '•';
  readonly fechaLetras = fechaLetras;
  toros = signal<Toro[]>([]);
  eventosOrden = computed(() => [...this.eventos()].sort((a, b) => b.fecha.localeCompare(a.fecha) || b.id - a.id));

  tipo = signal<TipoEvento>('servicio');
  fechaEv = this.hoy;
  metodo: 'monta' | 'inseminacion' = 'monta';
  idToro: number | null = null;
  toroTexto = '';
  resultado: 'prenada' | 'vacia' = 'prenada';
  metodoDiag: 'palpacion' | 'ecografia' = 'palpacion';
  crias = signal<CriaParto[]>([this.criaVacia()]);
  notas = '';

  private torosCargados = false;

  ngOnChanges(): void {
    this.limpiar();
    this.error.set('');
    this.ok.set('');
    this.cargar();
    if (this.puedeEditar && !this.torosCargados) this.cargarToros();
  }

  fecha = fechaCorta;
  detalle = detalleEvento;
  icono = (t: string) => tipoEvento(t).i;
  tipoTexto = (t: string) => tipoEvento(t).t;

  faltan(iso: string): string {
    const d = diasHasta(iso);
    if (d === null) return '';
    if (d === 0) return 'hoy';
    return d > 0 ? `en ${d} día${d === 1 ? '' : 's'}` : `hace ${-d} día${d === -1 ? '' : 's'}`;
  }

  ayudaTipo(): string {
    switch (this.tipo()) {
      case 'celo': return 'Anote el día que la vio en celo. Sirve para saber cuándo volverá (unos 21 días).';
      case 'servicio': return `Si queda preñada de este servicio, el parto probable será ${this.gestacion()} días después.`;
      case 'diagnostico': return 'Lo que dijo el veterinario al revisarla.';
      case 'secado': return 'El día que dejó de ordeñarla para que descanse antes del parto.';
      case 'aborto': return 'Si perdió la cría antes del parto. La vaca vuelve a quedar vacía.';
      default: return '';
    }
  }

  elegirTipo(t: TipoEvento): void {
    this.tipo.set(t);
    this.error.set('');
  }

  agregarCria(): void { this.crias.update(l => [...l, this.criaVacia()]); }
  quitarCria(i: number): void { this.crias.update(l => l.filter((_, j) => j !== i)); }
  private criaVacia(): CriaParto { return { sexo: 'H', viva: true, peso: null, arete: '' }; }

  private limpiar(): void {
    this.fechaEv = this.hoy;
    this.idToro = null;
    this.toroTexto = '';
    this.notas = '';
    this.resultado = 'prenada';
    this.crias.set([this.criaVacia()]);
  }

  async cargar(): Promise<void> {
    const id = this.idRes;
    this.cargando.set(true);
    try {
      const res = await fetch(`${API_REPRO}/res/${id}`, { headers: headersRepro(), cache: 'no-store' });
      const body = await res.json().catch(() => ({}));
      if (id !== this.idRes) return;
      if (!res.ok) { this.error.set(body.message || 'No se pudo cargar la reproducción.'); return; }
      this.estado.set(body.estado);
      this.eventos.set(body.eventos || []);
      this.toca.set(body.toca || []);
      this.leche.set(body.leche || null);
      if (body.gestacion_dias) this.gestacion.set(body.gestacion_dias);
      if (body.secado_antes_dias) this.secadoAntes.set(body.secado_antes_dias);
    } catch {
      this.error.set('No se pudo conectar con el servidor.');
    } finally {
      this.cargando.set(false);
    }
  }

  private async cargarToros(): Promise<void> {
    try {
      const res = await fetch(`${API_REPRO}/toros`, { headers: headersRepro() });
      if (res.ok) { this.toros.set(await res.json()); this.torosCargados = true; }
    } catch { /* se escribe el nombre a mano */ }
  }

  async guardar(): Promise<void> {
    if (this.guardando()) return;
    const tipo = this.tipo();
    const body: Record<string, unknown> = { tipo, fecha: this.fechaEv, notas: this.notas };
    if (tipo === 'servicio') {
      body['metodo'] = this.metodo;
      if (this.metodo === 'monta' && this.idToro) body['id_toro'] = this.idToro;
      else body['toro_texto'] = this.toroTexto;
    }
    if (tipo === 'diagnostico') { body['resultado'] = this.resultado; body['metodo'] = this.metodoDiag; }
    if (tipo === 'parto') body['crias'] = this.crias();

    this.guardando.set(true);
    this.error.set('');
    this.ok.set('');
    try {
      const res = await fetch(`${API_REPRO}/res/${this.idRes}/eventos`, { method: 'POST', headers: headersRepro(), body: JSON.stringify(body) });
      const r = await res.json().catch(() => ({}));
      if (!res.ok) { this.error.set(r.message || 'No se pudo guardar.'); return; }
      this.ok.set(r.message || 'Anotado.');
      this.limpiar();
      await this.cargar();
      this.cambio.emit();
      if (r.crias?.length) this.criasCreadas.emit();
    } catch {
      this.error.set('No se pudo conectar con el servidor.');
    } finally {
      this.guardando.set(false);
    }
  }

  async borrar(e: EventoRepro): Promise<void> {
    if (!await confirmar(`¿Borrar ${this.tipoTexto(e.tipo).toLowerCase()} del ${this.fecha(e.fecha)}?`, { peligro: true, aceptar: 'Borrar' })) return;
    this.guardando.set(true);
    this.error.set('');
    this.ok.set('');
    try {
      const res = await fetch(`${API_REPRO}/res/${this.idRes}/eventos/${e.id}`, { method: 'DELETE', headers: headersRepro() });
      const r = await res.json().catch(() => ({}));
      if (!res.ok) { this.error.set(r.message || 'No se pudo borrar.'); return; }
      this.ok.set(r.message || 'Borrado.');
      await this.cargar();
      this.cambio.emit();
    } catch {
      this.error.set('No se pudo conectar con el servidor.');
    } finally {
      this.guardando.set(false);
    }
  }
}
