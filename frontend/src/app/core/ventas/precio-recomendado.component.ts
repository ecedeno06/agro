import { Component, OnInit, computed, inject, input, model, output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MargenVentaService, arribaCentavo, margenDe, precioMinimo } from './margen-venta';

/** Una forma de cobrar: «por kg» con los kg vendidos, «por cabeza» con las reses… */
export interface UnidadPrecio { clave: string; etiqueta: string; cantidad: number | null; usar?: boolean; }

/**
 * Precio recomendado de una venta: el mínimo para ganar el margen deseado.
 *   Total mínimo = costo ÷ (1 − margen) + gastos de la venta
 * El margen llega de «Mi perfil» y se puede cambiar solo para esta venta.
 * Si el precio escrito queda por debajo, solo avisa (deja guardar).
 */
@Component({
  selector: 'app-precio-recomendado',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <section class="pr" [class.pr-bajo]="bajo()" [class.pr-ok]="cumple()" aria-live="polite">
      <div class="pr-cab">
        <strong>🎯 Precio recomendado</strong>
        <label class="pr-margen" title="Margen de ganancia sobre lo que recibe. Cambia solo para esta venta; el de siempre está en «Mi perfil».">
          Margen
          <input type="number" min="0" max="90" step="1" [ngModel]="margen()" (ngModelChange)="cambiarMargen($event)" [ngModelOptions]="{ standalone: true }" aria-label="Margen de ganancia deseado (%)" />
          %
        </label>
      </div>
      @if (!((costo() ?? 0) > 0)) {
        <p class="pr-nota">{{ sinCosto() }}</p>
      } @else if (calculo()) {
        @if (calculo(); as c) {
        <div class="pr-fila"><span>{{ etiquetaCosto() }}</span><b>B/. {{ costo() | number:'1.2-2' }}</b></div>
        @if (gastos() > 0) { <div class="pr-fila"><span>Gastos de la venta</span><b>B/. {{ gastos() | number:'1.2-2' }}</b></div> }
        <div class="pr-fila pr-total"><span>Total mínimo</span><b>B/. {{ c.total | number:'1.2-2' }}</b></div>
        @for (u of porUnidad(); track u.clave) {
          <div class="pr-fila">
            <span>Mínimo {{ u.etiqueta }}</span>
            <b>B/. {{ u.precio | number:'1.2-2' }}</b>
            @if (u.usar) { <button type="button" class="pr-usar" (click)="usar.emit({ clave: u.clave, precio: u.precio })" title="Poner este precio en la venta">Usar</button> }
          </div>
        }
        <small class="pr-formula">Costo ÷ (1 − {{ margen() ?? 0 }} %){{ gastos() > 0 ? ' + gastos de la venta' : '' }}.</small>
        @if (actual(); as a) {
          @if (bajo()) {
            <p class="pr-estado">⚠️ Por debajo del precio recomendado: esta venta deja <b>{{ a | number:'1.0-1' }} %</b>{{ a < 0 ? ' (pérdida)' : '' }}. Le faltan <b>B/. {{ falta() | number:'1.2-2' }}</b> para ganar el {{ margen() }} %.</p>
          } @else {
            <p class="pr-estado">✅ Esta venta deja <b>{{ a | number:'1.0-1' }} %</b> de margen.</p>
          }
        }
        @if (nota()) { <small class="pr-formula">{{ nota() }}</small> }
        }
      }
    </section>
  `,
  styles: [`
    .pr { margin: 10px 0; padding: 12px 14px; border-radius: 12px; border: 1px solid var(--border-color); background: var(--surface-raised, var(--surface-color)); color: var(--text-main); }
    .pr-bajo { border-color: var(--danger-border); background: var(--danger-bg); }
    .pr-ok { border-color: var(--success-border); }
    .pr-cab { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-bottom: 6px; font-size: 14px; }
    .pr-margen { display: inline-flex; align-items: center; gap: 6px; font-size: 12.5px; font-weight: 600; color: var(--text-muted); }
    .pr-margen input { width: 64px; padding: 5px 8px; border-radius: 8px; border: 1px solid var(--border-color); background: var(--input-bg); color: var(--text-main); font-size: 14px; text-align: right; }
    .pr-fila { display: flex; align-items: center; gap: 8px; padding: 3px 0; font-size: 13px; }
    .pr-fila span { flex: 1; color: var(--text-muted); }
    .pr-fila b { font-variant-numeric: tabular-nums; }
    .pr-total { border-top: 1px dashed var(--border-color); margin-top: 3px; padding-top: 6px; font-size: 14px; }
    .pr-total b { color: var(--brand-600, var(--text-main)); }
    .pr-usar { padding: 2px 10px; border-radius: 999px; border: 1px solid var(--border-color); background: var(--surface-color); color: var(--text-main); font-size: 12px; font-weight: 600; cursor: pointer; }
    .pr-usar:hover { border-color: var(--brand-600, currentColor); }
    .pr-formula { display: block; margin-top: 4px; font-size: 11.5px; color: var(--text-muted); }
    .pr-nota { margin: 0; font-size: 12.5px; color: var(--text-muted); }
    .pr-estado { margin: 8px 0 0; font-size: 13px; line-height: 1.4; }
    .pr-bajo .pr-estado { color: var(--danger-color); }
    .pr-ok .pr-estado { color: var(--success-color); }
  `]
})
export class PrecioRecomendadoComponent implements OnInit {
  private readonly servicio = inject(MargenVentaService);

  /** Costo de lo que se vende (compra + gastos registrados, o costo de producir). */
  readonly costo = input<number | null>(null);
  /** Gastos de esta venta (transporte, comisión…): se suman al mínimo. */
  readonly gastos = input<number>(0);
  /** Neto que deja el precio escrito (0 si aún no hay precio). */
  readonly neto = input<number>(0);
  readonly unidades = input<UnidadPrecio[]>([]);
  readonly etiquetaCosto = input('Costo');
  readonly sinCosto = input('Sin costo registrado: anote la compra o los gastos para recomendar un precio.');
  readonly nota = input('');
  /** Margen de esta venta (arranca con el de «Mi perfil»). */
  readonly margen = model<number | null>(null);
  readonly usar = output<{ clave: string; precio: number }>();

  readonly calculo = computed(() => precioMinimo([this.costo() ?? 0], this.gastos(), this.margen() ?? 0));
  readonly porUnidad = computed(() => {
    const c = this.calculo();
    if (!c) return [];
    return this.unidades().filter(u => (u.cantidad ?? 0) > 0).map(u => ({ ...u, precio: arribaCentavo(c.total / u.cantidad!) }));
  });
  readonly actual = computed(() => (this.neto() > 0 ? margenDe(this.neto(), this.costo() ?? 0) : null));
  readonly falta = computed(() => Math.max(0, (this.calculo()?.neto ?? 0) - this.neto()));
  readonly bajo = computed(() => this.neto() > 0 && !!this.calculo() && this.falta() > 0.005);
  readonly cumple = computed(() => this.neto() > 0 && !!this.calculo() && !this.bajo());

  ngOnInit(): void {
    if (this.margen() == null) {
      const inicial = this.servicio.margen();
      this.margen.set(inicial);
      // Si el asociado no lo tocó mientras llegaba, se pone el de «Mi perfil»
      this.servicio.cargar().then(m => { if (this.margen() === inicial) this.margen.set(m); });
    }
  }

  cambiarMargen(v: any): void {
    const n = Number(v);
    this.margen.set(v === '' || v == null || !Number.isFinite(n) ? 0 : Math.min(90, Math.max(0, n)));
  }
}
