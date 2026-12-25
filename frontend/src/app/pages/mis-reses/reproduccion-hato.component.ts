import { Component, EventEmitter, HostListener, OnInit, Output, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { API_REPRO, ESTADOS_REPRO, EstadoRepro, ICONOS_TOCA, ReferenciaRepro, TocaItem, diasHasta, fechaCorta, headersRepro } from './reproduccion.util';
import { SessionService } from '../../core/services/session.service';

interface FilaHato {
  id_res: number; arete?: string | null; nombre?: string | null; nombre_finca: string; id_finca: number;
  categoria?: string | null; edad_meses: number | null; apta: boolean;
  estado: EstadoRepro; desde: string | null; parto_probable: string | null; secar_el: string | null;
  partos: number; ultimo_parto: string | null; servicios_ciclo: number; dias_abiertos: number | null; ultimo_servicio: string | null;
}

interface Indicador { clave: string; titulo: string; valor: number | null; unidad: string; n: string; meta: string; bien: boolean | null; ayuda: string; }

/**
 * «🐄 Reproducción» del hato (Mis Reses): todas las hembras activas propias con su estado,
 * parto probable y fecha de secado, más los indicadores del hato contra sus metas.
 */
@Component({
  selector: 'app-reproduccion-hato',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="drawer-overlay" (click)="cerrar.emit()">
      <section class="drawer-panel drawer-lg" (click)="$event.stopPropagation()">
        <div class="drawer-header">
          <div>
            <h2>🐄 Reproducción del hato</h2>
            <p class="rh-sub">Sus vacas y novillas activas: en qué está cada una y cómo va el hato.</p>
          </div>
          <button type="button" class="drawer-close" (click)="cerrar.emit()" title="Cerrar (Esc)">&times;</button>
        </div>

        <div *ngIf="error()" class="alert danger">{{ error() }}</div>
        <p class="rh-sub" *ngIf="cargando()">Cargando...</p>

        <ng-container *ngIf="!cargando() && !error()">
          <div class="rh-resumen">
            <button type="button" *ngFor="let e of resumen()" class="rh-chip" [class.active]="fEstado() === e.v"
                    (click)="fEstado.set(fEstado() === e.v ? '' : e.v)" [style.borderColor]="e.c">
              {{ e.i }} {{ e.t }} <strong>{{ e.n }}</strong>
            </button>
          </div>

          <p class="rh-titulo">📌 Qué le toca</p>
          <p class="rh-sub" *ngIf="!toca().length">Nada pendiente por ahora. Aquí aparecen los celos por vigilar, los diagnósticos, los secados, los partos próximos, las vacas vacías y las novillas para servir.</p>
          <div class="rh-alertas" *ngIf="toca().length">
            <div class="rh-alerta" *ngFor="let t of toca()" [class.rh-atrasado]="t.atrasado" (click)="abrir.emit(t.id_res)" title="Abrir su ficha para anotarlo">
              <span class="rh-alerta-icono">{{ iconoToca(t.tipo) }}</span>
              <span class="rh-alerta-txt"><strong>{{ ident(t) }}</strong> · {{ t.titulo }}{{ t.avisar ? ' · hoy' : '' }}
                <small>{{ t.detalle }}{{ t.nombre_finca ? ' · ' + t.nombre_finca : '' }}</small></span>
            </div>
          </div>

          <ng-container *ngIf="esSuperadmin()">
            <button type="button" class="rh-link" (click)="verRefs.set(!verRefs())">⚙️ Referencias de reproducción {{ verRefs() ? '▴' : '▾' }}</button>
            <div class="rh-refs" *ngIf="verRefs()">
              <p class="rh-sub">Valen para todos los asociados. Cambian el parto probable, la fecha de secado y los avisos.</p>
              <label class="rh-ref" *ngFor="let r of refs()" [title]="r.ayuda">
                <span>{{ r.nombre }} <small>({{ r.unidad }}; inicial {{ r.inicial }})</small></span>
                <input type="number" [min]="r.min" [max]="r.max" step="1" [(ngModel)]="refsEdit[r.clave]" [name]="'ref_' + r.clave" />
              </label>
              <div *ngIf="refsMsg()" class="alert" [class.danger]="refsError()" [class.success]="!refsError()">{{ refsMsg() }}</div>
              <button type="button" class="ui-btn-brand" (click)="guardarRefs()" [disabled]="guardandoRefs()">{{ guardandoRefs() ? 'Guardando...' : 'Guardar referencias' }}</button>
            </div>
          </ng-container>

          <p class="rh-titulo">Indicadores del hato</p>
          <div class="rh-ind">
            <div class="rh-ind-card" *ngFor="let i of indicadores()" [class.bien]="i.bien === true" [class.mal]="i.bien === false" [title]="i.ayuda">
              <span class="rh-ind-tit">{{ i.titulo }}</span>
              <strong>{{ i.valor == null ? '—' : (i.valor | number:'1.0-1') + i.unidad }}</strong>
              <small *ngIf="i.meta">meta {{ i.meta }}</small>
              <small class="rh-n" *ngIf="i.n">{{ i.n }}</small>
            </div>
          </div>
          <p class="rh-sub">Pase el cursor sobre cada indicador para ver qué mide. Se calculan con lo que anota en la pestaña «🐄 Reproducción» de cada vaca.</p>

          <div class="ui-table-wrap">
            <table class="ui-table">
              <thead>
                <tr>
                  <th>Res</th><th>Finca</th><th>Estado</th><th>Parto probable</th><th>Secar el</th><th>Partos</th><th>Días abiertos</th>
                </tr>
                <tr class="ui-filter-row">
                  <th><input class="ui-col-filter" type="text" placeholder="Arete o nombre" [ngModel]="fRes()" (ngModelChange)="fRes.set($event)" /></th>
                  <th>
                    <select class="ui-col-filter" [ngModel]="fFinca()" (ngModelChange)="fFinca.set($event)">
                      <option [ngValue]="null">Todas</option>
                      <option *ngFor="let f of fincas()" [ngValue]="f.id">{{ f.nombre }}</option>
                    </select>
                  </th>
                  <th>
                    <select class="ui-col-filter" [ngModel]="fEstado()" (ngModelChange)="fEstado.set($event)">
                      <option value="">Todos</option>
                      <option *ngFor="let e of listaEstados" [value]="e.v">{{ e.i }} {{ e.t }}</option>
                    </select>
                  </th>
                  <th></th><th></th><th></th><th></th>
                </tr>
              </thead>
              <tbody>
                <tr *ngFor="let f of filtradas()" class="rh-fila" (click)="abrir.emit(f.id_res)" title="Abrir su ficha">
                  <td><strong>{{ ident(f) }}</strong><div class="rh-sub">{{ f.categoria || '' }}{{ f.edad_meses != null ? ' · ' + f.edad_meses + ' meses' : '' }}</div></td>
                  <td>{{ f.nombre_finca }}</td>
                  <td><span class="rh-estado" [style.color]="estados[f.estado].c">{{ estados[f.estado].i }} {{ estados[f.estado].t }}</span>
                    <div class="rh-sub" *ngIf="f.desde">desde {{ fecha(f.desde) }}</div></td>
                  <td>{{ f.parto_probable ? fecha(f.parto_probable) : '—' }}<div class="rh-sub" *ngIf="f.parto_probable">{{ faltan(f.parto_probable) }}</div></td>
                  <td>{{ f.secar_el && f.estado !== 'seca' ? fecha(f.secar_el) : '—' }}</td>
                  <td>{{ f.partos }}</td>
                  <td [class.rh-mal]="(f.dias_abiertos ?? 0) > 120">{{ f.dias_abiertos ?? '—' }}</td>
                </tr>
                <tr *ngIf="filtradas().length === 0"><td colspan="7" class="rh-sub">No hay hembras con esos filtros.</td></tr>
              </tbody>
            </table>
          </div>
        </ng-container>
      </section>
    </div>
  `,
  styles: [`
    :host { display: contents; }
    .rh-sub { font-size: 0.75rem; color: var(--text-muted); margin: 0.2rem 0 0; }
    .rh-titulo { margin: 1rem 0 0.4rem; font-size: 0.7rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--text-muted); }
    .rh-resumen { display: flex; flex-wrap: wrap; gap: 0.4rem; }
    .rh-chip { padding: 0.4rem 0.75rem; border-radius: 999px; border: 2px solid; background: var(--surface-color);
      color: var(--text-main); font-size: 0.8rem; font-weight: 600; cursor: pointer;
      &.active { background: var(--brand-50); } }
    .rh-alertas { display: flex; flex-direction: column; gap: 0.3rem; }
    .rh-alerta { display: flex; gap: 0.5rem; padding: 0.45rem 0.7rem; border-radius: 0.6rem; background: var(--surface-raised);
      font-size: 0.82rem; cursor: pointer; &:hover { background: var(--brand-50); } }
    .rh-atrasado { background: #fef2f2; strong { color: #b91c1c; } }
    .rh-alerta-icono { font-size: 1.1rem; }
    .rh-alerta-txt { display: flex; flex-direction: column; small { color: var(--text-muted); font-size: 0.75rem; } }
    .rh-link { margin-top: 0.75rem; border: none; background: none; color: var(--brand-700); font-weight: 600; cursor: pointer; padding: 0; font-size: 0.8rem; }
    .rh-refs { display: grid; grid-template-columns: repeat(auto-fill, minmax(15rem, 1fr)); gap: 0.6rem; margin-top: 0.5rem; padding: 0.9rem;
      border: 1px dashed var(--border-color); border-radius: 0.75rem; align-items: end;
      > .rh-sub, > .alert { grid-column: 1 / -1; } }
    .rh-ref { display: flex; flex-direction: column; gap: 0.25rem; font-size: 0.8rem; font-weight: 600; cursor: help;
      small { font-weight: 400; color: var(--text-muted); }
      input { padding: 0.45rem 0.6rem; border-radius: 0.5rem; border: 1px solid var(--border-color); background: var(--surface-color); color: var(--text-main); } }
    .rh-ind { display: grid; grid-template-columns: repeat(auto-fill, minmax(10rem, 1fr)); gap: 0.5rem; }
    .rh-ind-card { display: flex; flex-direction: column; padding: 0.65rem 0.8rem; border-radius: 0.75rem;
      border: 1px solid var(--border-color); background: var(--surface-color); cursor: help;
      strong { font-size: 1.2rem; } small { font-size: 0.72rem; color: var(--text-muted); }
      &.bien { border-color: #0d9488; strong { color: #0d9488; } }
      &.mal { border-color: #dc2626; strong { color: #dc2626; } } }
    .rh-ind-tit { font-size: 0.68rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted); }
    .rh-n { font-style: italic; }
    .rh-fila { cursor: pointer; &:hover td { background: var(--row-hover, var(--surface-raised)); } }
    .rh-fila td { padding: 0.6rem 1rem; border-bottom: 1px solid var(--border-color); vertical-align: top; }
    .rh-estado { font-weight: 700; white-space: nowrap; }
    .rh-mal { color: #dc2626; font-weight: 700; }
    .ui-table-wrap { margin-top: 1rem; }
  `]
})
export class ReproduccionHatoComponent implements OnInit {
  @Output() cerrar = new EventEmitter<void>();
  /** Abrir la ficha de la res en la pestaña Reproducción. */
  @Output() abrir = new EventEmitter<number>();

  readonly estados = ESTADOS_REPRO;
  readonly listaEstados = (Object.keys(ESTADOS_REPRO) as EstadoRepro[]).map(v => ({ v, ...ESTADOS_REPRO[v] }));

  cargando = signal(true);
  error = signal('');
  filas = signal<FilaHato[]>([]);
  private ind = signal<Record<string, number | null>>({});

  fRes = signal('');
  fFinca = signal<number | null>(null);
  fEstado = signal<string>('');

  fecha = fechaCorta;

  fincas = computed(() => {
    const m = new Map<number, string>();
    for (const f of this.filas()) m.set(f.id_finca, f.nombre_finca);
    return [...m].map(([id, nombre]) => ({ id, nombre }));
  });

  filtradas = computed(() => {
    const t = this.fRes().trim().toLowerCase();
    return this.filas().filter(f =>
      (!t || `${f.arete || ''} ${f.nombre || ''}`.toLowerCase().includes(t)) &&
      (this.fFinca() == null || f.id_finca === this.fFinca()) &&
      (!this.fEstado() || f.estado === this.fEstado()));
  });

  resumen = computed(() => this.listaEstados
    .map(e => ({ ...e, n: this.filas().filter(f => f.estado === e.v).length }))
    .filter(e => e.n > 0));

  /** «📌 Qué le toca» (L7): pendientes de cada vaca según sus fechas. */
  toca = signal<TocaItem[]>([]);
  iconoToca = (t: string) => ICONOS_TOCA[t] || '•';

  // Referencias globales (solo superadmin)
  private readonly sesion = inject(SessionService);
  esSuperadmin = this.sesion.isSuperadmin;
  verRefs = signal(false);
  refs = signal<ReferenciaRepro[]>([]);
  refsEdit: Record<string, number> = {};
  guardandoRefs = signal(false);
  refsMsg = signal('');
  refsError = signal(false);

  private async cargarRefs(): Promise<void> {
    try {
      const res = await fetch(`${API_REPRO}/referencias`, { headers: headersRepro(), cache: 'no-store' });
      if (!res.ok) return;
      const l: ReferenciaRepro[] = await res.json();
      this.refs.set(l);
      this.refsEdit = Object.fromEntries(l.map(r => [r.clave, r.valor]));
    } catch { /* el panel queda vacío */ }
  }

  async guardarRefs(): Promise<void> {
    this.guardandoRefs.set(true);
    this.refsMsg.set('');
    try {
      const res = await fetch(`${API_REPRO}/referencias`, { method: 'PUT', headers: headersRepro(), body: JSON.stringify(this.refsEdit) });
      const b = await res.json().catch(() => ({}));
      this.refsError.set(!res.ok);
      this.refsMsg.set(b.message || (res.ok ? 'Referencias guardadas.' : 'No se pudo guardar.'));
      if (res.ok) { await this.cargarRefs(); await this.cargar(); }
    } catch {
      this.refsError.set(true);
      this.refsMsg.set('No se pudo conectar con el servidor.');
    } finally {
      this.guardandoRefs.set(false);
    }
  }

  indicadores = computed<Indicador[]>(() => {
    const i = this.ind();
    const entre = (v: number | null, min?: number, max?: number) =>
      v == null ? null : (min == null || v >= min) && (max == null || v <= max);
    const n = (k: string, palabra: string) => (i[k] ? `${i[k]} ${palabra}` : '');
    return [
      { clave: 'ip', titulo: 'Intervalo entre partos', valor: i['intervalo_partos'], unidad: ' días', n: n('n_intervalo', 'intervalos'),
        meta: '365 a 400 días', bien: entre(i['intervalo_partos'], 365, 400), ayuda: 'Días entre un parto y el siguiente de la misma vaca. Lo ideal es un ternero por año.' },
      { clave: 'da', titulo: 'Días abiertos', valor: i['dias_abiertos'], unidad: ' días', n: n('n_abiertos', 'ciclos'),
        meta: 'menos de 120', bien: entre(i['dias_abiertos'], undefined, 120), ayuda: 'Días desde el parto hasta que vuelve a quedar preñada.' },
      { clave: 'sp', titulo: 'Servicios por preñez', valor: i['servicios_prenez'], unidad: '', n: n('n_prenezes', 'preñeces'),
        meta: 'menos de 2', bien: entre(i['servicios_prenez'], undefined, 2), ayuda: 'Cuántas montas o inseminaciones hacen falta para que una vaca quede preñada.' },
      { clave: 'tp', titulo: 'Tasa de preñez', valor: i['tasa_prenez'], unidad: ' %', n: i['aptas'] ? `${i['prenadas']} de ${i['aptas']} aptas` : '',
        meta: 'más de 50 %', bien: entre(i['tasa_prenez'], 50), ayuda: 'De las hembras en edad de preñarse, cuántas están preñadas hoy.' },
      { clave: 'ep', titulo: 'Edad al primer parto', valor: i['edad_primer_parto'], unidad: ' meses', n: n('n_primer_parto', 'vacas'),
        meta: '24 a 30 meses', bien: entre(i['edad_primer_parto'], 24, 30), ayuda: 'Edad de la novilla cuando pare por primera vez.' },
      { clave: 'ds', titulo: 'Días secas', valor: i['dias_secas'], unidad: ' días', n: n('n_secas', 'secados'),
        meta: '45 a 60 días', bien: entre(i['dias_secas'], 45, 60), ayuda: 'Días entre el secado y el parto. Menos de 45 afecta la próxima lactancia.' },
      { clave: 'na', titulo: 'Crías nacidas vivas', valor: i['natalidad'], unidad: ' %', n: i['nacidas'] ? `${i['nacidas']} nacidas` : '',
        meta: '', bien: null, ayuda: 'De las crías nacidas, cuántas nacieron vivas.' },
      { clave: 'mc', titulo: 'Crías muertas antes del destete', valor: i['mortalidad_crias'], unidad: ' %', n: i['muertas_antes_destete'] ? `${i['muertas_antes_destete']} crías` : '',
        meta: '', bien: null, ayuda: 'Crías nacidas vivas que murieron antes de los 8 meses. Se cuenta con las bajas anotadas en Mis Reses.' }
    ];
  });

  @HostListener('document:keydown.escape')
  onEsc(): void { this.cerrar.emit(); }

  ngOnInit(): void {
    this.cargar();
    if (this.esSuperadmin()) this.cargarRefs();
  }

  ident(f: { id_res: number; arete?: string | null; nombre?: string | null }): string { return f.arete || f.nombre || `Res ${f.id_res}`; }

  faltan(iso: string): string {
    const d = diasHasta(iso);
    if (d === null) return '';
    if (d === 0) return 'hoy';
    return d > 0 ? `en ${d} día${d === 1 ? '' : 's'}` : `hace ${-d} día${d === -1 ? '' : 's'}`;
  }

  async cargar(): Promise<void> {
    this.cargando.set(true);
    try {
      const res = await fetch(`${API_REPRO}/hato`, { headers: headersRepro(), cache: 'no-store' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { this.error.set(body.message || 'No se pudo cargar la reproducción del hato.'); return; }
      this.filas.set(body.filas || []);
      this.ind.set(body.indicadores || {});
      this.toca.set(body.toca || []);
    } catch {
      this.error.set('No se pudo conectar con el servidor.');
    } finally {
      this.cargando.set(false);
    }
  }
}
