import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { IaBotonComponent } from '../../core/ia/ia-boton.component';
import { IaService } from '../../core/ia/ia.service';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { MontoDirective } from '../../core/directives/monto.directive';
import { avisar, confirmar } from '../../core/avisos/avisos';

type Modalidad = 'cabeza_mes' | 'cabeza_dia' | 'hectarea_mes' | 'fijo_mes';
type Pestana = 'cobrar' | 'cobros' | 'tarifas';

interface PotreroTarifa { id_potrero: number; nombre: string; pasto: string | null; hectareas: number; precio_alquiler: number | null; }
interface FincaTarifa {
  id_finca: number; nombre_finca: string; activo: boolean | null; modalidad: Modalidad | null; precio: number | null;
  notas: string | null; ha_pasto: number; potreros: PotreroTarifa[];
}
interface ResCobro { id_res: number; arete: string | null; nombre: string | null; dias: number; monto: number; potreros: string | null; }
interface Pendiente {
  id_finca: number; nombre_finca: string; modalidad: Modalidad; precio: number; id_arrendatario: number; nombre_arrendatario: string;
  desde: string; hasta: string; total_reses: number; dias_res: number; total: number; reses: ResCobro[];
}
interface Cobro {
  id_cobro: number; id_finca: number; nombre_finca: string; nombre_arrendador: string; nombre_arrendatario: string;
  desde: string; hasta: string; modalidad: Modalidad; precio: number; total_reses: number; dias_res: number; total: number;
  detalle: ResCobro[]; estado: 'pendiente' | 'pagado' | 'anulado'; notas: string | null; motivo_anulacion: string | null;
  creado_en: string; pagado_en: string | null; rol: 'cobro' | 'pago';
}

/**
 * Alquiler de pasto: el dueño de una finca define cómo cobra (por cabeza al mes,
 * por cabeza al día, por hectárea al mes o monto fijo) y un precio por potrero
 * si quiere; luego genera los cobros por los días que las reses de otros
 * asociados pastaron en su finca. Quien paga ve sus cobros aquí y el gasto
 * aparece en cada res. Solo datos propios.
 */
@Component({
  selector: 'app-alquiler-pasto',
  standalone: true,
  imports: [CommonModule, FormsModule, MontoDirective, IaBotonComponent],
  templateUrl: './alquiler-pasto.component.html',
  styleUrls: ['./alquiler-pasto.component.scss']
})
export class AlquilerPastoComponent implements OnInit {
  readonly modalidades: { v: Modalidad; t: string; d: string; u: string }[] = [
    { v: 'cabeza_mes', t: 'Por cabeza al mes', d: 'Cada res paga el precio por mes (se prorratea por días: mes = 30 días).', u: 'por res al mes' },
    { v: 'cabeza_dia', t: 'Por cabeza al día', d: 'Cada res paga el precio por cada día que estuvo.', u: 'por res al día' },
    { v: 'hectarea_mes', t: 'Por hectárea al mes', d: 'Se cobran las hectáreas del potrero ocupado, repartidas entre las reses que estaban ese día.', u: 'por hectárea al mes' },
    { v: 'fijo_mes', t: 'Monto fijo al mes', d: 'Un monto por toda la finca, repartido entre las reses de terceros por los días que estuvieron.', u: 'al mes por la finca' }
  ];

  hoy = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  pestana = signal<Pestana>('cobros');
  cargando = signal(false);
  error = signal('');
  ocupado = signal(false);

  fincas = signal<FincaTarifa[]>([]);
  /** Finca elegida en las pastillas de «Tarifas de mis fincas» (por defecto, la primera). */
  fincaSel = signal<number | null>(null);
  readonly fincaActual = computed<FincaTarifa | null>(() => this.fincas().find(f => f.id_finca === this.fincaSel()) || this.fincas()[0] || null);
  hasta = signal(this.hoy);
  pendientes = signal<Pendiente[]>([]);
  sinTarifa = signal<{ nombre_finca: string; reses: number }[]>([]);
  cobros = signal<Cobro[]>([]);
  abierto = signal<string | null>(null);

  // Filtros por columna de la tabla de cobros
  fRol = signal('');
  fFinca = signal('');
  fPersona = signal('');
  fEstado = signal('');
  fNumero = signal('');
  fPeriodo = signal('');

  readonly tengoFincas = computed(() => this.fincas().length > 0);

