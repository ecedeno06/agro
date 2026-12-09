import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { SessionService } from '../services/session.service';

interface Precio { modelo: string; entrada: number; entrada_cache: number; salida: number; actualizado_en: string }
interface UsoIA {
  activa: boolean; limite: number; modelo: string | null; modelos: string[]; error: string | null;
  llave: { termina: string; largo: number } | null;
  totales: { consultas: number; errores: number; tokens_entrada: number; tokens_salida: number; tokens_cache: number; gasto: number | null; sin_precio: string[] };
  hoy: { consultas: number; usuarios: number; max_usuario: number };
  porDia: { dia: string; consultas: number; errores: number; tokens: number; gasto: number | null }[];
  porHora: { hora: number; consultas: number }[];
  porFuncion: { funcion: string; consultas: number; tokens_entrada: number; tokens_salida: number; gasto: number | null }[];
  porUsuario: { usuario: string; consultas: number }[];
  errores: { fecha: string; funcion: string; error: string | null }[];
  precios: Precio[];
  moderacion: { resultado: string; fuente: string | null; n: number }[];
}
interface Dia { dia: string; etiqueta: string; consultas: number; errores: number; tokens: number; gasto: number | null }

const FUNCIONES: Record<string, string> = {
  guia: 'Pregúntele a la guía', potreros: 'Recomendaciones de potreros',
  resumen_produccion: 'Explicar: producción', resumen_ganaderia: 'Explicar: ganadería',
  resumen_lecheria: 'Explicar: lechería', resumen_alquiler: 'Explicar: alquiler de pasto', resumen_potreros: 'Explicar: potreros',
};

// Geometría de los gráficos (viewBox; el SVG se estira al ancho de la tarjeta)
const AN = 600, AL = 150, IZQ = 34, ABA = 18, ARR = 8;

/**
 * Monitoreo de la IA (solo superadmin): estado, llave y modelo; cifras de 30 días
 * (consultas, tokens, gasto estimado, errores, uso del límite); gráficos por día,
 * por función y por hora; tablas; y los precios por modelo para estimar el gasto.
 * El gasto real lo cobra OpenAI (Analytics / Billing).
 */
