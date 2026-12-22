import { Component, EventEmitter, HostListener, Input, OnInit, Output, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { MontoDirective } from '../../core/directives/monto.directive';
import { avisar, confirmar } from '../../core/avisos/avisos';
import { DatosVenta, adjuntarComprobanteVenta, verComprobanteVenta, numeroVenta } from '../../core/pdf/comprobante-venta-pdf';
import { PrecioRecomendadoComponent, UnidadPrecio } from '../../core/ventas/precio-recomendado.component';
import { precioMinimo } from '../../core/ventas/margen-venta';

export interface ResVenta {
  id_res: number;
  arete?: string | null;
  nombre?: string | null;
  peso_actual?: number | null;
  nombre_finca?: string | null;
  precio_compra?: number | null;
}
interface Item { id_res: number; peso: number | null; precio: number | null; }
interface Gasto { concepto: string; monto: number | null; }
interface FilaCalc {
  id_res: number; arete: string | null; nombre: string | null; nombre_finca: string | null; peso: number | null;
  precio: number; gasto: number; neto: number;
  /** Costo de la res: precio de compra (si fue comprada) + gastos registrados (alimento, vacunas...). */
  precio_compra: number | null; gastos_previos: number; costo: number; ganancia: number;
}
interface Calculo { filas: FilaCalc[]; bruto: number; totalGastos: number; neto: number; totalKg: number; totalCosto: number; ganancia: number; }
type ResVendida = DatosVenta['reses'][number] & { precio_compra?: number | null; gastos_previos?: number | null };
interface VentaLista extends Omit<DatosVenta, 'reses'> { soy_comprador: boolean; reses?: ResVendida[]; }

/**
 * Venta de reses: por kg en pie o por cabeza; a un comprador externo (las reses
 * quedan "vendidas") o a un asociado (las reses pasan a ser suyas). Contado o crédito.
 */
@Component({
  selector: 'app-venta-reses',
  standalone: true,
  imports: [CommonModule, FormsModule, MontoDirective, PrecioRecomendadoComponent],
  templateUrl: './venta-reses.component.html',
  styleUrls: ['./venta-reses.component.scss']
})
export class VentaResesComponent implements OnInit {
  @Input() reses: ResVenta[] = [];
  @Input() vistaInicial: 'nueva' | 'lista' = 'nueva';
  @Output() cerrar = new EventEmitter<void>();
  @Output() actualizado = new EventEmitter<void>();

  readonly numeroVenta = numeroVenta;
  readonly conceptosRapidos = ['Transporte', 'Comisión de subasta', 'Guía de movilización', 'Impuesto / tasa', 'Pesaje'];
  hoy = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

  vista = signal<'nueva' | 'lista'>('nueva');
  error = signal('');

  // Comprador
  compradorTipo = signal<'externo' | 'asociado'>('externo');
  compradores = signal<{ id_usuario: number; nombre: string }[]>([]);
  idComprador = signal<number | null>(null);
  compradorNombre = signal('');
  compradorDocumento = signal('');
  compradorTelefono = signal('');

  // Venta
  fecha = signal(this.hoy);
  modalidad = signal<'kg' | 'cabeza'>('kg');
  precioKg = signal<number | null>(null);
  precioCabeza = signal<number | null>(null);
  items = signal<Item[]>([]);
  gastos = signal<Gasto[]>([]);
  formaPago = signal<'contado' | 'credito'>('contado');
  vence = signal('');
  guia = signal('');
  notas = signal('');

  calculo = signal<Calculo | null>(null);
  /** Margen deseado de esta venta (arranca con el de «Mi perfil»). */
  margenVenta = signal<number | null>(null);
  /** Ya hay precio: el cálculo trae lo que se recibe (sin precio solo trae el costo). */
  conPrecio = computed(() => (this.calculo()?.bruto ?? 0) > 0);
  /** Precio mínimo de cada res para ganar el margen (su costo ÷ (1 − margen) + su parte de los gastos). */
  minimos = computed(() => {
    const c = this.calculo();
    const r = c ? precioMinimo(c.filas.map(f => f.costo), c.totalGastos, this.margenVenta() ?? 0) : null;
    return r?.renglones ?? [];
  });
  /** Formas de cobrar del precio recomendado: por kg (si todas tienen peso) y por cabeza (promedio). */
  unidadesPrecio = computed<UnidadPrecio[]>(() => {
    const c = this.calculo();
    if (!c) return [];
    const todasConPeso = c.filas.every(f => (f.peso ?? 0) > 0);
    return [
      { clave: 'kg', etiqueta: 'por kg', cantidad: todasConPeso ? c.totalKg : null, usar: this.modalidad() === 'kg' },
      { clave: 'cabeza', etiqueta: c.filas.length > 1 ? 'por res (promedio)' : 'por res', cantidad: c.filas.length, usar: this.modalidad() === 'cabeza' }
    ];
  });
  errorCalculo = signal('');
  calculando = signal(false);
  guardando = signal(false);
  private temporizador: ReturnType<typeof setTimeout> | null = null;

  // Lista
  ventas = signal<VentaLista[]>([]);
  cargandoLista = signal(false);
  abierta = signal<VentaLista | null>(null);

  ngOnInit(): void {
    this.items.set(this.reses.map(r => ({ id_res: r.id_res, peso: r.peso_actual ? Number(r.peso_actual) : null, precio: null })));
    this.vista.set(this.reses.length ? this.vistaInicial : 'lista');
    if (this.vista() === 'lista') this.cargarLista();
    else this.previsualizar();
  }

  @HostListener('document:keydown.escape')
  alEscape(): void {
    if (!this.guardando()) this.cerrar.emit();
  }

  private headers(): Record<string, string> {
    const token = localStorage.getItem('agro_session_token');
    return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  }

  cambiarVista(v: 'nueva' | 'lista'): void {
    this.vista.set(v);
    this.error.set('');
    if (v === 'lista') this.cargarLista();
  }

  identificador(r: { arete?: string | null; nombre?: string | null; id_res: number }): string {
    return r.arete || r.nombre || `#${r.id_res}`;
  }

  datosRes(id: number): ResVenta | undefined {
    return this.reses.find(r => r.id_res === id);
  }

  async cambiarTipoComprador(t: 'externo' | 'asociado'): Promise<void> {
    this.compradorTipo.set(t);
    if (t === 'asociado' && !this.compradores().length) {
      try {
        const res = await fetch(`${environment.apiUrl}/ventas/compradores`, { headers: this.headers(), cache: 'no-store' });
        const data = await res.json().catch(() => null);
        if (res.ok && Array.isArray(data)) this.compradores.set(data);
      } catch { /* sin lista */ }
    }
  }

  // --- Cálculo -------------------------------------------------------------

  /** Mantienen la misma fila en pantalla al escribir (si no, el campo pierde el cursor en cada tecla). */
  readonly porRes = (_: number, it: Item): number => it.id_res;
  readonly porPosicion = (i: number): number => i;

  editarItem(i: number, campo: 'peso' | 'precio', valor: any): void {
    this.items.set(this.items().map((x, j) => (j === i ? { ...x, [campo]: valor === '' || valor == null ? null : Number(valor) } : x)));
    this.recalcular();
  }

  aplicarPrecioCabezaATodas(): void {
    this.items.set(this.items().map(x => ({ ...x, precio: null })));
    this.recalcular();
  }

  agregarGasto(concepto = ''): void {
    this.gastos.set([...this.gastos(), { concepto, monto: null }]);
  }
  editarGasto(i: number, campo: 'concepto' | 'monto', valor: any): void {
    this.gastos.set(this.gastos().map((g, j) => (j === i ? { ...g, [campo]: valor } : g)));
    this.recalcular();
  }
  quitarGasto(i: number): void {
    this.gastos.set(this.gastos().filter((_, j) => j !== i));
    this.recalcular();
  }

  recalcular(): void {
    if (this.temporizador) clearTimeout(this.temporizador);
    this.temporizador = setTimeout(() => this.previsualizar(), 300);
  }

  private cuerpo(): any {
    return {
      items: this.items(),
      modalidad: this.modalidad(),
      precio_kg: this.precioKg(),
      precio_cabeza: this.precioCabeza(),
      gastos: this.gastos().filter(g => Number(g.monto) > 0)
    };
  }

  /** «Usar» del precio recomendado: lo pone como precio por kg o por cabeza. */
  usarPrecio(e: { clave: string; precio: number }): void {
    if (e.clave === 'kg') { this.precioKg.set(e.precio); this.recalcular(); }
    else { this.precioCabeza.set(e.precio); this.aplicarPrecioCabezaATodas(); }
  }

  /** Calcula aunque falte el precio: así se ve el costo y el precio recomendado desde el inicio. */
  private async previsualizar(): Promise<void> {
    if (!this.items().length) { this.calculo.set(null); this.errorCalculo.set(''); return; }
    this.calculando.set(true);
    try {
      const res = await fetch(`${environment.apiUrl}/ventas/previsualizar`, { method: 'POST', headers: this.headers(), body: JSON.stringify(this.cuerpo()) });
      const data = await res.json().catch(() => null);
      if (!res.ok) { this.errorCalculo.set(data?.message || 'No se pudo calcular.'); this.calculo.set(null); return; }
      this.errorCalculo.set('');
      this.calculo.set(data);
    } catch {
      this.errorCalculo.set('Error de conexión al calcular.');
    } finally {
      this.calculando.set(false);
    }
  }

  // --- Guardar -------------------------------------------------------------

  async guardar(): Promise<void> {
    const c = this.calculo();
    if (!c || !(c.bruto > 0)) { this.error.set(this.errorCalculo() || 'Complete el precio de la venta.'); return; }
    if (this.compradorTipo() === 'asociado' && !this.idComprador()) { this.error.set('Seleccione el asociado comprador.'); return; }
    if (this.compradorTipo() === 'externo' && !this.compradorNombre().trim()) { this.error.set('Indique el nombre del comprador.'); return; }
    if (this.formaPago() === 'credito' && !this.vence()) { this.error.set('Indique la fecha en que vence el crédito.'); return; }
    const comprador = this.compradorTipo() === 'asociado'
      ? this.compradores().find(x => x.id_usuario === this.idComprador())?.nombre
      : this.compradorNombre().trim();
    const ok = await confirmar(
      `Vender ${c.filas.length} res(es) a ${comprador} por B/. ${c.neto.toFixed(2)} neto (${this.formaPago() === 'credito' ? 'a crédito' : 'de contado'}).\n` +
      (this.compradorTipo() === 'asociado'
        ? 'Las reses pasarán a ser del comprador en el sistema.'
        : 'Las reses quedarán como vendidas (se dan de baja).'),
      { titulo: 'Confirmar venta', aceptar: 'Registrar venta' }
    );
    if (!ok) return;
    this.guardando.set(true);
    this.error.set('');
    try {
      const res = await fetch(`${environment.apiUrl}/ventas`, {
        method: 'POST', headers: this.headers(),
        body: JSON.stringify({
          ...this.cuerpo(),
          fecha: this.fecha(),
          comprador_tipo: this.compradorTipo(),
          id_comprador: this.idComprador(),
          comprador_nombre: this.compradorNombre(),
          comprador_documento: this.compradorDocumento(),
          comprador_telefono: this.compradorTelefono(),
          forma_pago: this.formaPago(),
          fecha_vencimiento: this.formaPago() === 'credito' ? this.vence() : null,
          guia_movilizacion: this.guia(),
          notas: this.notas()
        })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo registrar la venta.');
      // El comprobante queda adjunto a la venta (el comprador lo ve en Mis Compras)
      await adjuntarComprobanteVenta(environment.apiUrl, data.id_venta);
      this.actualizado.emit();
      if (await confirmar(`${data.message}\n¿Ver el comprobante de venta?`, { titulo: 'Venta registrada', aceptar: 'Ver comprobante' })) {
        await this.descargarComprobante(data.id_venta);
      }
      this.cerrar.emit();
    } catch (e: any) {
      this.error.set(e.message || 'Error de conexión.');
    } finally {
      this.guardando.set(false);
    }
  }

  // --- Lista ---------------------------------------------------------------

  async cargarLista(): Promise<void> {
    this.cargandoLista.set(true);
    try {
      const res = await fetch(`${environment.apiUrl}/ventas`, { headers: this.headers(), cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudieron cargar las ventas.');
      this.ventas.set(Array.isArray(data) ? data : []);
    } catch (e: any) {
      this.error.set(e.message || 'Error de conexión.');
    } finally {
      this.cargandoLista.set(false);
    }
  }

  private async leerVenta(id: number): Promise<VentaLista> {
    const res = await fetch(`${environment.apiUrl}/ventas/${id}`, { headers: this.headers(), cache: 'no-store' });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.message || 'No se pudo cargar la venta.');
    return data;
  }

  async verVenta(v: VentaLista): Promise<void> {
    if (this.abierta()?.id_venta === v.id_venta) { this.abierta.set(null); return; }
    try {
      this.abierta.set(await this.leerVenta(v.id_venta));
    } catch (e: any) {
      avisar(e.message, 'error');
    }
  }

  async descargarComprobante(id: number): Promise<void> {
    try {
      const v = await this.leerVenta(id);
      await verComprobanteVenta(v as DatosVenta);
    } catch (e: any) {
      avisar(e.message || 'No se pudo generar el comprobante.', 'error');
    }
  }

  async anular(v: VentaLista): Promise<void> {
    const ok = await confirmar(
      `¿Anular la venta ${numeroVenta(v.id_venta)} a ${v.comprador_nombre}? Las ${v.total_reses} res(es) volverán a usted como activas.`,
      { titulo: 'Anular venta', aceptar: 'Anular venta', peligro: true }
    );
    if (!ok) return;
    try {
      const res = await fetch(`${environment.apiUrl}/ventas/${v.id_venta}/anular`, { method: 'POST', headers: this.headers(), body: JSON.stringify({}) });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo anular.');
      avisar(data.message, 'exito');
      this.abierta.set(null);
      await this.cargarLista();
      this.actualizado.emit();
    } catch (e: any) {
      avisar(e.message || 'Error de conexión.', 'error');
    }
  }

  /** Costo y ganancia de una res ya vendida (solo el vendedor los ve). */
  costoVendida(r: ResVendida): number {
    return (Number(r.precio_compra) || 0) + (Number(r.gastos_previos) || 0);
  }

  gananciaVenta(d: VentaLista): number {
    return (d.reses || []).reduce((s, r) => s + r.neto - this.costoVendida(r), 0);
  }

  vencida(v: VentaLista): boolean {
    return v.forma_pago === 'credito' && v.saldo > 0 && !!v.fecha_vencimiento && v.fecha_vencimiento < this.hoy;
  }
}