  readonly cobrosFiltrados = computed(() => {
    const persona = this.fPersona().trim().toLowerCase();
    const numero = this.fNumero().trim();
    const periodo = this.fPeriodo().trim();
    return this.cobros().filter(c =>
      (!numero || String(c.id_cobro).includes(numero)) &&
      (!periodo || `${this.fecha(c.desde)} al ${this.fecha(c.hasta)}`.includes(periodo)) &&
      (!this.fRol() || c.rol === this.fRol()) &&
      (!this.fFinca() || c.nombre_finca === this.fFinca()) &&
      (!this.fEstado() || c.estado === this.fEstado()) &&
      (!persona || this.contraparte(c).toLowerCase().includes(persona)));
  });
  readonly fincasCobros = computed(() => [...new Set(this.cobros().map(c => c.nombre_finca))].sort());
  readonly hayFiltros = computed(() => !!(this.fRol() || this.fFinca() || this.fPersona() || this.fEstado() || this.fNumero() || this.fPeriodo()));

  readonly kpis = computed(() => {
    const k = { porCobrar: 0, cobrado: 0, porPagar: 0, pagado: 0, pendienteGenerar: 0 };
    for (const c of this.cobros()) {
      if (c.estado === 'anulado') continue;
      if (c.rol === 'cobro') c.estado === 'pagado' ? (k.cobrado += c.total) : (k.porCobrar += c.total);
      else c.estado === 'pagado' ? (k.pagado += c.total) : (k.porPagar += c.total);
    }
    k.pendienteGenerar = this.pendientes().reduce((s, p) => s + p.total, 0);
    return k;
  });

  private readonly ia = inject(IaService);
  /** Cobros, pagos y días sin cobrar, sin nombres de personas, para que la IA los explique. */
  explicarIA = () => {
    const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
    const k = this.kpis();
    return this.ia.resumen('alquiler', {
      hasta: this.hasta(),
      totales_balboas: { sin_cobrar_todavia: r2(k.pendienteGenerar), cobrado_sin_pagar_le_deben: r2(k.porCobrar), recibido: r2(k.cobrado), usted_debe: r2(k.porPagar), usted_pago: r2(k.pagado) },
      por_cobrar: this.pendientes().map(p => ({ finca: p.nombre_finca, forma: this.modalidad(p.modalidad).t, desde: p.desde, hasta: p.hasta, reses: p.total_reses, dias_res: p.dias_res, total: r2(p.total) })),
      cobros: this.cobros().slice(0, 40).map(c => ({ tipo: c.rol === 'cobro' ? 'yo cobro' : 'yo pago', finca: c.nombre_finca, desde: c.desde, hasta: c.hasta, reses: c.total_reses, total: r2(c.total), estado: c.estado })),
      tarifas: this.fincas().map(f => ({ finca: f.nombre_finca, cobra: f.activo !== false && !!f.precio, forma: f.modalidad ? this.modalidad(f.modalidad).t : null, precio: f.precio }))
    });
  };

  async ngOnInit(): Promise<void> {
    await this.cargar();
    if (this.tengoFincas() && this.pendientes().length) this.pestana.set('cobrar');
  }

  private headers(): Record<string, string> {
    const token = localStorage.getItem('agro_session_token');
    return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  }

