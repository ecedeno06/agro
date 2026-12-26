import { Component, EventEmitter, HostListener, Input, OnInit, Output, computed, inject, signal } from '@angular/core';
import { TiposGastoService } from '../../core/tipos-gasto/tipos-gasto.service';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { MontoDirective } from '../../core/directives/monto.directive';
import { avisar, confirmar } from '../../core/avisos/avisos';

export interface ResGasto {
  id_res: number;
  arete?: string | null;
  nombre?: string | null;
  peso_actual?: number | null;
  nombre_finca?: string | null;
}
type Metodo = 'iguales' | 'peso' | 'ua';
type Vista = 'nuevo' | 'lista';

interface FilaReparto { id_res: number; arete: string | null; nombre: string | null; nombre_finca: string | null; peso: number | null; factor: number; monto: number; cantidad: number | null; }
interface Compra {
  id_compra: number; fecha: string; tipo: string; descripcion: string | null; cantidad: number | null; unidad: string | null;
  monto_total: number; proveedor: string | null; notas: string | null; metodo: Metodo; total_reses: number; origen: string;
  dias_retiro_leche?: number | null;
  estado: 'activa' | 'anulada'; motivo_anulacion: string | null; nombre_creador: string | null;
  partes?: { id_res: number; arete: string | null; nombre: string | null; nombre_finca: string | null; peso_actual: number | null; monto: number; cantidad: number | null; unidad: string | null }[];
}

/**
 * Gasto compartido: una compra (alimento, vacunas, transporte...) que se reparte
 * entre las reses seleccionadas en partes iguales, por peso o por unidad animal.
 * También lista las compras registradas y permite anularlas completas.
 */
@Component({
  selector: 'app-gasto-compartido',
  standalone: true,
  imports: [CommonModule, FormsModule, MontoDirective],
  templateUrl: './gasto-compartido.component.html',
  styleUrls: ['./gasto-compartido.component.scss']
})
export class GastoCompartidoComponent implements OnInit {
  @Input() reses: ResGasto[] = [];
  @Input() vistaInicial: Vista = 'nuevo';
  @Output() cerrar = new EventEmitter<void>();
  /** Se registró o anuló una compra (recargar la tabla de reses). */
  @Output() actualizado = new EventEmitter<void>();

  /** Tipos de gasto del catálogo (Configuración › Tipos de gasto). El alquiler de pasto lo anota su propia pantalla. */
  private readonly catalogoGastos = inject(TiposGastoService);
  readonly tipos = computed(() => this.catalogoGastos.activos('res')
    .filter(t => t.codigo !== 'alquiler')
    .map(t => ({ v: t.codigo, t: t.nombre, i: t.icono || '📦' })));
  readonly metodos: { v: Metodo; t: string; d: string }[] = [
    { v: 'iguales', t: 'Partes iguales', d: 'Misma parte por cabeza (vacunas, transporte).' },
    { v: 'peso', t: 'Por peso', d: 'Según el peso registrado: el animal grande paga más. Todas deben tener peso.' },
    { v: 'ua', t: 'Por unidad animal', d: 'Como por peso, pero las reses sin peso cuentan como 350 kg.' }
  ];

  vista = signal<Vista>('nuevo');

  /** Filtros de la lista de compras. */
  readonly grupos = [
    { v: 'todos', t: 'Todos' }, { v: 'alimento', t: '🌾 Alimento' }, { v: 'salud', t: '💉 Salud' },
    { v: 'transporte', t: '🚚 Transporte' }, { v: 'otro', t: '📦 Otro' }
  ];
  grupo = signal('todos');
  busqueda = signal('');

  private grupoDe(c: { tipo: string; origen: string }): string {
    if (c.tipo === 'transporte' || c.origen === 'traslado') return 'transporte';
    const g = this.catalogoGastos.tipo('res', c.tipo).grupo;
    return g === 'alimento' || g === 'salud' || g === 'transporte' ? g : 'otro';
  }
  hoy = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

  // Formulario
  tipo = signal('alimento');
  descripcion = signal('');
  proveedor = signal('');
  cantidad = signal<number | null>(null);
  unidad = signal('kg');
  monto = signal<number | null>(null);
  fecha = signal(this.hoy);
  notas = signal('');
  metodo = signal<Metodo>('peso');
  /** Días en que la leche de las vacas no se vende (lechería L8; solo gastos de salud). */
  diasRetiro = signal<number | null>(null);
  esSalud(): boolean { return !!this.tipo() && this.catalogoGastos.tipo('res', this.tipo()).grupo === 'salud'; }

  // Vista previa
  reparto = signal<FilaReparto[]>([]);
  errorReparto = signal('');
  calculando = signal(false);
  guardando = signal(false);
  private temporizador: ReturnType<typeof setTimeout> | null = null;