@Component({
  selector: 'app-uso-ia',
  standalone: true,
  imports: [DecimalPipe, FormsModule],
  template: `
    @if (session.isSuperadmin()) {
      <section class="ui glass-card" aria-label="Uso de la IA">
        <div class="ui-cab">
          <div>
            <h2>🤖 Uso de la IA <small>últimos 30 días · solo superadmin</small></h2>
            <p>El gasto es un estimado con los precios de abajo; lo que cobra OpenAI se ve en «Analytics» y «Billing».</p>
          </div>
          <button type="button" class="ui-btn" (click)="cargar()" [disabled]="cargando()">{{ cargando() ? 'Cargando…' : '↻ Actualizar' }}</button>
        </div>

        @if (error()) { <p class="ui-error">{{ error() }}</p> }
        @if (d(); as u) {
          <div class="ui-estado" [class.mal]="!u.activa || u.error">
            @if (!u.activa) { ⚠️ La IA no está activa: falta <code>OPENAI_API_KEY</code> en Render. }
            @else if (u.error) { ❌ {{ u.error }} }
            @else { ✅ Activa · modelo <b>{{ u.modelo }}</b> }
            @if (u.llave) { <span class="ui-llave">Llave del servidor: termina en <b>{{ u.llave.termina }}</b> · {{ u.llave.largo }} caracteres</span> }
          </div>

          <!-- Cifras -->
          <div class="ui-kpis">
            <div><span>Consultas</span><strong>{{ u.totales.consultas | number:'1.0-0' }}</strong><small>hoy {{ u.hoy.consultas }} · {{ u.hoy.usuarios }} usuario(s)</small></div>
            <div><span>Tokens</span><strong>{{ tokens() | number:'1.0-0' }}</strong><small>{{ pctCache() | number:'1.0-1' }} % desde la caché</small></div>
            <div>
              <span>Gasto estimado</span>
              @if (u.totales.gasto != null) { <strong>USD {{ dinero(u.totales.gasto) }}</strong> } @else { <strong class="ui-gris">—</strong> }
              <small>@if (u.totales.sin_precio.length) { falta el precio de {{ u.totales.sin_precio.join(', ') }} } @else { tokens × precio del modelo }</small>
            </div>
            <div [class.ui-alerta]="u.totales.errores > 0">
              <span>Errores</span><strong>{{ u.totales.errores }}</strong>
              <small>{{ pctExito() | number:'1.0-1' }} % respondidas bien</small>
            </div>
            <div [class.ui-alerta]="pctLimite() >= 80">
              <span>Uso del límite hoy</span><strong>{{ pctLimite() | number:'1.0-0' }} %</strong>
              <small>el que más usó: {{ u.hoy.max_usuario }} de {{ u.limite }}</small>
            </div>
            <div><span>Anuncios rechazados</span><strong>{{ moderados('rechazado') }}</strong><small>{{ moderados('sin_ia') }} publicados sin IA</small></div>
          </div>

          <!-- Gráficos -->
          <div class="ui-graficos">
            <figure class="ui-g">
              <figcaption>
                Consultas por día
                <span class="ui-leyenda"><i class="ok"></i> Respondidas <i class="mal"></i> Con error</span>
              </figcaption>
              <svg [attr.viewBox]="'0 0 ' + AN + ' ' + AL" role="img" aria-label="Consultas por día, últimos 30 días">
                @for (t of ejeY(maxConsultas()); track t.v) {
                  <line [attr.x1]="IZQ" [attr.x2]="AN" [attr.y1]="t.y" [attr.y2]="t.y" class="ui-grid" />
                  <text [attr.x]="IZQ - 6" [attr.y]="t.y + 3" class="ui-eje" text-anchor="end">{{ t.v }}</text>
                }
                @for (x of dias(); track x.dia; let i = $index) {
                  <g (mouseenter)="tip($event, x.etiqueta + ': ' + x.consultas + ' consulta(s)' + (x.errores ? ' · ' + x.errores + ' con error' : ''))" (mouseleave)="tipOff()">
                    <rect [attr.x]="colX(i)" [attr.y]="ARR" [attr.width]="colW()" [attr.height]="AL - ABA - ARR" class="ui-hit" />
                    @if (x.consultas) { <rect [attr.x]="colX(i) + 2" [attr.y]="yDe(x.consultas, maxConsultas())" [attr.width]="colW() - 4" [attr.height]="altoDe(x.consultas, maxConsultas())" rx="2" class="ui-barra" /> }
                    @if (x.errores) { <rect [attr.x]="colX(i) + 2" [attr.y]="yDe(x.consultas + x.errores, maxConsultas())" [attr.width]="colW() - 4" [attr.height]="Math.max(altoDe(x.errores, maxConsultas()) - 2, 1.5)" rx="2" class="ui-barra-mal" /> }
                  </g>
                  @if (i % 5 === 0 || i === dias().length - 1) { <text [attr.x]="colX(i) + colW() / 2" [attr.y]="AL - 4" class="ui-eje" text-anchor="middle">{{ x.etiqueta }}</text> }
                }
              </svg>
            </figure>

            <figure class="ui-g">
              <figcaption>Tokens por día</figcaption>
              <svg [attr.viewBox]="'0 0 ' + AN + ' ' + AL" role="img" aria-label="Tokens por día, últimos 30 días">
                @for (t of ejeY(maxTokens()); track t.v) {
                  <line [attr.x1]="IZQ" [attr.x2]="AN" [attr.y1]="t.y" [attr.y2]="t.y" class="ui-grid" />
                  <text [attr.x]="IZQ - 6" [attr.y]="t.y + 3" class="ui-eje" text-anchor="end">{{ corto(t.v) }}</text>
                }
                <path [attr.d]="areaTokens()" class="ui-area" />
                <path [attr.d]="lineaTokens()" class="ui-linea" />
                @for (x of dias(); track x.dia; let i = $index) {
                  <rect [attr.x]="colX(i)" [attr.y]="ARR" [attr.width]="colW()" [attr.height]="AL - ABA - ARR" class="ui-hit"
                        (mouseenter)="tip($event, x.etiqueta + ': ' + fmt(x.tokens) + ' tokens' + (x.gasto != null && x.tokens ? ' · USD ' + dinero(x.gasto) : ''))" (mouseleave)="tipOff()" />
                  @if (i % 5 === 0 || i === dias().length - 1) { <text [attr.x]="colX(i) + colW() / 2" [attr.y]="AL - 4" class="ui-eje" text-anchor="middle">{{ x.etiqueta }}</text> }
                }
              </svg>
            </figure>

            <figure class="ui-g">
              <figcaption>Consultas por función</figcaption>
              <div class="ui-hbarras">
                @for (f of u.porFuncion; track f.funcion) {
                  <div class="ui-hfila" (mouseenter)="tip($event, nombre(f.funcion) + ': ' + f.consultas + ' consulta(s) · ' + fmt(f.tokens_entrada + f.tokens_salida) + ' tokens' + (f.gasto != null ? ' · USD ' + dinero(f.gasto) : ''))" (mouseleave)="tipOff()">
                    <span class="ui-hnombre">{{ nombre(f.funcion) }}</span>
                    <span class="ui-hpista"><i [style.width.%]="100 * f.consultas / maxFuncion()"></i></span>
                    <b>{{ f.consultas }}</b>
                  </div>
                } @empty { <p class="vacio">Todavía no se ha usado.</p> }
              </div>
            </figure>

            <figure class="ui-g">
              <figcaption>Horas de más uso <small>(hora de Panamá)</small></figcaption>
              <svg [attr.viewBox]="'0 0 ' + AN + ' ' + AL" role="img" aria-label="Consultas por hora del día">
                @for (h of horas(); track h.hora) {
                  <g (mouseenter)="tip($event, h.hora + ':00 a ' + h.hora + ':59 · ' + h.consultas + ' consulta(s)')" (mouseleave)="tipOff()">
                    <rect [attr.x]="horaX(h.hora)" [attr.y]="ARR" [attr.width]="horaW()" [attr.height]="AL - ABA - ARR" class="ui-hit" />
                    @if (h.consultas) { <rect [attr.x]="horaX(h.hora) + 2" [attr.y]="yDe(h.consultas, maxHora())" [attr.width]="horaW() - 4" [attr.height]="altoDe(h.consultas, maxHora())" rx="2" class="ui-barra" /> }
                  </g>
                  @if (h.hora % 3 === 0) { <text [attr.x]="horaX(h.hora) + horaW() / 2" [attr.y]="AL - 4" class="ui-eje" text-anchor="middle">{{ h.hora }}h</text> }
                }
                <line [attr.x1]="IZQ" [attr.x2]="AN" [attr.y1]="AL - ABA" [attr.y2]="AL - ABA" class="ui-grid" />
              </svg>
            </figure>
          </div>

          <!-- Tablas -->
          <div class="ui-tablas">
            <div>
              <h3>Por función</h3>
              <table><thead><tr><th>Función</th><th>Consultas</th><th>Tokens</th><th>USD</th></tr></thead><tbody>
                @for (f of u.porFuncion; track f.funcion) { <tr><td>{{ nombre(f.funcion) }}</td><td>{{ f.consultas }}</td><td>{{ (f.tokens_entrada + f.tokens_salida) | number:'1.0-0' }}</td><td>{{ f.gasto != null ? dinero(f.gasto) : '—' }}</td></tr> }
                @empty { <tr><td colspan="4" class="vacio">Todavía no se ha usado.</td></tr> }
              </tbody></table>
            </div>
            <div>
              <h3>Por usuario</h3>
              <table><thead><tr><th>Usuario</th><th>Consultas</th></tr></thead><tbody>
                @for (p of u.porUsuario; track $index) { <tr><td>{{ p.usuario || '—' }}</td><td>{{ p.consultas }}</td></tr> }
                @empty { <tr><td colspan="2" class="vacio">—</td></tr> }
              </tbody></table>
            </div>
            <div>
              <h3>Por día</h3>
              <table><thead><tr><th>Día</th><th>Consultas</th><th>Tokens</th><th>USD</th></tr></thead><tbody>
                @for (x of porDiaDesc(); track x.dia) { <tr><td>{{ fecha(x.dia) }}</td><td>{{ x.consultas }}@if (x.errores) { <span class="ui-rojo"> +{{ x.errores }} ✖</span> }</td><td>{{ x.tokens | number:'1.0-0' }}</td><td>{{ x.gasto != null ? dinero(x.gasto) : '—' }}</td></tr> }
                @empty { <tr><td colspan="4" class="vacio">—</td></tr> }
              </tbody></table>
            </div>
          </div>

          @if (u.errores.length) {
            <details class="ui-det">
              <summary>Últimos errores ({{ u.totales.errores }})</summary>
              <ul>@for (e of u.errores; track $index) { <li><b>{{ e.fecha }}</b> · {{ nombre(e.funcion) }} · {{ e.error || 'sin detalle' }}</li> }</ul>
            </details>
          }

          <!-- Precios -->
          <details class="ui-det" [open]="!!u.totales.sin_precio.length">
            <summary>💲 Precios de los modelos (USD por millón de tokens)</summary>
            <p class="ui-nota">Cópielos de la página de precios de OpenAI. Solo sirven para estimar el gasto aquí; no cambian lo que cobra OpenAI.</p>
            <div class="ui-precio">
              <label>Modelo
                <input list="ui-modelos" [(ngModel)]="pModelo" name="pModelo" placeholder="gpt-…" />
                <datalist id="ui-modelos">@for (m of u.modelos; track m) { <option [value]="m"></option> }</datalist>
              </label>
              <label>Entrada <input type="number" min="0" step="0.001" [(ngModel)]="pEntrada" name="pEntrada" /></label>
              <label>Entrada en caché <input type="number" min="0" step="0.001" [(ngModel)]="pCache" name="pCache" placeholder="igual a entrada" /></label>
              <label>Salida <input type="number" min="0" step="0.001" [(ngModel)]="pSalida" name="pSalida" /></label>
              <button type="button" class="ui-btn ui-btn-ok" (click)="guardarPrecio()" [disabled]="guardando() || !pModelo.trim() || pEntrada == null || pSalida == null">{{ guardando() ? 'Guardando…' : 'Guardar precio' }}</button>
            </div>
            @if (msgPrecio()) { <p class="ui-nota">{{ msgPrecio() }}</p> }
            @if (u.precios.length) {
              <table class="ui-tprecios"><thead><tr><th>Modelo</th><th>Entrada</th><th>Caché</th><th>Salida</th><th>Actualizado</th><th></th></tr></thead><tbody>
                @for (p of u.precios; track p.modelo) {
                  <tr><td>{{ p.modelo }}@if (p.modelo === u.modelo) { <span class="ui-chip">en uso</span> }</td><td>{{ p.entrada }}</td><td>{{ p.entrada_cache || '=' }}</td><td>{{ p.salida }}</td><td>{{ p.actualizado_en }}</td>
                    <td><button type="button" class="ui-mini" (click)="editarPrecio(p)">Editar</button></td></tr>
                }
              </tbody></table>
            }
          </details>
        }
        @if (tipTexto()) { <div class="ui-tip" [style.left.px]="tipX()" [style.top.px]="tipY()">{{ tipTexto() }}</div> }
      </section>
    }
  `,
  styles: [`
    .ui { padding: 1rem 1.1rem; margin-top: 1rem; }
    .ui-cab { display: flex; justify-content: space-between; align-items: flex-start; gap: 0.8rem; flex-wrap: wrap;
      h2 { margin: 0; font-size: 1.05rem; small { font-size: 0.75rem; font-weight: 500; color: var(--text-muted); margin-left: 0.4rem; } }
      p { margin: 0.2rem 0 0; font-size: 0.8rem; color: var(--text-muted); } }
    .ui-btn { padding: 0.45rem 0.8rem; border-radius: 0.6rem; border: 1px solid var(--border-color); background: none; color: var(--text-main); font: inherit; font-size: 0.8rem; font-weight: 600; cursor: pointer; }
    .ui-btn:disabled { opacity: 0.5; cursor: not-allowed; }
    .ui-btn-ok { background: var(--primary-color); border-color: var(--primary-color); color: #fff; }
    .ui-error { color: #dc3c3d; }
    .ui-estado { margin: 0.8rem 0; padding: 0.6rem 0.8rem; border-radius: 0.6rem; font-size: 0.85rem; display: flex; flex-wrap: wrap; gap: 0.4rem 1rem;
      background: rgba(10, 172, 35, 0.1); border: 1px solid rgba(10, 172, 35, 0.35);
      &.mal { background: rgba(220, 60, 61, 0.08); border-color: rgba(220, 60, 61, 0.35); } }
    .ui-llave { color: var(--text-muted); }
    .ui-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 0.6rem; margin-bottom: 0.9rem;
      > div { border: 1px solid var(--border-color); border-radius: 0.7rem; padding: 0.6rem 0.8rem; display: flex; flex-direction: column; min-width: 0; }
      span { font-size: 0.72rem; text-transform: uppercase; color: var(--text-muted); } strong { font-size: 1.35rem; } small { font-size: 0.75rem; color: var(--text-muted); }
      .ui-alerta { border-color: rgba(245, 158, 11, 0.55); background: rgba(245, 158, 11, 0.07); } }
    .ui-gris { color: var(--text-muted); }
    .ui-graficos { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 0.8rem; margin-bottom: 1rem; }
    .ui-g { margin: 0; padding: 0.7rem 0.8rem 0.5rem; border: 1px solid var(--border-color); border-radius: 0.7rem; min-width: 0;
      figcaption { display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; flex-wrap: wrap; font-size: 0.82rem; font-weight: 700; margin-bottom: 0.35rem;
        small { font-weight: 500; color: var(--text-muted); } }
      svg { display: block; width: 100%; height: auto; overflow: visible; } }
    .ui-leyenda { display: inline-flex; align-items: center; gap: 0.35rem; font-size: 0.72rem; font-weight: 500; color: var(--text-muted);
      i { width: 9px; height: 9px; border-radius: 2px; display: inline-block; } i.ok { background: var(--primary-color); } i.mal { background: #e5484d; margin-left: 0.4rem; } }
    .ui-grid { stroke: var(--border-color); stroke-width: 1; vector-effect: non-scaling-stroke; }
    .ui-eje { font-size: 10px; fill: var(--text-muted); }
    .ui-hit { fill: transparent; }
    g:hover .ui-hit, .ui-hit:hover { fill: rgba(127, 127, 127, 0.08); }
    .ui-barra { fill: var(--primary-color); }
    .ui-barra-mal { fill: #e5484d; }
    .ui-area { fill: var(--primary-color); opacity: 0.15; }
    .ui-linea { fill: none; stroke: var(--primary-color); stroke-width: 2; vector-effect: non-scaling-stroke; stroke-linejoin: round; }
    .ui-hbarras { display: flex; flex-direction: column; gap: 0.45rem; padding: 0.3rem 0; }
    .ui-hfila { display: grid; grid-template-columns: minmax(0, 11rem) 1fr 2.2rem; align-items: center; gap: 0.5rem; font-size: 0.8rem; cursor: default;
      b { text-align: right; } }
    .ui-hnombre { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--text-muted); }
    .ui-hpista { height: 12px; border-radius: 4px; background: rgba(127, 127, 127, 0.12); overflow: hidden;
      i { display: block; height: 100%; border-radius: 4px; background: var(--primary-color); min-width: 3px; } }
    .ui-tablas { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 0.9rem;
      h3 { font-size: 0.85rem; margin: 0 0 0.3rem; } }
    table { width: 100%; border-collapse: collapse; font-size: 0.8rem; }
    th { text-align: left; font-size: 0.7rem; text-transform: uppercase; color: var(--text-muted); padding: 0.3rem 0.4rem; border-bottom: 1px solid var(--border-color); }
    td { padding: 0.3rem 0.4rem; border-bottom: 1px solid var(--border-color); }
    .vacio { color: var(--text-muted); text-align: center; font-size: 0.8rem; }
    .ui-rojo { color: #e5484d; font-size: 0.72rem; }
    .ui-det { margin-top: 0.9rem; border: 1px solid var(--border-color); border-radius: 0.7rem; padding: 0.6rem 0.8rem;
      summary { cursor: pointer; font-size: 0.85rem; font-weight: 700; }
      ul { margin: 0.5rem 0 0; padding-left: 1.1rem; font-size: 0.8rem; color: var(--text-muted); } }
    .ui-nota { font-size: 0.78rem; color: var(--text-muted); margin: 0.5rem 0; }
    .ui-precio { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 0.5rem;
      label { display: flex; flex-direction: column; gap: 0.2rem; font-size: 0.72rem; color: var(--text-muted); }
      input { width: 8.5rem; padding: 0.4rem 0.5rem; border-radius: 0.5rem; border: 1px solid var(--border-color); background: var(--input-bg); color: var(--text-main); font: inherit; font-size: 0.82rem; }
      label:first-child input { width: 12rem; } }
    .ui-tprecios { margin-top: 0.6rem; }
    .ui-chip { margin-left: 0.4rem; padding: 0.05rem 0.4rem; border-radius: 999px; font-size: 0.66rem; background: rgba(var(--primary-rgb), 0.15); color: var(--primary-color); }
    .ui-mini { padding: 0.15rem 0.5rem; border-radius: 0.4rem; border: 1px solid var(--border-color); background: none; color: var(--text-main); font-size: 0.72rem; cursor: pointer; }
    .ui-tip { position: fixed; z-index: 9999; pointer-events: none; transform: translate(-50%, calc(-100% - 10px)); padding: 0.35rem 0.55rem; border-radius: 0.45rem;
      background: #0f172a; color: #f1f5f9; font-size: 0.75rem; white-space: nowrap; box-shadow: 0 4px 14px rgba(0, 0, 0, 0.3); }
  `]
})
export class UsoIaComponent implements OnInit {
  readonly session = inject(SessionService);
  readonly AN = AN; readonly AL = AL; readonly IZQ = IZQ; readonly ARR = ARR; readonly ABA = ABA; readonly Math = Math;
  d = signal<UsoIA | null>(null);
  cargando = signal(false);
  error = signal('');

