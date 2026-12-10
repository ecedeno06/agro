import { Component, EventEmitter, Input, OnChanges, Output, SimpleChanges, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { MontoDirective } from '../../core/directives/monto.directive';
import { avisar, confirmar } from '../../core/avisos/avisos';
import { DatosVenta, adjuntarComprobanteVenta, verComprobanteVenta, numeroVenta } from '../../core/pdf/comprobante-venta-pdf';

export interface ProductoFinca { id_finca_producto: number; producto: string; categoria: string | null; icono: string | null; unidad: string | null; precio: number; stock: number; activo: boolean; }
interface Linea { id_finca_producto: number | null; cantidad: number | null; precio: number | null; }
interface Gasto { concepto: string; monto: number | null; }
interface Registro { id: number; fecha: string; cantidad: number; notas: string | null; }
interface FilaCalc { id_finca_producto: number; producto: string; unidad: string | null; existencia: number; cantidad: number; precio_unitario: number; total: number; gasto: number; neto: number; sin_existencia: boolean;
  /** Solo llegan para el dueño de la finca. costo null = lo vendido no tiene gastos registrados. */
  costo?: number | null; ganancia?: number | null; con_costo?: number; provisional?: boolean; }
interface VentaLista { id_venta: number; fecha: string; comprador_nombre: string; total_neto: number; forma_pago: string; saldo: number; fecha_vencimiento: string | null; estado: string; soy_comprador: boolean; }

/**
 * Producción y venta de productos de una finca (huevos, leche, cosechas...).
 * Se muestra dentro de la pestaña Producción como paneles en la página
 * (no ventanas flotantes, porque esa pestaña ya está dentro del modal de la finca).
 * Nota: está dentro del <form> de la finca → ngModel standalone y Enter bloqueado.
 */
@Component({
  selector: 'app-productos-venta',
  standalone: true,
  imports: [CommonModule, FormsModule, MontoDirective],
  templateUrl: './productos-venta.component.html',
  styleUrls: ['./productos-venta.component.scss']
})
export class ProductosVentaComponent implements OnChanges {
  @Input() idFinca!: number;
  @Input() readOnly = false;
  /** Muestra las tarjetas de existencia propias (la pestaña Producción ya las muestra en sus tarjetas). */
  @Input() mostrarExistencias = true;
  /** Cambió la existencia o hubo una venta (el padre recarga sus tarjetas). */
  @Output() cambio = new EventEmitter<void>();

  readonly numeroVenta = numeroVenta;
  readonly conceptosRapidos = ['Transporte', 'Empaque', 'Comisión'];
  readonly so = { standalone: true };
  hoy = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

  productos = signal<ProductoFinca[]>([]);
  panel = signal<'produccion' | 'venta' | null>(null);
  error = signal('');

  // Producción
  prodActual = signal<ProductoFinca | null>(null);
  registros = signal<Registro[]>([]);
  totalMes = signal(0);
  regFecha = signal(this.hoy);
  regCantidad = signal<number | null>(null);
  regNotas = signal('');
  guardandoReg = signal(false);

  // Venta
  compradorTipo = signal<'externo' | 'asociado'>('externo');
  compradores = signal<{ id_usuario: number; nombre: string }[]>([]);
  idComprador = signal<number | null>(null);
  compradorNombre = signal('');
  compradorDocumento = signal('');
  compradorTelefono = signal('');
  fecha = signal(this.hoy);
  lineas = signal<Linea[]>([]);
  gastos = signal<Gasto[]>([]);
  formaPago = signal<'contado' | 'credito'>('contado');
  vence = signal('');
  notas = signal('');
  calculo = signal<{ filas: FilaCalc[]; bruto: number; totalGastos: number; neto: number } | null>(null);
  errorCalculo = signal('');
  /** Total de la venta al momento, mientras se escribe (mismo redondeo que el servidor). */
  totales = computed(() => {
    const bruto = this.r2(this.lineas().reduce((s, l) => s + this.totalLinea(l), 0));
    const gastos = this.r2(this.gastos().reduce((s, g) => s + Math.max(0, Number(g.monto) || 0), 0));
    return { bruto, gastos, neto: this.r2(bruto - gastos) };
  });
  guardando = signal(false);
  private temporizador: ReturnType<typeof setTimeout> | null = null;

  // Ventas de la finca
  ventas = signal<VentaLista[]>([]);

  /** Costo de producir y ganancia de la venta (según los gastos anotados en «💵 Gastos»). */
  rentabilidad = computed(() => {
    const filas = (this.calculo()?.filas || []).filter(f => f.con_costo !== undefined);
    if (!filas.length) return null;
    const con = filas.filter(f => f.costo != null);
    const u = (f: FilaCalc) => f.unidad || 'unidad';
    return {
      hay: con.length > 0,
      costo: this.r2(con.reduce((s, f) => s + f.costo!, 0)),
      ganancia: this.r2(con.reduce((s, f) => s + f.ganancia!, 0)),
      provisional: con.some(f => f.provisional),
      perdidas: con.filter(f => f.ganancia! < 0).map(f => `${f.producto}: producir cada ${u(f)} le cuesta B/. ${(f.costo! / f.con_costo!).toFixed(2)} y recibe B/. ${(f.neto / f.cantidad).toFixed(2)}`),
      sinGastos: filas.filter(f => f.costo == null).map(f => f.producto),
      parciales: con.filter(f => f.con_costo! < f.cantidad - 0.005).map(f => `${f.producto} (${f.con_costo} de ${f.cantidad} ${u(f)})`)
    };
  });

  private r2(n: number): number { return Math.round(n * 100) / 100; }
  totalLinea(l: Linea): number { return this.r2(Math.max(0, Number(l.cantidad) || 0) * Math.max(0, Number(l.precio) || 0)); }

  readonly porPosicion = (i: number): number => i;

  ngOnChanges(ch: SimpleChanges): void {
    if (ch['idFinca'] && this.idFinca) {
      this.cargarProductos();
      this.cargarVentas();
    }
  }

  private headers(): Record<string, string> {
    const token = localStorage.getItem('agro_session_token');
    return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  }

  async cargarProductos(): Promise<void> {
    try {
      const res = await fetch(`${environment.apiUrl}/ventas-productos/productos?finca_id=${this.idFinca}`, { headers: this.headers(), cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (res.ok && Array.isArray(data)) this.productos.set(data);
    } catch { /* sin productos */ }
  }

  async cargarVentas(): Promise<void> {
    try {
      const res = await fetch(`${environment.apiUrl}/ventas?tipo=productos&finca_id=${this.idFinca}`, { headers: this.headers(), cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (res.ok && Array.isArray(data)) this.ventas.set(data);
    } catch { /* sin ventas */ }
  }

  /** Existencia de un producto (por id de finca_productos). */
  existencia(id: number): number | null {
    return this.productos().find(p => p.id_finca_producto === id)?.stock ?? null;
  }

  infoProducto(id: number | null): ProductoFinca | undefined {
    return this.productos().find(p => p.id_finca_producto === id);
  }

  cerrarPanel(): void {
    this.panel.set(null);
    this.error.set('');
  }

  // --- Producción ----------------------------------------------------------

  async abrirProduccion(idFP: number): Promise<void> {
    await this.cargarProductos();
    const p = this.infoProducto(idFP) || null;
    if (!p) { avisar('No se encontró el producto.', 'error'); return; }
    this.prodActual.set(p);
    this.regFecha.set(this.hoy);
    this.regCantidad.set(null);
    this.regNotas.set('');
    this.error.set('');
    this.panel.set('produccion');
    await this.cargarRegistros();
  }

  private async cargarRegistros(): Promise<void> {
    const p = this.prodActual();
    if (!p) return;
    try {
      const res = await fetch(`${environment.apiUrl}/ventas-productos/produccion/${p.id_finca_producto}`, { headers: this.headers(), cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo cargar la producción.');
      this.registros.set(data.registros || []);
      this.totalMes.set(Number(data.total_mes || 0));
      this.prodActual.set(data.producto);
    } catch (e: any) {
      this.error.set(e.message);
    }
  }

  async registrarProduccion(): Promise<void> {
    const p = this.prodActual();
    if (!p || !(Number(this.regCantidad()) > 0)) { this.error.set('Indique la cantidad producida.'); return; }
    this.guardandoReg.set(true);
    this.error.set('');
    try {
      const res = await fetch(`${environment.apiUrl}/ventas-productos/produccion/${p.id_finca_producto}`, {
        method: 'POST', headers: this.headers(),
        body: JSON.stringify({ fecha: this.regFecha(), cantidad: this.regCantidad(), notas: this.regNotas() })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo registrar.');
      avisar(data.message, 'exito');
      this.regCantidad.set(null);
      this.regNotas.set('');
      await Promise.all([this.cargarRegistros(), this.cargarProductos()]);
      this.cambio.emit();
    } catch (e: any) {
      this.error.set(e.message || 'Error de conexión.');
    } finally {
      this.guardandoReg.set(false);
    }
  }

  async quitarRegistro(r: Registro): Promise<void> {
    if (!(await confirmar(`¿Quitar el registro del ${r.fecha} (${r.cantidad})? Se resta de la existencia.`, { titulo: 'Quitar registro', aceptar: 'Quitar' }))) return;
    try {
      const res = await fetch(`${environment.apiUrl}/ventas-productos/produccion/registro/${r.id}`, { method: 'DELETE', headers: this.headers() });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo quitar.');
      avisar(data.message, 'exito');
      await Promise.all([this.cargarRegistros(), this.cargarProductos()]);
      this.cambio.emit();
    } catch (e: any) {
      avisar(e.message || 'Error de conexión.', 'error');
    }
  }

  // --- Venta ---------------------------------------------------------------

  async abrirVenta(idFP: number | null): Promise<void> {
    await this.cargarProductos();
    const p = idFP ? this.infoProducto(idFP) : undefined;
    this.lineas.set([{ id_finca_producto: p?.id_finca_producto ?? null, cantidad: null, precio: p?.precio ? Number(p.precio) : null }]);
    this.gastos.set([]);
    this.calculo.set(null);
    this.errorCalculo.set('');
    this.error.set('');
    this.fecha.set(this.hoy);
    this.panel.set('venta');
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

  agregarLinea(): void {
    this.lineas.set([...this.lineas(), { id_finca_producto: null, cantidad: null, precio: null }]);
  }
  quitarLinea(i: number): void {
    this.lineas.set(this.lineas().filter((_, j) => j !== i));
    this.recalcular();
  }
  editarLinea(i: number, campo: keyof Linea, valor: any): void {
    this.lineas.set(this.lineas().map((l, j) => {
      if (j !== i) return l;
      const nueva = { ...l, [campo]: valor === '' || valor == null ? null : Number(valor) };
      // Al elegir el producto se propone su último precio
      if (campo === 'id_finca_producto' && !l.precio) {
        const p = this.infoProducto(nueva.id_finca_producto);
        if (p?.precio) nueva.precio = Number(p.precio);
      }
      return nueva;
    }));
    this.recalcular();
  }
  agregarGasto(concepto = ''): void {
    this.gastos.set([...this.gastos(), { concepto, monto: null }]);
  }
  editarGasto(i: number, campo: keyof Gasto, valor: any): void {
    this.gastos.set(this.gastos().map((g, j) => (j === i ? { ...g, [campo]: valor } : g)));
    this.recalcular();
  }
  quitarGasto(i: number): void {
    this.gastos.set(this.gastos().filter((_, j) => j !== i));
    this.recalcular();
  }

  private cuerpo(): any {
    return {
      finca_id: this.idFinca,
      items: this.lineas().filter(l => l.id_finca_producto),
      gastos: this.gastos().filter(g => Number(g.monto) > 0)
    };
  }

  recalcular(): void {
    if (this.temporizador) clearTimeout(this.temporizador);
    this.temporizador = setTimeout(() => this.previsualizar(), 300);
  }

  private async previsualizar(): Promise<void> {
    const listas = this.lineas().filter(l => l.id_finca_producto && Number(l.cantidad) > 0 && Number(l.precio) > 0);
    if (!listas.length || listas.length !== this.lineas().filter(l => l.id_finca_producto).length) { this.calculo.set(null); this.errorCalculo.set(''); return; }
    try {
      const res = await fetch(`${environment.apiUrl}/ventas-productos/previsualizar`, { method: 'POST', headers: this.headers(), body: JSON.stringify(this.cuerpo()) });
      const data = await res.json().catch(() => null);
      if (!res.ok) { this.errorCalculo.set(data?.message || 'No se pudo calcular.'); this.calculo.set(null); return; }
      this.errorCalculo.set('');
      this.calculo.set(data);
    } catch {
      this.errorCalculo.set('Error de conexión al calcular.');
    }
  }

  faltaExistencia(): boolean {
    return !!this.calculo()?.filas.some(f => f.sin_existencia);
  }

  async guardarVenta(): Promise<void> {
    const c = this.calculo();
    if (!c) { this.error.set(this.errorCalculo() || 'Complete producto, cantidad y precio.'); return; }
    if (this.faltaExistencia()) { this.error.set('No alcanza la existencia de algún producto: registre la producción primero.'); return; }
    if (this.compradorTipo() === 'asociado' && !this.idComprador()) { this.error.set('Seleccione el asociado comprador.'); return; }
    if (this.compradorTipo() === 'externo' && !this.compradorNombre().trim()) { this.error.set('Indique el nombre del comprador.'); return; }
    if (this.formaPago() === 'credito' && !this.vence()) { this.error.set('Indique la fecha en que vence el crédito.'); return; }
    const detalle = c.filas.map(f => `${f.cantidad} ${f.unidad || ''} de ${f.producto}`).join(', ');
    const perdida = this.rentabilidad()?.perdidas.length ? ' ⚠️ Está vendiendo por debajo del costo de producción.' : '';
    if (!(await confirmar(`Vender ${detalle} por B/. ${c.neto.toFixed(2)} neto (${this.formaPago() === 'credito' ? 'a crédito' : 'de contado'}). Se descuenta de la existencia.${perdida}`, { titulo: 'Confirmar venta', aceptar: 'Registrar venta' }))) return;
    this.guardando.set(true);
    this.error.set('');
    try {
      const res = await fetch(`${environment.apiUrl}/ventas-productos`, {
        method: 'POST', headers: this.headers(),
        body: JSON.stringify({
          ...this.cuerpo(), fecha: this.fecha(), comprador_tipo: this.compradorTipo(), id_comprador: this.idComprador(),
          comprador_nombre: this.compradorNombre(), comprador_documento: this.compradorDocumento(), comprador_telefono: this.compradorTelefono(),
          forma_pago: this.formaPago(), fecha_vencimiento: this.formaPago() === 'credito' ? this.vence() : null, notas: this.notas()
        })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo registrar la venta.');
      await adjuntarComprobanteVenta(environment.apiUrl, data.id_venta);
      this.panel.set(null);
      await Promise.all([this.cargarProductos(), this.cargarVentas()]);
      this.cambio.emit();
      if (await confirmar(`${data.message}\n¿Ver el comprobante?`, { titulo: 'Venta registrada', aceptar: 'Ver comprobante' })) {
        await this.descargarComprobante(data.id_venta);
      }
    } catch (e: any) {
      this.error.set(e.message || 'Error de conexión.');
    } finally {
      this.guardando.set(false);
    }
  }

  async descargarComprobante(id: number): Promise<void> {
    try {
      const res = await fetch(`${environment.apiUrl}/ventas/${id}`, { headers: this.headers(), cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo cargar la venta.');
      await verComprobanteVenta(data as DatosVenta);
    } catch (e: any) {
      avisar(e.message || 'No se pudo generar el comprobante.', 'error');
    }
  }

  async anularVenta(v: VentaLista): Promise<void> {
    if (!(await confirmar(`¿Anular la venta ${numeroVenta(v.id_venta)} a ${v.comprador_nombre}? Los productos vuelven a la existencia.`, { titulo: 'Anular venta', aceptar: 'Anular venta', peligro: true }))) return;
    try {
      const res = await fetch(`${environment.apiUrl}/ventas/${v.id_venta}/anular`, { method: 'POST', headers: this.headers(), body: JSON.stringify({}) });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo anular.');
      avisar(data.message, 'exito');
      await Promise.all([this.cargarProductos(), this.cargarVentas()]);
      this.cambio.emit();
    } catch (e: any) {
      avisar(e.message || 'Error de conexión.', 'error');
    }
  }
}