  // Lista de compras
  compras = signal<Compra[]>([]);
  cargandoLista = signal(false);
  abierta = signal<Compra | null>(null);
  error = signal('');

  comprasFiltradas = computed(() => {
    const g = this.grupo();
    const q = this.busqueda().trim().toLowerCase();
    return this.compras().filter(c =>
      (g === 'todos' || this.grupoDe(c) === g) &&
      (!q || [c.descripcion, c.proveedor, this.tipoInfo(c.tipo).t, '#' + c.id_compra, String(c.id_compra)]
        .some(v => (v || '').toLowerCase().includes(q))));
  });

  /** Indicadores de la lista (solo compras activas). */
  kpi = computed(() => {
    const activas = this.compras().filter(c => c.estado === 'activa');
    const suma = (l: Compra[]) => l.reduce((s, c) => s + (Number(c.monto_total) || 0), 0);
    const tr = activas.filter(c => this.grupoDe(c) === 'transporte');
    const sa = activas.filter(c => this.grupoDe(c) === 'salud');
    const ultima = activas.map(c => c.fecha).sort().at(-1) || null;
    return { total: suma(activas), compras: activas.length, transporte: suma(tr), nTransporte: tr.length, salud: suma(sa), nSalud: sa.length, ultima };
  });

  sinPeso = computed(() => this.reses.filter(r => !(Number(r.peso_actual) > 0)).length);
  totalReparto = computed(() => this.reparto().reduce((s, f) => s + f.monto, 0));
  totalCantidad = computed(() => this.reparto().reduce((s, f) => s + (f.cantidad || 0), 0));

  ngOnInit(): void {
    this.vista.set(this.reses.length ? this.vistaInicial : 'lista');
    // Alimento y suplemento se reparten por peso; si hay reses sin peso, por unidad animal
    this.ajustarMetodoPorTipo();
    if (this.vista() === 'lista') this.cargarLista();
    else this.recalcular();
    // Si el tipo de arranque se desactivó en el catálogo, se elige el primero activo
    this.catalogoGastos.cargar().then(() => {
      const lista = this.tipos();
      if (lista.length && !lista.some(t => t.v === this.tipo())) this.cambiarTipo(lista[0].v);
    });
  }

  @HostListener('document:keydown.escape')
  alEscape(): void {
    if (!this.guardando()) this.cerrar.emit();
  }

  private headers(): Record<string, string> {
    const token = localStorage.getItem('agro_session_token');
    return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  }

  cambiarVista(v: Vista): void {
    this.vista.set(v);
    this.error.set('');
    if (v === 'lista') this.cargarLista();
  }

  identificador(r: { arete?: string | null; nombre?: string | null; id_res: number }): string {
    return r.arete || r.nombre || `#${r.id_res}`;
  }

  tipoInfo(v: string) {
    const t = this.catalogoGastos.tipo('res', v);
    return { v, t: t.nombre, i: t.icono || '📦' };
  }

  metodoTexto(v: string): string {
    return this.metodos.find(m => m.v === v)?.t || v;
  }

  private ajustarMetodoPorTipo(): void {
    // Sugerencia del catálogo: por peso (o por unidad animal si hay reses sin peso), o partes iguales
    const sug = this.catalogoGastos.tipo('res', this.tipo()).reparto_sugerido;
    this.metodo.set(sug === 'peso' || sug === 'ua' ? (sug === 'ua' || this.sinPeso() ? 'ua' : 'peso') : 'iguales');
  }

  cambiarTipo(v: string): void {
    this.tipo.set(v);
    this.unidad.set(this.catalogoGastos.tipo('res', v).unidad_sugerida || '');
    this.ajustarMetodoPorTipo();
    this.recalcular();
  }

  cambiar(campo: 'monto' | 'cantidad' | 'metodo', valor: any): void {
    if (campo === 'monto') this.monto.set(valor);
    if (campo === 'cantidad') this.cantidad.set(valor === '' || valor == null ? null : Number(valor));
    if (campo === 'metodo') this.metodo.set(valor);
    this.recalcular();
  }

  /** Pide al servidor el reparto (mismo cálculo que al guardar), con una pequeña espera. */
  recalcular(): void {
    if (this.temporizador) clearTimeout(this.temporizador);
    this.temporizador = setTimeout(() => this.previsualizar(), 250);
  }

