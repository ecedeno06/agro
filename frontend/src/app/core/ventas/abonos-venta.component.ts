import { Component, EventEmitter, Input, OnChanges, Output, SimpleChanges, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { avisar } from '../avisos/avisos';
import { MontoDirective } from '../directives/monto.directive';

/** Lo mínimo de una venta que necesitan los abonos. */
export interface VentaAbonable {
  id_venta: number; fecha: string; estado: string; total_neto: number; saldo: number; fecha_vencimiento: string | null;
}
interface Abono {
  id_abono: number; fecha: string; monto: number; metodo: string; referencia: string | null;
  estado: 'activo' | 'anulado'; motivo_anulacion: string | null;
}

const hoyLocal = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

/**
 * «💵 Abonos» de una venta a crédito: lista, registrar y anular con motivo.
 * Se usa en «Mis Ventas» y en las ventas de la finca. Solo el vendedor anota (el servidor lo valida).
 */
@Component({
  selector: 'app-abonos-venta',
  standalone: true,
  imports: [CommonModule, FormsModule, MontoDirective],
  template: `
<div class="ab" (click)="$event.stopPropagation()">
  <div class="ab-cab">
    <h4>💵 Abonos</h4>
    <span>Neto <strong>B/. {{ venta.total_neto | number:'1.2-2' }}</strong> · cobrado <strong class="ab-pos">B/. {{ cobrado() | number:'1.2-2' }}</strong>
      · saldo <strong [class.ab-neg]="venta.saldo > 0">B/. {{ venta.saldo | number:'1.2-2' }}</strong>
      <ng-container *ngIf="venta.fecha_vencimiento && venta.saldo > 0"> · vence {{ venta.fecha_vencimiento }}</ng-container></span>
  </div>
  <table class="ab-tabla" *ngIf="abonos().length">
    <thead><tr><th>Fecha</th><th>Forma</th><th>Referencia</th><th class="num">Monto</th><th></th></tr></thead>
    <tbody>
      <ng-container *ngFor="let a of abonos()">
        <tr [class.ab-anulado]="a.estado === 'anulado'">
          <td>{{ a.fecha }}</td>
          <td>{{ nombreMetodo(a.metodo) }}</td>
          <td>{{ a.referencia || '—' }}<small *ngIf="a.estado === 'anulado'" class="ab-sub">Anulado: {{ a.motivo_anulacion }}</small></td>
          <td class="num">{{ a.monto | number:'1.2-2' }}</td>
          <td class="num">
            <button *ngIf="!soloLectura && a.estado === 'activo' && venta.estado === 'activa'" type="button" class="ab-btn ab-btn-sm" (click)="pedirAnulacion(a)">✖ Anular</button>
          </td>
        </tr>
        <tr *ngIf="anulando() === a.id_abono">
          <td colspan="5">
            <div class="ab-form">
              <input type="text" maxlength="300" placeholder="Motivo de la anulación" [(ngModel)]="motivo" />
              <button type="button" class="ab-btn ab-btn-peligro" [disabled]="guardando()" (click)="anular(a)">Anular abono</button>
              <button type="button" class="ab-btn" (click)="pedirAnulacion(a)">Cancelar</button>
            </div>
          </td>
        </tr>
      </ng-container>
    </tbody>
  </table>
  <p class="ab-sub" *ngIf="!abonos().length">{{ cargando() ? 'Cargando abonos…' : 'Todavía no hay abonos.' }}</p>
  <div class="ab-form" *ngIf="!soloLectura && venta.estado === 'activa' && venta.saldo > 0">
    <label>Monto (B/.)<input type="text" appMonto [(ngModel)]="monto" placeholder="0.00" /></label>
    <button type="button" class="ab-btn ab-btn-sm" (click)="monto = venta.saldo">Todo el saldo</button>
    <label>Fecha<input type="date" [max]="hoy" [min]="venta.fecha" [(ngModel)]="fecha" /></label>
    <label>Forma de pago<select [(ngModel)]="metodo"><option *ngFor="let m of metodos" [value]="m.v">{{ m.t }}</option></select></label>
    <label>Referencia<input type="text" maxlength="80" [(ngModel)]="referencia" placeholder="N.º de transferencia o cheque" /></label>
    <button type="button" class="ab-btn ab-btn-primario" [disabled]="guardando()" (click)="registrar()">➕ Registrar abono</button>
  </div>
  <p class="ab-ok" *ngIf="venta.estado === 'activa' && venta.saldo <= 0">✅ Venta pagada.</p>
</div>`,
  styles: [`
.ab { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border: 1px dashed var(--border-color); border-radius: 10px; }
.ab-cab { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 14px; font-size: 12.5px; color: var(--text-muted);
  h4 { margin: 0; font-size: 0.9rem; color: var(--text-main); } strong { color: var(--text-main); } strong.ab-pos { color: #10b981; } strong.ab-neg { color: #f43f5e; } }
.ab-tabla { width: 100%; border-collapse: collapse; font-size: 12.5px; th { text-align: left; font-size: 11px; color: var(--text-muted); padding: 4px 8px; } td { padding: 5px 8px; border-top: 1px solid var(--border-color); } .num { text-align: right; } }
.ab-anulado td { text-decoration: line-through; opacity: 0.6; small { text-decoration: none; } }
.ab-sub { display: block; margin: 0; font-size: 11px; color: var(--text-muted); }
.ab-form { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 8px 10px;
  label { display: flex; flex-direction: column; gap: 3px; font-size: 11px; color: var(--text-muted); }
  input, select { height: 34px; padding: 0 0.6rem; border-radius: 8px; border: 1px solid var(--border-color); background: var(--surface-color); color: var(--text-main); font-size: 0.82rem; }
  input[appMonto] { width: 130px; } input[type=text] { min-width: 200px; } }
.ab-btn { padding: 0.45rem 0.85rem; border-radius: 0.6rem; border: 1px solid var(--border-color); background: var(--surface-color); color: var(--text-main); font-weight: 600; font-size: 0.8rem; cursor: pointer;
  &:hover:not(:disabled) { border-color: var(--brand-600); } &:disabled { opacity: 0.5; cursor: not-allowed; } }
.ab-btn-sm { padding: 0.3rem 0.6rem; font-size: 0.76rem; }
.ab-btn-primario { background: var(--brand-600, #0f766e); border-color: transparent; color: #fff; }
.ab-btn-peligro { background: #e11d48; border-color: transparent; color: #fff; }
.ab-ok { margin: 0; color: #10b981; font-weight: 600; font-size: 12.5px; }
`]
})
export class AbonosVentaComponent implements OnChanges {
  @Input({ required: true }) venta!: VentaAbonable;
  /** El comprador ve los abonos, pero no los anota. */
  @Input() soloLectura = false;
  /** Nuevo saldo de la venta después de registrar o anular un abono. */
  @Output() saldo = new EventEmitter<number>();

  readonly metodos = [
    { v: 'efectivo', t: '💵 Efectivo' }, { v: 'transferencia', t: '🏦 Transferencia' }, { v: 'yappy', t: '📱 Yappy' },
    { v: 'cheque', t: '🧾 Cheque' }, { v: 'otro', t: 'Otro' }
  ];
  readonly hoy = hoyLocal();
  abonos = signal<Abono[]>([]);
  cargando = signal(false);
  guardando = signal(false);
  anulando = signal<number | null>(null);
  monto: number | null = null;
  fecha = this.hoy;
  metodo = 'efectivo';
  referencia = '';
  motivo = '';

  ngOnChanges(c: SimpleChanges): void {
    const antes = c['venta']?.previousValue as VentaAbonable | undefined;
    if (c['venta'] && antes?.id_venta !== this.venta.id_venta) {
      this.monto = null; this.fecha = this.hoy; this.metodo = 'efectivo'; this.referencia = ''; this.anulando.set(null);
      this.cargar();
    }
  }

  cobrado(): number {
    return Math.max(0, this.venta.total_neto - this.venta.saldo);
  }

  nombreMetodo(m: string): string {
    return this.metodos.find(x => x.v === m)?.t || m;
  }

  private headers(): Record<string, string> {
    const token = localStorage.getItem('agro_session_token');
    return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  }

  private url(resto = ''): string {
    return `${environment.apiUrl}/ventas/${this.venta.id_venta}/abonos${resto}`;
  }

  async cargar(): Promise<void> {
    const id = this.venta.id_venta;
    this.cargando.set(true);
    try {
      const res = await fetch(this.url(), { headers: this.headers(), cache: 'no-store' });
      const data = await res.json().catch(() => []);
      if (this.venta.id_venta === id) this.abonos.set(res.ok && Array.isArray(data) ? data : []);
    } finally {
      this.cargando.set(false);
    }
  }

  async registrar(): Promise<void> {
    const monto = Math.round((Number(this.monto) || 0) * 100) / 100;
    if (!(monto > 0)) { avisar('Indique el monto que le pagaron.', 'error'); return; }
    if (monto > this.venta.saldo + 0.004) { avisar(`El abono es mayor que el saldo (B/. ${this.venta.saldo.toFixed(2)}).`, 'error'); return; }
    this.guardando.set(true);
    try {
      const res = await fetch(this.url(), {
        method: 'POST', headers: this.headers(),
        body: JSON.stringify({ monto, fecha: this.fecha || this.hoy, metodo: this.metodo, referencia: this.referencia })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo registrar el abono.');
      avisar(data.message, 'exito');
      this.monto = null;
      this.referencia = '';
      this.saldo.emit(data.saldo);
      await this.cargar();
    } catch (e: any) {
      avisar(e.message || 'No se pudo registrar el abono.', 'error');
    } finally {
      this.guardando.set(false);
    }
  }

  pedirAnulacion(a: Abono): void {
    this.anulando.set(this.anulando() === a.id_abono ? null : a.id_abono);
    this.motivo = '';
  }

  async anular(a: Abono): Promise<void> {
    const motivo = this.motivo.trim();
    if (!motivo) { avisar('Escriba el motivo de la anulación.', 'error'); return; }
    this.guardando.set(true);
    try {
      const res = await fetch(this.url(`/${a.id_abono}/anular`), { method: 'POST', headers: this.headers(), body: JSON.stringify({ motivo }) });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo anular el abono.');
      avisar(data.message, 'exito');
      this.anulando.set(null);
      this.saldo.emit(data.saldo);
      await this.cargar();
    } catch (e: any) {
      avisar(e.message || 'No se pudo anular el abono.', 'error');
    } finally {
      this.guardando.set(false);
    }
  }
}
