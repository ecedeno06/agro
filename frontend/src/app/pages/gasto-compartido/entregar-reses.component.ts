import { Component, EventEmitter, HostListener, Input, OnInit, Output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { avisar } from '../../core/avisos/avisos';

interface Destino { id_finca: number; nombre_finca: string; nombre_dueno?: string | null; email_dueno?: string | null; nombre_legal?: string | null; distancia_recta_km: number | null; }

/**
 * Entregar al dueño: el dueño del terreno saca reses ajenas (p. ej. vendidas a
 * otro asociado) y las lleva a una finca del dueño de esas reses.
 */
@Component({
  selector: 'app-entregar-reses',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="drawer-overlay" (click)="!guardando() && cerrar.emit()">
      <section class="drawer-panel en-panel" (click)="$event.stopPropagation()">
        <div class="drawer-header">
          <div>
            <h2>📦 Entregar al dueño</h2>
            <p class="en-sub" *ngIf="dueno()">{{ reses.length }} res(es) de <strong>{{ dueno() }}</strong>{{ emailDueno() ? ' (' + emailDueno() + ')' : '' }} · salen de <strong>{{ origen() }}</strong></p>
          </div>
          <button type="button" class="drawer-close" (click)="cerrar.emit()" [disabled]="guardando()" title="Cerrar (Esc)">&times;</button>
        </div>

        <p class="en-sub" *ngIf="cargando()">Cargando fincas del dueño…</p>
        <div class="alert danger" *ngIf="error()">{{ error() }}</div>
        <p class="en-sub" *ngIf="!cargando() && !error() && !fincas().length">
          {{ dueno() }} no tiene otra finca registrada. Puede pedirle que registre su finca, o que él mismo mueva las reses.
        </p>

        <ng-container *ngIf="fincas().length">
          <span class="en-label">Finca destino ({{ dueno() }})</span>
          <div class="en-lista">
            <button type="button" *ngFor="let f of fincas()" class="en-opcion" [class.active]="destino() === f.id_finca" (click)="destino.set(f.id_finca)">
              <strong>{{ f.nombre_finca }}</strong>
              <small>Registrada por {{ f.nombre_dueno || dueno() }}{{ f.email_dueno ? ' (' + f.email_dueno + ')' : '' }}</small>
              <small *ngIf="f.nombre_legal">Propietario legal: {{ f.nombre_legal }}</small>
              <small>{{ f.distancia_recta_km != null ? (f.distancia_recta_km | number:'1.0-1') + ' km en línea recta' : 'sin coordenadas' }}</small>
            </button>
          </div>

          <div class="en-fila">
            <div class="en-seg">
              <button type="button" [class.active]="medio() === 'pie'" (click)="medio.set('pie')">🐄 A pie</button>
              <button type="button" [class.active]="medio() === 'camion'" (click)="medio.set('camion')">🚚 Camión</button>
            </div>
            <label class="en-campo"><span>Fecha</span>
              <input type="date" [max]="hoy" [ngModel]="fecha()" (ngModelChange)="fecha.set($event)" /></label>
            <label class="en-campo en-ancho"><span>Notas</span>
              <input type="text" maxlength="500" placeholder="Opcional" [ngModel]="notas()" (ngModelChange)="notas.set($event)" /></label>
          </div>
          <p class="en-sub">Queda registrado como un traslado; el dueño lo verá en su historial de movimientos.</p>
          <p class="en-sub">Si estas fincas no son de este dueño, revise el comprador elegido en la venta (puede haber dos usuarios con el mismo nombre) o quién registró cada finca.</p>

          <div class="en-acciones">
            <button type="button" class="ui-btn-brand" (click)="entregar()" [disabled]="guardando() || !destino()">
              {{ guardando() ? 'Entregando…' : 'Entregar' }}
            </button>
            <button type="button" class="en-cancelar" (click)="cerrar.emit()" [disabled]="guardando()">Cancelar</button>
          </div>
        </ng-container>
      </section>
    </div>
  `,
  styles: [`
    :host { display: contents; }
    .en-panel { width: min(600px, 100vw); max-width: 100vw; }
    .en-sub { margin: 0.25rem 0 0.75rem; font-size: 0.8rem; color: var(--text-muted); }
    .en-label { display: block; font-size: 0.68rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--text-muted); margin-bottom: 0.4rem; }
    .en-lista { display: grid; grid-template-columns: repeat(auto-fill, minmax(12rem, 1fr)); gap: 0.5rem; margin-bottom: 1rem; }
    .en-opcion {
      display: flex; flex-direction: column; gap: 0.15rem; text-align: left; padding: 0.6rem 0.75rem; border-radius: 0.65rem; cursor: pointer;
      border: 1px solid var(--border-color); background: var(--surface-raised); color: var(--text-main);
      small { font-size: 0.72rem; color: var(--text-muted); }
      &.active { border: 2px solid var(--brand-600); background: var(--brand-50); }
    }
    .en-fila { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 0.75rem; }
    .en-seg { display: inline-flex; border: 1px solid var(--border-color); border-radius: 0.6rem; overflow: hidden;
      button { padding: 0.5rem 0.8rem; border: none; background: var(--surface-raised); color: var(--text-muted); font-weight: 600; cursor: pointer;
        & + button { border-left: 1px solid var(--border-color); } &.active { background: var(--brand-600); color: #fff; } } }
    .en-campo { display: flex; flex-direction: column; gap: 0.3rem;
      > span { font-size: 0.72rem; font-weight: 700; color: var(--text-muted); }
      input { padding: 0.5rem 0.65rem; border-radius: 0.55rem; border: 1px solid var(--border-color); background: var(--surface-color); color: var(--text-main); } }
    .en-ancho { flex: 1 1 12rem; }
    .en-acciones { display: flex; gap: 0.5rem; }
    .en-cancelar { padding: 0.55rem 1rem; border-radius: 0.6rem; border: 1px solid var(--border-color); background: transparent; color: var(--text-muted); font-weight: 600; cursor: pointer; }
    .ui-btn-brand:disabled { opacity: 0.5; cursor: not-allowed; }
  `]
})
export class EntregarResesComponent implements OnInit {
  @Input() reses: { id_res: number }[] = [];
  @Output() cerrar = new EventEmitter<void>();
  @Output() actualizado = new EventEmitter<string>();

  hoy = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  fincas = signal<Destino[]>([]);
  dueno = signal('');
  emailDueno = signal('');
  origen = signal('');
  destino = signal<number | null>(null);
  medio = signal<'pie' | 'camion'>('pie');
  fecha = signal(this.hoy);
  notas = signal('');
  cargando = signal(false);
  guardando = signal(false);
  error = signal('');

  ngOnInit(): void {
    this.cargar();
  }

  @HostListener('document:keydown.escape')
  alEscape(): void {
    if (!this.guardando()) this.cerrar.emit();
  }

  private headers(): Record<string, string> {
    const token = localStorage.getItem('agro_session_token');
    return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  }

  private async cargar(): Promise<void> {
    this.cargando.set(true);
    try {
      const ids = this.reses.map(r => r.id_res).join(',');
      const res = await fetch(`${environment.apiUrl}/manejo-hato/entregar/destinos?reses=${ids}`, { headers: this.headers(), cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudieron cargar las fincas del dueño.');
      this.dueno.set(data.dueno?.nombre || 'el dueño');
      this.emailDueno.set(data.dueno?.email || '');
      this.origen.set(data.origen?.nombre_finca || '');
      this.fincas.set(data.fincas || []);
      if (this.fincas().length === 1) this.destino.set(this.fincas()[0].id_finca);
    } catch (e: any) {
      this.error.set(e.message || 'Error de conexión.');
    } finally {
      this.cargando.set(false);
    }
  }

  async entregar(): Promise<void> {
    if (!this.destino()) return;
    this.guardando.set(true);
    this.error.set('');
    try {
      const res = await fetch(`${environment.apiUrl}/manejo-hato/entregar`, {
        method: 'POST', headers: this.headers(),
        body: JSON.stringify({ reses: this.reses.map(r => r.id_res), id_finca_destino: this.destino(), medio: this.medio(), fecha: this.fecha(), notas: this.notas() })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo entregar.');
      avisar(data.message, 'exito', 6000);
      this.actualizado.emit(data.message);
      this.cerrar.emit();
    } catch (e: any) {
      this.error.set(e.message || 'Error de conexión.');
    } finally {
      this.guardando.set(false);
    }
  }
}