  private async previsualizar(): Promise<void> {
    if (!this.reses.length) return;
    this.calculando.set(true);
    try {
      const res = await fetch(`${environment.apiUrl}/gastos-compartidos/previsualizar`, {
        method: 'POST', headers: this.headers(),
        body: JSON.stringify({ reses: this.reses.map(r => r.id_res), monto_total: this.monto() || 0, cantidad: this.cantidad(), metodo: this.metodo() })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        this.errorReparto.set(data?.message || 'No se pudo calcular el reparto.');
        this.reparto.set([]);
        return;
      }
      this.errorReparto.set('');
      this.reparto.set(data.filas || []);
    } catch {
      this.errorReparto.set('Error de conexión al calcular el reparto.');
    } finally {
      this.calculando.set(false);
    }
  }

  async guardar(): Promise<void> {
    if (!(Number(this.monto()) > 0)) { this.error.set('Indique el costo total.'); return; }
    if (this.errorReparto()) { this.error.set(this.errorReparto()); return; }
    const ok = await confirmar(
      `Se registrará ${this.tipoInfo(this.tipo()).t.toLowerCase()} por B/. ${Number(this.monto()).toFixed(2)} repartido ${this.metodoTexto(this.metodo()).toLowerCase()} entre ${this.reses.length} res(es).`,
      { titulo: 'Registrar gasto compartido', aceptar: 'Registrar' }
    );
    if (!ok) return;
    this.guardando.set(true);
    this.error.set('');
    try {
      const res = await fetch(`${environment.apiUrl}/gastos-compartidos`, {
        method: 'POST', headers: this.headers(),
        body: JSON.stringify({
          reses: this.reses.map(r => r.id_res), fecha: this.fecha(), tipo: this.tipo(), descripcion: this.descripcion(),
          cantidad: this.cantidad(), unidad: this.unidad(), monto_total: this.monto(), proveedor: this.proveedor(),
          notas: this.notas(), metodo: this.metodo(), dias_retiro_leche: this.esSalud() ? this.diasRetiro() : null
        })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo registrar.');
      avisar(`${data?.message || 'Gasto registrado.'} Compra #${data?.id_compra}.`, 'exito', 6000);
      this.actualizado.emit();
      this.cerrar.emit();
    } catch (e: any) {
      this.error.set(e.message || 'Error de conexión.');
    } finally {
      this.guardando.set(false);
    }
  }

  async cargarLista(): Promise<void> {
    this.cargandoLista.set(true);
    try {
      const res = await fetch(`${environment.apiUrl}/gastos-compartidos`, { headers: this.headers(), cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo cargar la lista.');
      this.compras.set(Array.isArray(data) ? data : []);
      // Abre la primera compra para que el detalle no quede vacío
      const actual = this.abierta()?.id_compra;
      const sigue = actual && this.compras().find(c => c.id_compra === actual);
      const primera = sigue || this.compras()[0];
      if (primera) await this.abrirCompra(primera, true);
      else this.abierta.set(null);
    } catch (e: any) {
      this.error.set(e.message || 'Error de conexión.');
    } finally {
      this.cargandoLista.set(false);
    }
  }

  /** Muestra el detalle de una compra en la tarjeta de la derecha. */
  async abrirCompra(c: Compra, forzar = false): Promise<void> {
    if (!forzar && this.abierta()?.id_compra === c.id_compra) return;
    try {
      const res = await fetch(`${environment.apiUrl}/gastos-compartidos/${c.id_compra}`, { headers: this.headers(), cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo cargar la compra.');
      this.abierta.set(data);
    } catch (e: any) {
      avisar(e.message || 'Error de conexión.', 'error');
    }
  }

  async verCompra(c: Compra): Promise<void> {
    if (this.abierta()?.id_compra === c.id_compra) { this.abierta.set(null); return; }
    try {
      const res = await fetch(`${environment.apiUrl}/gastos-compartidos/${c.id_compra}`, { headers: this.headers(), cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo cargar la compra.');
      this.abierta.set(data);
    } catch (e: any) {
      avisar(e.message || 'Error de conexión.', 'error');
    }
  }

  async anular(c: Compra): Promise<void> {
    const ok = await confirmar(
      `¿Anular la compra #${c.id_compra} (B/. ${c.monto_total.toFixed(2)})? Se quitará el gasto de sus ${c.total_reses} res(es).` +
      (c.origen === 'traslado' ? ' El traslado quedará sin costo y podrá registrarlo de nuevo.' : ''),
      { titulo: 'Anular compra', aceptar: 'Anular compra', peligro: true }
    );
    if (!ok) return;
    try {
      const res = await fetch(`${environment.apiUrl}/gastos-compartidos/${c.id_compra}/anular`, {
        method: 'POST', headers: this.headers(), body: JSON.stringify({})
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo anular.');
      avisar(data?.message || 'Compra anulada.', 'exito');
      this.abierta.set(null);
      await this.cargarLista();
      this.actualizado.emit();
    } catch (e: any) {
      avisar(e.message || 'Error de conexión.', 'error');
    }
  }
}
