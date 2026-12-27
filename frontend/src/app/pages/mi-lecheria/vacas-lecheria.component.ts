import { Component, ElementRef, Input, OnChanges, SimpleChanges, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { avisar } from '../../core/avisos/avisos';
import { ESTADOS_REPRO, fechaLetras } from '../mis-reses/reproduccion.util';

interface Control { fecha: string; total: number; del: number | null; }
export interface VacaLeche {
  id_res: number; arete: string | null; nombre: string | null; categoria: string | null;
  estado: string; ultimo_parto: string | null; lactancia: number; seca: boolean; en_ordeno: boolean; del: number | null;
  retiro: { hasta: string; producto: string } | null;
  control_dia: { manana: number | null; tarde: number | null } | null;
  controles: Control[]; ultimo: Control | null; cambio: number | null; promedio: number | null; pico: Control | null;
  rinde_poco: boolean;
}
interface Resumen {
  en_ordeno: number; secas: number; en_retiro: number; promedio_control: number | null; vacas_control: number; rinde_poco_bajo: number | null;
  ultimo_control: string | null; proximo_control: string | null; del_promedio: number | null; ordeno_dia: number | null; litros_vaca_dia: number | null;
}
interface Fila { id_res: number; manana: number | null; tarde: number | null; }
interface ControlAnotado { fecha: string; vacas: number; litros: number; promedio: number | null; }

const hoyLocal = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

/**
 * «🐄 Producción por vaca» (lechería L8), dentro de Mi Lechería: control lechero mensual por vaca,
 * días en leche desde el parto, curva de la lactancia, la que rinde poco y la leche en retiro.
 */
@Component({
  selector: 'app-vacas-lecheria',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
  <section class="vl-card">
    <header class="vl-head">
      <h3>🐄 Producción por vaca</h3>
      <button type="button" class="vl-btn vl-btn-pri" (click)="abrirControl()" [disabled]="!vacas().length">📝 Anotar control</button>
    </header>

    @if (cargando()) { <p class="vl-nota">Cargando…</p> }
    @else if (!vacas().length) {
      <p class="vl-nota">No tiene vacas en esta finca. Regístrelas en «Mis Reses» (categoría vaca) y anote sus partos en «🐄 Reproducción»: así se cuentan los días en leche.</p>
    } @else {
      @if (resumen(); as r) {
        <div class="vl-kpis">
          <article><span>En ordeño</span><strong>{{ r.en_ordeno }}</strong><small>{{ r.secas }} seca(s)</small></article>
          <article><span>Promedio por vaca</span><strong>{{ r.promedio_control != null ? (r.promedio_control | number:'1.0-1') + ' ' + unidad : '—' }}</strong>
            <small>{{ r.promedio_control != null ? 'en el último control (' + r.vacas_control + ' vacas)' : 'sin control reciente' }}</small></article>
          <article><span>Litros por vaca al día</span><strong>{{ r.litros_vaca_dia != null ? (r.litros_vaca_dia | number:'1.0-1') + ' ' + unidad : '—' }}</strong>
            <small>ordeño de los últimos 7 días ÷ vacas en ordeño</small></article>
          <article><span>Días en leche</span><strong>{{ r.del_promedio ?? '—' }}</strong><small>promedio de las vacas en ordeño</small></article>
          <article [class.vl-ambar]="r.proximo_control && r.proximo_control <= hoy"><span>Próximo control</span>
            <strong>{{ r.proximo_control ? fechaCorta(r.proximo_control) : 'Hoy' }}</strong>
            <small>{{ r.ultimo_control ? 'último: ' + fechaCorta(r.ultimo_control) : 'todavía no hay controles' }}</small></article>
          @if (r.en_retiro) { <article class="vl-rojo"><span>En retiro</span><strong>{{ r.en_retiro }}</strong><small>su leche no se vende</small></article> }
        </div>
      }
      <p class="vl-nota">Un día al mes, anote los litros de cada vaca en la mañana y en la tarde. Con eso ve cuál rinde y cuál conviene secar o vender.</p>

      @if (verControl()) {
        <div class="vl-panel">
          <div class="vl-fila">
            <label class="vl-campo"><span>Fecha del control</span>
              <input type="date" [max]="hoy" [ngModel]="fechaControl()" (ngModelChange)="cambiarFechaControl($event)" />
              <small class="vl-fecha-letras">📅 {{ fechaLetras(fechaControl()) }}</small></label>
            <p class="vl-nota">Deje en blanco la vaca que no ordeñó. Si borra los litros de una vaca ya anotada, se quita del control.</p>
          </div>
          <div class="ui-table-wrap">
            <table class="ui-table vl-tabla">
              <thead><tr><th>Vaca</th><th class="num">Días en leche</th><th class="num">☀️ Mañana</th><th class="num">🌙 Tarde</th><th class="num">Total</th></tr></thead>
              <tbody>
                @for (f of filas; track f.id_res) {
                  @if (vaca(f.id_res); as v) {
                    <tr>
                      <td>{{ nombreVaca(v) }}
                        @if (v.retiro) { <small class="vl-tag vl-tag-rojo">🚫 retiro</small> }
                        @if (!v.ultimo_parto) { <small class="vl-sub">sin parto anotado</small> }</td>
                      <td class="num">{{ v.del ?? '—' }}</td>
                      <td class="num"><input type="number" min="0" [max]="turnoMax" step="0.5" placeholder="—" [(ngModel)]="f.manana" [attr.aria-label]="'Mañana ' + nombreVaca(v)" /></td>
                      <td class="num"><input type="number" min="0" [max]="turnoMax" step="0.5" placeholder="—" [(ngModel)]="f.tarde" [attr.aria-label]="'Tarde ' + nombreVaca(v)" /></td>
                      <td class="num"><strong>{{ totalFila(f) ? (totalFila(f) | number:'1.0-1') : '—' }}</strong></td>
                    </tr>
                  }
                }
              </tbody>
              <tfoot><tr><td colspan="4">{{ vacasConLitros() }} vaca(s)</td><td class="num"><strong>{{ totalControl() | number:'1.0-1' }} {{ unidad }}</strong></td></tr></tfoot>
            </table>
          </div>
          <div class="vl-botones">
            <button type="button" class="vl-btn vl-btn-pri" [disabled]="guardando()" (click)="guardarControl()">💾 Guardar control</button>
            <button type="button" class="vl-btn" (click)="verControl.set(false)">Cancelar</button>
          </div>
        </div>
      }

      <div class="vl-dos">
        <aside class="vl-lista">
          <h4 class="vl-sub-titulo">📋 Controles anotados</h4>
          <ul class="vl-controles">
            <li><button type="button" [class.vl-activa]="fechaSel() === ''" (click)="elegir('')">
              <span><strong>📍 Hoy</strong><small>estado actual de sus vacas</small></span></button></li>
            @for (c of controles(); track c.fecha) {
              <li><button type="button" [class.vl-activa]="fechaSel() === c.fecha" (click)="elegir(c.fecha)">
                <span><strong>{{ fechaCorta(c.fecha) }}</strong><small>{{ fechaLetras(c.fecha) }}</small>
                  <small>{{ c.vacas }} vaca{{ c.vacas === 1 ? '' : 's' }} · <b>{{ c.litros | number:'1.0-1' }} {{ unidad }}</b> · {{ c.promedio | number:'1.0-1' }} por vaca</small></span>
              </button></li>
            }
          </ul>
          @if (!controles().length) { <p class="vl-nota">Todavía no ha anotado ningún control. Use «📝 Anotar control».</p> }
        </aside>

        <div class="vl-der">
          <div class="vl-der-head">
            @if (controlSel(); as c) {
              <div><strong>Control del {{ fechaLetras(c.fecha) }}</strong>
                <small>{{ c.vacas }} vaca{{ c.vacas === 1 ? '' : 's' }} · {{ c.litros | number:'1.0-1' }} {{ unidad }} en total · {{ c.promedio | number:'1.0-1' }} {{ unidad }} por vaca</small></div>
              <button type="button" class="vl-btn" (click)="abrirControlDe(c.fecha)">✏️ Corregir este control</button>
            } @else {
              <div><strong>Hoy</strong><small>Estado de sus vacas con su último control</small></div>
            }
          </div>
          @if (cargandoSel()) { <p class="vl-nota">Cargando…</p> }
          <div class="ui-table-wrap">
            <table class="ui-table vl-tabla">
              <thead>
                <tr><th>Vaca</th><th>Estado</th><th class="num">Días en leche</th>
                  @if (fechaSel()) { <th class="num">☀️ Mañana</th><th class="num">🌙 Tarde</th><th class="num">Total</th> }
                  @else { <th class="num">Último control</th> }
                  <th class="num">Cambio</th><th class="num">Promedio</th><th class="num">Pico</th><th>Atención</th></tr>
                <tr class="ui-filter-row">
                  <th><input class="ui-col-filter" type="text" placeholder="Arete o nombre" [ngModel]="fVaca()" (ngModelChange)="fVaca.set($event)" /></th>
                  <th><select class="ui-col-filter" [ngModel]="fEstado()" (ngModelChange)="fEstado.set($event)">
                    <option value="">Todas</option><option value="ordeno">En ordeño</option><option value="seca">Secas</option></select></th>
                  <th></th>
                  @if (fechaSel()) { <th></th><th></th><th></th> } @else { <th></th> }
                  <th></th><th></th><th></th>
                  <th><select class="ui-col-filter" [ngModel]="fAtencion()" (ngModelChange)="fAtencion.set($event)">
                    <option value="">Todas</option><option value="retiro">En retiro</option><option value="poco">Rinde poco</option></select></th>
                </tr>
              </thead>
              <tbody>
                @for (v of filtradas(); track v.id_res) {
                  <tr class="vl-click" [class.vl-activa]="abierta() === v.id_res" [class.vl-sin-control]="fechaSel() && !v.control_dia" (click)="abierta.set(abierta() === v.id_res ? null : v.id_res)">
                    <td>{{ nombreVaca(v) }}</td>
                    <td>{{ estadoTexto(v) }}</td>
                    <td class="num">{{ v.del ?? '—' }}</td>
                    @if (fechaSel()) {
                      <td class="num">{{ v.control_dia?.manana != null ? (v.control_dia!.manana | number:'1.0-1') : '—' }}</td>
                      <td class="num">{{ v.control_dia?.tarde != null ? (v.control_dia!.tarde | number:'1.0-1') : '—' }}</td>
                      <td class="num">@if (v.control_dia) { <strong>{{ totalDia(v) | number:'1.0-1' }}</strong> } @else { <small class="vl-sub">sin control</small> }</td>
                    } @else {
                      <td class="num">@if (v.ultimo) { <strong>{{ v.ultimo.total | number:'1.0-1' }}</strong> <small class="vl-sub">{{ fechaCorta(v.ultimo.fecha) }}</small> } @else { — }</td>
                    }
                    @if (!fechaSel() || v.control_dia) {
                      <td class="num" [class.vl-baja]="(v.cambio ?? 0) < 0" [class.vl-sube]="(v.cambio ?? 0) > 0">{{ v.cambio == null ? '—' : (v.cambio > 0 ? '▲ ' : v.cambio < 0 ? '▼ ' : '') + (abs(v.cambio) | number:'1.0-1') }}</td>
                    } @else { <td class="num">—</td> }
                    <td class="num">{{ v.promedio != null ? (v.promedio | number:'1.0-1') : '—' }}</td>
                    <td class="num">{{ v.pico ? (v.pico.total | number:'1.0-1') : '—' }}</td>
                    <td>
                      @if (v.retiro) { <span class="vl-tag vl-tag-rojo" [title]="'Por ' + v.retiro.producto">🚫 Retiro hasta el {{ fechaCorta(v.retiro.hasta) }}</span> }
                      @if (v.rinde_poco) { <span class="vl-tag vl-tag-ambar" title="Menos del 70 % del promedio de sus vacas">⚠️ Rinde poco</span> }
                    </td>
                  </tr>
              @if (abierta() === v.id_res) {
                <tr class="vl-detalle"><td colspan="10">
                  @if (v.controles.length) {
                    <p class="vl-sub">📈 Curva de la lactancia{{ v.lactancia ? ' ' + v.lactancia : '' }} ({{ unidad }} por día en cada control{{ v.ultimo_parto ? ', desde el parto del ' + fechaCorta(v.ultimo_parto) : '' }})</p>
                    <svg class="vl-curva" viewBox="0 0 320 130" role="img" [attr.aria-label]="'Curva de ' + nombreVaca(v)">
                      <line x1="30" y1="110" x2="310" y2="110" class="vl-eje" />
                      <line x1="30" y1="10" x2="30" y2="110" class="vl-eje" />
                      <text x="26" y="14" class="vl-txt" text-anchor="end">{{ maxCurva(v) | number:'1.0-0' }}</text>
                      <text x="26" y="112" class="vl-txt" text-anchor="end">0</text>
                      <text x="310" y="124" class="vl-txt" text-anchor="end">{{ v.ultimo_parto ? 'días en leche' : 'fecha' }}</text>
                      <polyline [attr.points]="puntos(v)" class="vl-linea" />
                      @for (p of puntosLista(v); track $index) {
                        <circle [attr.cx]="p.x" [attr.cy]="p.y" r="3" class="vl-punto"><title>{{ fechaCorta(p.c.fecha) }}: {{ p.c.total }} {{ unidad }}{{ p.c.del != null ? ' (día ' + p.c.del + ')' : '' }}</title></circle>
                        <text [attr.x]="p.x" y="124" class="vl-txt" text-anchor="middle">{{ p.c.del ?? fechaCorta(p.c.fecha).slice(0, 5) }}</text>
                      }
                    </svg>
                    <p class="vl-nota">Lo normal: sube hasta el pico, entre los días 40 y 60, y después baja poco a poco.</p>
                  } @else {
                    <p class="vl-nota">Todavía no tiene controles en esta lactancia.</p>
                  }
                  @if (v.retiro) { <p class="vl-nota vl-txt-rojo">🚫 Por «{{ v.retiro.producto }}». Su leche no se vende: anótela como pérdida. Puede venderla otra vez desde el {{ fechaCorta(v.retiro.hasta) }}.</p> }
                </td></tr>
              }
                } @empty { <tr><td colspan="10" class="vl-nota">Ninguna vaca con ese filtro.</td></tr> }
              </tbody>
            </table>
          </div>
          <p class="vl-nota">Pulse una vaca para ver su curva de la lactancia{{ fechaSel() ? ' hasta esa fecha' : '' }}.</p>
        </div>
      </div>
    }
  </section>
  `,
  styles: [`
    .vl-card { color: var(--text-main); background: var(--surface-color); border: 1px solid var(--border-color); border-radius: 14px; padding: 16px; margin-top: 16px; }
    .vl-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
    .vl-head h3 { margin: 0; font-size: 1.05rem; }
    .vl-dos { display: grid; grid-template-columns: 250px minmax(0, 1fr); gap: 16px; align-items: start; margin-top: 10px; }
    @media (max-width: 900px) { .vl-dos { grid-template-columns: 1fr; } }
    .vl-lista { border: 1px solid var(--border-color); border-radius: 12px; padding: 10px; max-height: 560px; overflow-y: auto; }
    .vl-sub-titulo { margin: 0 0 8px; font-size: .95rem; }
    .vl-controles { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
    .vl-controles button { width: 100%; text-align: left; background: transparent; border: 1px solid var(--border-color); border-radius: 10px;
      padding: 8px 10px; cursor: pointer; color: inherit; font: inherit; }
    .vl-controles button:hover { border-color: var(--primary-color); }
    .vl-controles button.vl-activa { border-color: var(--primary-color); background: rgba(var(--primary-rgb), .12); box-shadow: inset 3px 0 0 var(--primary-color); }
    .vl-controles span { display: flex; flex-direction: column; gap: 1px; }
    .vl-controles small { font-size: .75rem; opacity: .75; }
    .vl-der { min-width: 0; }
    .vl-der-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 8px; }
    .vl-der-head div { display: flex; flex-direction: column; }
    .vl-der-head small { font-size: .8rem; opacity: .75; }
    .vl-sin-control td { opacity: .6; }
    .vl-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; margin: 12px 0 6px; }
    .vl-kpis article { border: 1px solid var(--border-color); border-radius: 10px; padding: 8px 10px; display: flex; flex-direction: column; }
    .vl-kpis span { font-size: .78rem; color: var(--text-muted); }
    .vl-kpis strong { font-size: 1.2rem; }
    .vl-kpis small { font-size: .72rem; color: var(--text-muted); }
    .vl-kpis .vl-ambar { border-color: #f59e0b; background: rgba(245, 158, 11, .12); }
    .vl-kpis .vl-rojo { border-color: #ef4444; background: var(--danger-bg); }
    .vl-nota { font-size: .82rem; color: var(--text-muted); margin: 6px 0; }
    .vl-sub { font-size: .75rem; color: var(--text-muted); display: block; }
    .vl-panel { border: 1px dashed var(--border-color); border-radius: 12px; padding: 12px; margin: 10px 0; }
    .vl-fila { display: flex; gap: 12px; align-items: flex-end; flex-wrap: wrap; }
    .vl-campo { display: flex; flex-direction: column; gap: 4px; font-size: .82rem; }
    .vl-campo input { padding: 6px 8px; border: 1px solid var(--border-color); border-radius: 8px; background: var(--input-bg); color: var(--text-main); color-scheme: light dark; }
    .vl-fecha-letras { font-size: .78rem; color: var(--primary-color); font-weight: 600; }
    .vl-tabla .num { text-align: right; }
    .vl-tabla input { width: 76px; padding: 4px 6px; border: 1px solid var(--border-color); border-radius: 6px; text-align: right; background: var(--input-bg); color: var(--text-main); }
    .vl-tabla tfoot td { font-weight: 600; border-top: 2px solid var(--border-color); }
    .vl-botones { display: flex; gap: 8px; margin-top: 10px; }
    .vl-btn { color: var(--text-main); border: 1px solid var(--border-color); background: var(--surface-raised); border-radius: 8px; padding: 6px 12px; cursor: pointer; font-size: .85rem; }
    .vl-btn-pri { background: var(--secondary-color); border-color: var(--secondary-color); color: #fff; }
    .vl-btn:disabled { opacity: .6; cursor: default; }
    .vl-click { cursor: pointer; }
    .vl-activa td { background: rgba(var(--primary-rgb), .1); }
    .vl-baja { color: var(--danger-color); }
    .vl-sube { color: var(--success-color); }
    .vl-tag { display: inline-block; font-size: .72rem; border-radius: 999px; padding: 1px 8px; margin: 1px 4px 1px 0; white-space: nowrap; }
    .vl-tag-rojo { background: rgba(239, 68, 68, .15); color: var(--danger-color); border: 1px solid var(--danger-border); }
    .vl-tag-ambar { background: rgba(245, 158, 11, .15); color: #d97706; border: 1px solid rgba(245, 158, 11, .4); }
    .vl-txt-rojo { color: var(--danger-color); }
    .vl-curva { width: 100%; max-width: 520px; height: auto; display: block; }
    .vl-eje { stroke: var(--border-strong); stroke-width: 1; }
    .vl-linea { fill: none; stroke: var(--primary-color); stroke-width: 2; }
    .vl-punto { fill: var(--primary-color); }
    .vl-txt { font-size: 8px; fill: var(--text-muted); }
  `]
})
export class VacasLecheriaComponent implements OnChanges {
  @Input({ required: true }) idLeche!: number;
  @Input() unidad = 'l';
  /** Cambia cada vez que Mi Lechería recarga (por ejemplo, al guardar el ordeño): se vuelve a calcular. */
  @Input() recarga: unknown = null;

  private readonly el = inject(ElementRef);
  readonly hoy = hoyLocal();
  readonly fechaLetras = fechaLetras;
  turnoMax = 60;
  vacas = signal<VacaLeche[]>([]);
  resumen = signal<Resumen | null>(null);
  controles = signal<ControlAnotado[]>([]);
  /** Control elegido en la lista: '' = hoy (estado actual); null = aún sin elegir. */
  fechaSel = signal<string | null>(null);
  vacasSel = signal<VacaLeche[]>([]);
  cargandoSel = signal(false);
  controlSel = computed(() => this.controles().find(c => c.fecha === this.fechaSel()) || null);
  cargando = signal(true);
  guardando = signal(false);
  verControl = signal(false);
  fechaControl = signal(this.hoy);
  filas: Fila[] = [];
  /** Vacas que ya tenían control ese día (si se borran sus litros, se quitan del control). */
  private yaAnotadas = new Set<number>();
  abierta = signal<number | null>(null);
  fVaca = signal('');
  fEstado = signal('');
  fAtencion = signal('');

  filtradas = computed(() => {
    const t = this.fVaca().trim().toLowerCase();
    return this.vacasSel().filter(v =>
      (!t || this.nombreVaca(v).toLowerCase().includes(t)) &&
      (!this.fEstado() || (this.fEstado() === 'seca' ? v.seca : v.en_ordeno)) &&
      (!this.fAtencion() || (this.fAtencion() === 'retiro' ? !!v.retiro : v.rinde_poco)));
  });

  ngOnChanges(ch: SimpleChanges): void {
    if (ch['idLeche']) { this.verControl.set(false); this.abierta.set(null); this.fechaSel.set(null); }
    if (!this.verControl()) this.cargar();
  }

  private headers(): Record<string, string> {
    const token = localStorage.getItem('agro_session_token');
    return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  }

  private async pedir<T>(ruta: string, metodo = 'GET', cuerpo?: object): Promise<T> {
    const res = await fetch(`${environment.apiUrl}/lecheria/${this.idLeche}/vacas${ruta}`, {
      method: metodo, headers: this.headers(), cache: 'no-store', body: cuerpo ? JSON.stringify(cuerpo) : undefined
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.message || 'No se pudo completar la operación.');
    return data as T;
  }

  async cargar(fecha = this.hoy): Promise<void> {
    this.cargando.set(true);
    try {
      const r = await this.pedir<{ resumen: Resumen; vacas: VacaLeche[]; turno_max: number; controles?: ControlAnotado[] }>(`?fecha=${fecha}`);
      this.turnoMax = r.turno_max || 60;
      if (fecha === this.hoy) { this.vacas.set(r.vacas); this.resumen.set(r.resumen); }
      this.controles.set(r.controles || []);
      if (fecha === this.hoy) {
        // Por defecto, el último control; si el elegido ya no existe, también
        const sel = this.fechaSel();
        if (sel === null || (sel !== '' && !this.controles().some(c => c.fecha === sel))) this.fechaSel.set(this.controles()[0]?.fecha ?? '');
        await this.cargarSel(r.vacas);
      }
      this.prepararFilas(r.vacas);
    } catch (e: any) {
      avisar(e.message, 'error');
    } finally {
      this.cargando.set(false);
    }
  }

  /** Filas del control: las vacas que no están secas, con lo ya anotado ese día. */
  private prepararFilas(vs: VacaLeche[]): void {
    this.yaAnotadas = new Set(vs.filter(v => v.control_dia).map(v => v.id_res));
    this.filas = vs.filter(v => !v.seca || v.control_dia)
      .map(v => ({ id_res: v.id_res, manana: v.control_dia?.manana ?? null, tarde: v.control_dia?.tarde ?? null }));
  }

  abrirControl(): void {
    this.fechaControl.set(this.hoy);
    this.prepararFilas(this.vacas());
    this.verControl.set(true);
  }

  /** Elige un control de la lista: a la derecha se ven las vacas en esa fecha. */
  async elegir(f: string): Promise<void> {
    this.fechaSel.set(f);
    this.abierta.set(null);
    await this.cargarSel();
  }

  private async cargarSel(deHoy?: VacaLeche[]): Promise<void> {
    const f = this.fechaSel();
    if (!f || f === this.hoy) { this.vacasSel.set(deHoy || this.vacas()); return; }
    this.cargandoSel.set(true);
    try {
      const r = await this.pedir<{ vacas: VacaLeche[] }>(`?fecha=${f}`);
      if (this.fechaSel() === f) this.vacasSel.set(r.vacas);
    } catch (e: any) { avisar(e.message, 'error'); }
    finally { this.cargandoSel.set(false); }
  }

  totalDia(v: VacaLeche): number { return (Number(v.control_dia?.manana) || 0) + (Number(v.control_dia?.tarde) || 0); }

  /** Abre un control ya anotado (de la lista) para verlo o corregirlo. */
  async abrirControlDe(f: string): Promise<void> {
    this.verControl.set(true);
    await this.cambiarFechaControl(f);
    setTimeout(() => this.el.nativeElement.querySelector('.vl-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }

  async cambiarFechaControl(f: string): Promise<void> {
    if (!f || f > this.hoy) return;
    this.fechaControl.set(f);
    try {
      const r = await this.pedir<{ vacas: VacaLeche[] }>(`?fecha=${f}`);
      this.prepararFilas(r.vacas);
    } catch (e: any) { avisar(e.message, 'error'); }
  }

  vaca(id: number): VacaLeche | undefined { return this.vacas().find(v => v.id_res === id); }
  totalFila(f: Fila): number { return (Number(f.manana) || 0) + (Number(f.tarde) || 0); }
  totalControl(): number { return this.filas.reduce((s, f) => s + this.totalFila(f), 0); }
  vacasConLitros(): number { return this.filas.filter(f => this.totalFila(f) > 0).length; }

  async guardarControl(): Promise<void> {
    // Solo se mandan las vacas con litros y las que ya tenían control ese día (para poder quitarlas)
    const vacas = this.filas.filter(f => this.totalFila(f) > 0 || this.yaAnotadas.has(f.id_res))
      .map(f => ({ id_res: f.id_res, manana: f.manana === null || (f.manana as any) === '' ? null : f.manana, tarde: f.tarde === null || (f.tarde as any) === '' ? null : f.tarde }));
    if (!vacas.length) { avisar('Anote los litros de al menos una vaca.', 'error'); return; }
    this.guardando.set(true);
    try {
      const r = await this.pedir<{ message: string }>('/control', 'POST', { fecha: this.fechaControl(), vacas });
      avisar(r.message, 'exito');
      this.verControl.set(false);
      this.fechaSel.set(this.fechaControl());
      await this.cargar();
    } catch (e: any) {
      avisar(e.message, 'error');
    } finally {
      this.guardando.set(false);
    }
  }

  nombreVaca(v: { arete: string | null; nombre: string | null; id_res: number }): string {
    return [v.arete, v.nombre].filter(Boolean).join(' · ') || `Res #${v.id_res}`;
  }

  estadoTexto(v: VacaLeche): string {
    if (v.seca) return '🥛 Seca';
    const e = (ESTADOS_REPRO as Record<string, { t: string }>)[v.estado];
    return v.en_ordeno ? `En ordeño${e && v.ultimo_parto ? ' · ' + e.t.toLowerCase() : ''}` : 'Sin datos';
  }

  abs(n: number): number { return Math.abs(n); }

  // Curva: x = días en leche (o la fecha, si no hay parto anotado), y = litros
  maxCurva(v: VacaLeche): number { return Math.max(10, ...v.controles.map(c => c.total)) * 1.1; }
  puntosLista(v: VacaLeche): { x: number; y: number; c: Control }[] {
    const xs = v.controles.map(c => c.del ?? Date.parse(c.fecha) / 86400000);
    const min = v.ultimo_parto ? 0 : Math.min(...xs);
    const max = Math.max(v.ultimo_parto ? 305 : min + 1, ...xs);
    const top = this.maxCurva(v);
    return v.controles.map((c, i) => ({ x: 30 + ((xs[i] - min) / (max - min || 1)) * 280, y: 110 - (c.total / top) * 100, c }));
  }
  puntos(v: VacaLeche): string { return this.puntosLista(v).map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '); }

  fechaCorta(iso: string | null): string { return iso ? iso.split('-').reverse().join('/') : '—'; }
}