  // ---------- Cifras ----------
  tokens = computed(() => { const t = this.d()?.totales; return t ? t.tokens_entrada + t.tokens_salida : 0; });
  pctCache = computed(() => { const t = this.d()?.totales; return t?.tokens_entrada ? 100 * t.tokens_cache / t.tokens_entrada : 0; });
  pctExito = computed(() => { const t = this.d()?.totales; const n = (t?.consultas || 0) + (t?.errores || 0); return n ? 100 * (t!.consultas) / n : 100; });
  pctLimite = computed(() => { const u = this.d(); return u ? Math.min(100, 100 * u.hoy.max_usuario / Math.max(1, u.limite)) : 0; });
  porDiaDesc = computed(() => [...(this.d()?.porDia || [])].reverse());

  // ---------- Series para los gráficos ----------
  /** Los últimos 30 días, con 0 en los días sin uso. */
  dias = computed<Dia[]>(() => {
    const mapa = new Map((this.d()?.porDia || []).map(x => [x.dia, x]));
    const hoy = new Date();
    return Array.from({ length: 30 }, (_, i) => {
      const f = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() - (29 - i));
      const dia = `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}-${String(f.getDate()).padStart(2, '0')}`;
      const x = mapa.get(dia);
      return { dia, etiqueta: `${f.getDate()}/${f.getMonth() + 1}`, consultas: x?.consultas || 0, errores: x?.errores || 0, tokens: x?.tokens || 0, gasto: x?.gasto ?? null };
    });
  });
  horas = computed(() => {
    const mapa = new Map((this.d()?.porHora || []).map(h => [h.hora, h.consultas]));
    return Array.from({ length: 24 }, (_, hora) => ({ hora, consultas: mapa.get(hora) || 0 }));
  });
  maxConsultas = computed(() => this.tope(Math.max(...this.dias().map(x => x.consultas + x.errores), 1)));
  maxTokens = computed(() => this.tope(Math.max(...this.dias().map(x => x.tokens), 1)));
  maxHora = computed(() => this.tope(Math.max(...this.horas().map(h => h.consultas), 1)));
  maxFuncion = computed(() => Math.max(...(this.d()?.porFuncion || []).map(f => f.consultas), 1));
  lineaTokens = computed(() => this.dias().map((x, i) => `${i ? 'L' : 'M'}${this.colX(i) + this.colW() / 2},${this.yDe(x.tokens, this.maxTokens())}`).join(' '));
  areaTokens = computed(() => {
    const n = this.dias().length, base = AL - ABA;
    return `${this.lineaTokens()} L${this.colX(n - 1) + this.colW() / 2},${base} L${this.colX(0) + this.colW() / 2},${base} Z`;
  });

  colW(): number { return (AN - IZQ) / 30; }
  colX(i: number): number { return IZQ + i * this.colW(); }
  horaW(): number { return (AN - IZQ) / 24; }
  horaX(h: number): number { return IZQ + h * this.horaW(); }
  altoDe(v: number, max: number): number { return (AL - ABA - ARR) * v / max; }
  yDe(v: number, max: number): number { return AL - ABA - this.altoDe(v, max); }
  /** Tope "redondo" del eje: 1, 2, 5 × 10^n. */
  private tope(v: number): number { const p = Math.pow(10, Math.floor(Math.log10(v))); return [1, 2, 5, 10].map(m => m * p).find(m => m >= v) || v; }
  ejeY(max: number): { v: number; y: number }[] { return [0, max / 2, max].map(v => ({ v: Math.round(v * 100) / 100, y: this.yDe(v, max) })); }
  fmt(v: number): string { return v.toLocaleString('es-PA'); }
  corto(v: number): string { return v >= 1000 ? (Math.round(v / 100) / 10) + 'k' : String(v); }
  dinero(v: number): string { return v === 0 ? '0.00' : v < 0.01 ? v.toFixed(4) : v.toFixed(2); }

  // ---------- Tooltip ----------
  tipTexto = signal(''); tipX = signal(0); tipY = signal(0);
  tip(ev: MouseEvent, texto: string): void {
    const r = (ev.currentTarget as Element).getBoundingClientRect();
    this.tipX.set(r.left + r.width / 2); this.tipY.set(r.top); this.tipTexto.set(texto);
  }
  tipOff(): void { this.tipTexto.set(''); }

  ngOnInit(): void { if (this.session.isSuperadmin()) void this.cargar(); }

  private token(): Record<string, string> {
    const t = localStorage.getItem('agro_session_token');
    return t ? { Authorization: `Bearer ${t}` } : {};
  }

  async cargar(): Promise<void> {
    this.cargando.set(true); this.error.set('');
    try {
      const r = await fetch(`${environment.apiUrl}/ia/uso`, { headers: this.token(), cache: 'no-store' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.message || 'No se pudo cargar el uso de la IA.');
      this.d.set(j);
      if (!this.pModelo) this.pModelo = j.totales?.sin_precio?.[0] || j.modelo || '';
    } catch (e: any) { this.error.set(e.message); }
    finally { this.cargando.set(false); }
  }

  // ---------- Precios ----------
  pModelo = ''; pEntrada: number | null = null; pCache: number | null = null; pSalida: number | null = null;
  guardando = signal(false); msgPrecio = signal('');
  editarPrecio(p: Precio): void { this.pModelo = p.modelo; this.pEntrada = p.entrada; this.pCache = p.entrada_cache || null; this.pSalida = p.salida; this.msgPrecio.set(''); }
  async guardarPrecio(): Promise<void> {
    this.guardando.set(true); this.msgPrecio.set('');
    try {
      const r = await fetch(`${environment.apiUrl}/ia/precios`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json', ...this.token() },
        body: JSON.stringify({ modelo: this.pModelo.trim(), entrada: this.pEntrada, entrada_cache: this.pCache ?? 0, salida: this.pSalida }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.message || 'No se pudo guardar el precio.');
      this.msgPrecio.set('✅ ' + j.message);
      await this.cargar();
    } catch (e: any) { this.msgPrecio.set('❌ ' + e.message); }
    finally { this.guardando.set(false); }
  }

  nombre(f: string): string { return FUNCIONES[f] || f; }
  moderados(resultado: string): number { return (this.d()?.moderacion || []).filter(m => m.resultado === resultado).reduce((s, m) => s + m.n, 0); }
  fecha(d: string): string { return d.split('-').reverse().join('/'); }
}