  private async pedir<T>(ruta: string, opciones: RequestInit = {}): Promise<T> {
    const res = await fetch(`${environment.apiUrl}/alquiler${ruta}`, { headers: this.headers(), cache: 'no-store', ...opciones });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.message || 'No se pudo completar la operación.');
    return data as T;
  }

  async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set('');
    try {
      const [fincas, cobros] = await Promise.all([
        this.pedir<FincaTarifa[]>('/tarifas'),
        this.pedir<Cobro[]>('/cobros')
      ]);
      this.fincas.set(fincas.map(f => ({ ...f, potreros: f.potreros.map(p => ({ ...p })) })));
      this.cobros.set(cobros);
      if (fincas.length) await this.cargarPendientes();
      else if (this.pestana() !== 'cobros') this.pestana.set('cobros');
    } catch (e: any) {
      this.error.set(e.message);
    } finally {
      this.cargando.set(false);
    }
  }

  async cargarPendientes(): Promise<void> {
    try {
      const r = await this.pedir<{ filas: Pendiente[]; sin_tarifa: { nombre_finca: string; reses: number }[] }>(`/pendientes?hasta=${this.hasta()}`);
      this.pendientes.set(r.filas);
      this.sinTarifa.set(r.sin_tarifa);
    } catch (e: any) {
      this.error.set(e.message);
    }
  }

  cambiarHasta(v: string): void {
    if (!v || v > this.hoy) return;
    this.hasta.set(v);
    void this.cargarPendientes();
  }

  async generar(p: Pendiente): Promise<void> {
    const ok = await confirmar(
      `¿Generar el cobro a ${p.nombre_arrendatario} por ${p.nombre_finca} del ${this.fecha(p.desde)} al ${this.fecha(p.hasta)}? ` +
      `Total B/. ${this.dinero(p.total)}. El gasto se cargará a sus ${p.total_reses} res(es) y se le avisará.`,
      { aceptar: 'Generar cobro' }
    );
    if (!ok) return;
    this.ocupado.set(true);
    try {
      const r = await this.pedir<{ message: string }>('/cobros', {
        method: 'POST', body: JSON.stringify({ id_finca: p.id_finca, id_arrendatario: p.id_arrendatario, hasta: p.hasta })
      });
      avisar(r.message, 'exito');
      await this.cargar();
    } catch (e: any) {
      avisar(e.message, 'error');
    } finally {
      this.ocupado.set(false);
    }
  }

  async marcarPagado(c: Cobro, pagado: boolean): Promise<void> {
    this.ocupado.set(true);
    try {
      const r = await this.pedir<{ message: string }>(`/cobros/${c.id_cobro}/pagado`, { method: 'POST', body: JSON.stringify({ pagado }) });
      avisar(r.message, 'exito');
      await this.cargar();
    } catch (e: any) {
      avisar(e.message, 'error');
    } finally {
      this.ocupado.set(false);
    }
  }

  async anular(c: Cobro): Promise<void> {
    const ok = await confirmar(`¿Anular el cobro #${c.id_cobro} a ${c.nombre_arrendatario}? Se quitará el gasto de sus reses y esos días se podrán volver a cobrar.`,
      { aceptar: 'Anular', peligro: true });
    if (!ok) return;
    this.ocupado.set(true);
    try {
      const r = await this.pedir<{ message: string }>(`/cobros/${c.id_cobro}/anular`, { method: 'POST', body: JSON.stringify({}) });
      avisar(r.message, 'exito');
      await this.cargar();
    } catch (e: any) {
      avisar(e.message, 'error');
    } finally {
      this.ocupado.set(false);
    }
  }

  // ---------- Tarifas ----------
  cambiarFinca(f: FincaTarifa, campo: 'activo' | 'modalidad' | 'precio' | 'notas', valor: any): void {
    this.fincas.update(lista => lista.map(x => x.id_finca === f.id_finca ? { ...x, [campo]: valor } : x));
  }

  cambiarPotrero(f: FincaTarifa, p: PotreroTarifa, valor: number | null): void {
    this.fincas.update(lista => lista.map(x => x.id_finca !== f.id_finca ? x : {
      ...x, potreros: x.potreros.map(y => y.id_potrero === p.id_potrero ? { ...y, precio_alquiler: valor } : y)
    }));
  }

  async guardarTarifa(f: FincaTarifa): Promise<void> {
    if (!f.modalidad) { avisar('Elija la forma de cobro.', 'error'); return; }
    if (f.precio == null) { avisar('Indique el precio.', 'error'); return; }
    this.ocupado.set(true);
    try {
      const r = await this.pedir<{ message: string }>(`/tarifas/${f.id_finca}`, {
        method: 'PUT',
        body: JSON.stringify({
          activo: f.activo !== false, modalidad: f.modalidad, precio: f.precio, notas: f.notas,
          potreros: f.potreros.map(p => ({ id_potrero: p.id_potrero, precio: f.modalidad === 'fijo_mes' ? null : p.precio_alquiler }))
        })
      });
      avisar(r.message, 'exito');
      await this.cargar();
    } catch (e: any) {
      avisar(e.message, 'error');
    } finally {
      this.ocupado.set(false);
    }
  }

  // ---------- Ayudas de vista ----------
  modalidad(v: Modalidad | null): { t: string; d: string; u: string } {
    return this.modalidades.find(m => m.v === v) || { t: '—', d: '', u: '' };
  }
  contraparte(c: Cobro): string { return c.rol === 'cobro' ? c.nombre_arrendatario : c.nombre_arrendador; }
  alternar(clave: string): void { this.abierto.set(this.abierto() === clave ? null : clave); }
  limpiarFiltros(): void { this.fRol.set(''); this.fFinca.set(''); this.fPersona.set(''); this.fEstado.set(''); this.fNumero.set(''); this.fPeriodo.set(''); }
  dinero(n: number | null | undefined): string {
    return (Number(n) || 0).toLocaleString('es-PA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  fecha(iso: string): string {
    const [a, m, d] = String(iso).slice(0, 10).split('-');
    return `${d}/${m}/${a}`;
  }
  res(r: ResCobro): string { return r.arete || r.nombre || `#${r.id_res}`; }
  // trackBy: los campos no se vuelven a crear (ni pierden el foco) al escribir
  porFinca = (_: number, f: FincaTarifa) => f.id_finca;
  porPotrero = (_: number, p: PotreroTarifa) => p.id_potrero;
  porPendiente = (_: number, p: Pendiente) => p.id_finca + '-' + p.id_arrendatario;
  porCobro = (_: number, c: Cobro) => c.id_cobro;
}
