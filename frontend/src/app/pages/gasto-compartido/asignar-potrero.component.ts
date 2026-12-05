import { Component, EventEmitter, HostListener, Input, OnInit, Output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { environment } from '../../../environments/environment';
import { avisar } from '../../core/avisos/avisos';

interface PotreroOpcion { id_potrero: number; nombre: string; pasto: string; hectareas: number; color: string | null; }

/**
 * Asigna (o quita) el potrero a varias reses de una misma finca.
 * Los potreros se definen en Mis Fincas → Pastos y Agua.
 */
@Component({
  selector: 'app-asignar-potrero',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="drawer-overlay" (click)="!guardando() && cerrar.emit()">
      <section class="drawer-panel ap-panel" (click)="$event.stopPropagation()">
        <div class="drawer-header">
          <div>
            <h2>🌿 Asignar potrero</h2>
            <p class="ap-sub">{{ reses.length }} res(es) en <strong>{{ nombreFinca }}</strong></p>
          </div>
          <button type="button" class="drawer-close" (click)="cerrar.emit()" [disabled]="guardando()" title="Cerrar (Esc)">&times;</button>
        </div>

        <p class="ap-sub" *ngIf="cargando()">Cargando potreros…</p>
        <div class="alert danger" *ngIf="error()">{{ error() }}</div>
        <p class="ap-sub" *ngIf="!cargando() && !potreros().length && !error()">
          Esta finca no tiene potreros. Créelos en Mis Fincas → la finca → pestaña Pastos y Agua.
        </p>

        <div class="ap-lista">
          <button type="button" *ngFor="let p of potreros()" class="ap-opcion" [class.active]="elegido() === p.id_potrero"
                  (click)="elegido.set(p.id_potrero)">
            <i [style.background]="p.color || '#16a34a'"></i>
            <strong>{{ p.nombre }}</strong>
            <small>{{ p.pasto }} · {{ p.hectareas }} ha</small>
          </button>
          <button type="button" class="ap-opcion ap-ninguno" *ngIf="potreros().length" [class.active]="elegido() === 0" (click)="elegido.set(0)">
            <strong>Sin potrero</strong>
            <small>Quitar el potrero asignado</small>
          </button>
        </div>

        <div class="ap-acciones">
          <button type="button" class="ui-btn-brand" (click)="guardar()" [disabled]="guardando() || elegido() == null">
            {{ guardando() ? 'Guardando…' : 'Asignar' }}
          </button>
          <button type="button" class="ap-cancelar" (click)="cerrar.emit()" [disabled]="guardando()">Cancelar</button>
        </div>
      </section>
    </div>
  `,
  styles: [`
    :host { display: contents; }
    .ap-panel { width: min(560px, 100vw); max-width: 100vw; }
    .ap-sub { margin: 0.25rem 0 0.75rem; font-size: 0.8rem; color: var(--text-muted); }
    .ap-lista { display: grid; grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr)); gap: 0.5rem; margin-bottom: 1rem; }
    .ap-opcion {
      display: grid; grid-template-columns: auto 1fr; column-gap: 0.45rem; align-items: center; text-align: left;
      padding: 0.6rem 0.7rem; border-radius: 0.65rem; cursor: pointer;
      border: 1px solid var(--border-color); background: var(--surface-raised); color: var(--text-main);
      i { grid-row: span 2; width: 0.9rem; height: 0.9rem; border-radius: 50%; box-shadow: inset 0 0 0 1px rgba(0,0,0,.3); }
      strong { font-size: 0.85rem; } small { font-size: 0.72rem; color: var(--text-muted); }
      &.active { border: 2px solid var(--brand-600); background: var(--brand-50); }
    }
    .ap-ninguno { grid-template-columns: 1fr; }
    .ap-acciones { display: flex; gap: 0.5rem; }
    .ap-cancelar { padding: 0.55rem 1rem; border-radius: 0.6rem; border: 1px solid var(--border-color); background: transparent; color: var(--text-muted); font-weight: 600; cursor: pointer; }
    .ui-btn-brand:disabled { opacity: 0.5; cursor: not-allowed; }
  `]
})
export class AsignarPotreroComponent implements OnInit {
  @Input() reses: { id_res: number; id_potrero?: number | null }[] = [];
  @Input() idFinca!: number;
  @Input() nombreFinca = '';
  @Output() cerrar = new EventEmitter<void>();
  @Output() actualizado = new EventEmitter<void>();

  potreros = signal<PotreroOpcion[]>([]);
  /** id del potrero elegido; 0 = sin potrero. */
  elegido = signal<number | null>(null);
  cargando = signal(false);
  guardando = signal(false);
  error = signal('');

  ngOnInit(): void {
    const actuales = new Set(this.reses.map(r => r.id_potrero || 0));
    if (actuales.size === 1) this.elegido.set([...actuales][0]);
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
      const res = await fetch(`${environment.apiUrl}/manejo-hato/fincas/${this.idFinca}`, { headers: this.headers(), cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudieron cargar los potreros.');
      this.potreros.set((data.potreros || []).map((p: any) => ({
        id_potrero: Number(p.id_potrero), nombre: p.nombre, pasto: p.pasto, hectareas: Number(p.hectareas), color: p.color
      })));
    } catch (e: any) {
      this.error.set(e.message || 'Error de conexión.');
    } finally {
      this.cargando.set(false);
    }
  }

  async guardar(): Promise<void> {
    const id = this.elegido();
    if (id == null) return;
    this.guardando.set(true);
    this.error.set('');
    try {
      const res = await fetch(`${environment.apiUrl}/reses/potrero`, {
        method: 'PUT', headers: this.headers(),
        body: JSON.stringify({ reses: this.reses.map(r => r.id_res), id_potrero: id || null })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo asignar el potrero.');
      avisar(data?.message || 'Potrero asignado.', 'exito');
      this.actualizado.emit();
      this.cerrar.emit();
    } catch (e: any) {
      this.error.set(e.message || 'Error de conexión.');
    } finally {
      this.guardando.set(false);
    }
  }
}
