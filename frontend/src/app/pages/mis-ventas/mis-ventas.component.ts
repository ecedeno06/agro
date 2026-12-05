import { Component, OnInit, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { avisar } from '../../core/avisos/avisos';
import { DatosVenta, descargarComprobanteVenta, numeroVenta } from '../../core/pdf/comprobante-venta-pdf';

interface Item {
  tipo: 'res' | 'producto'; producto: string; descripcion: string; cantidad: number; unidad: string | null;
  peso?: number | null; precio_unitario?: number; total: number; gasto: number; neto: number; costo?: number; ganancia?: number;
}
interface Venta {
  id_venta: number; tipo: 'reses' | 'productos'; fecha: string; estado: 'activa' | 'anulada';
  comprador_tipo: string; comprador_nombre: string; modalidad: string; precio_kg: number | null;
  total_reses: number; total_kg: number | null; total_bruto: number; total_gastos: number; total_neto: number;
  forma_pago: 'contado' | 'credito'; fecha_vencimiento: string | null; saldo: number;
  id_finca: number | null; nombre_finca: string | null; region: string; nombre_vendedor: string; items: Item[];
}
type Col = 'fecha' | 'numero' | 'tipo' | 'comprador' | 'productos' | 'region' | 'pago' | 'neto' | 'estado';
interface Barra { etiqueta: string; valor: number; x: number; y: number; w: number; h: number; d: string; }

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);

/**
 * Mis Ventas: reporte de ventas de reses y productos con pastillas (KPIs y
 * filtros rápidos), gráficos (por mes, por producto, por región), listado con
 * filtros por columna, detalle y exportación a CSV. Estructura de reportes de ISE.
 */
@Component({
  selector: 'app-mis-ventas',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './mis-ventas.component.html',
  styleUrls: ['./mis-ventas.component.scss']
})
export class MisVentasComponent implements OnInit {
  readonly numeroVenta = numeroVenta;
  readonly periodos = [
    { v: 'mes', t: 'Este mes' }, { v: '30', t: 'Últimos 30 días' }, { v: '90', t: 'Últimos 90 días' },
    { v: 'anio', t: 'Este año' }, { v: '12m', t: 'Últimos 12 meses' }, { v: 'custom', t: 'Personalizado' }
  ];
  readonly columnas: { clave: Col; texto: string; num?: boolean }[] = [
    { clave: 'fecha', texto: 'Fecha' }, { clave: 'numero', texto: 'N.º' }, { clave: 'tipo', texto: 'Tipo' },
    { clave: 'comprador', texto: 'Comprador' }, { clave: 'productos', texto: 'Productos' }, { clave: 'region', texto: 'Región' },
    { clave: 'pago', texto: 'Pago' }, { clave: 'neto', texto: 'Neto (B/.)', num: true }, { clave: 'estado', texto: 'Estado' }
  ];
  hoy = iso(new Date());

  // Datos
  ventas = signal<Venta[]>([]);
  cargando = signal(false);
  error = signal('');

  // Filtros
  periodo = signal('12m');
  desde = signal('');
  hasta = signal('');
  fTipo = signal<'' | 'reses' | 'productos'>('');
  fProducto = signal('');
  fRegion = signal('');
  fPago = signal<'' | 'contado' | 'credito' | 'pendiente' | 'vencido'>('');
  fEstado = signal<'activa' | 'anulada' | ''>('activa');
  busqueda = signal('');
  filtrosCol = signal<Partial<Record<Col, string>>>({});
  orden = signal<{ col: Col; dir: 1 | -1 }>({ col: 'fecha', dir: -1 });
  abierta = signal<number | null>(null);

  // Gráfico: punto bajo el mouse
  hover = signal<{ grafico: string; i: number } | null>(null);

  // ---------------------------------------------------------------------------
  ngOnInit(): void {
    this.aplicarPeriodo('12m');
  }

  private headers(): Record<string, string> {
    const token = localStorage.getItem('agro_session_token');
    return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  }

  aplicarPeriodo(p: string): void {
    this.periodo.set(p);
    if (p === 'custom') return;
    const hoy = new Date();
    let d = new Date(hoy);
    if (p === 'mes') d = new Date(hoy.getFullYear(), hoy.getMonth(), 1);
    else if (p === '30') d.setDate(d.getDate() - 29);
    else if (p === '90') d.setDate(d.getDate() - 89);
    else if (p === 'anio') d = new Date(hoy.getFullYear(), 0, 1);
    else { d = new Date(hoy.getFullYear() - 1, hoy.getMonth() + 1, 1); }
    this.desde.set(iso(d));
    this.hasta.set(iso(hoy));
    this.cargar();
  }

  cambiarFechas(campo: 'desde' | 'hasta', v: string): void {
    (campo === 'desde' ? this.desde : this.hasta).set(v);
    this.periodo.set('custom');
    if (this.desde() && this.hasta() && this.desde() <= this.hasta()) this.cargar();
  }

  async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set('');
    try {
      const res = await fetch(`${environment.apiUrl}/ventas/reporte?desde=${this.desde()}&hasta=${this.hasta()}`, { headers: this.headers(), cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo cargar el reporte.');
      this.ventas.set(data.ventas || []);
    } catch (e: any) {
      this.error.set(e.message || 'Error de conexión.');
    } finally {
      this.cargando.set(false);
    }
  }

  // ---------------------------------------------------------------------------
  // Filtrado
  // ---------------------------------------------------------------------------
  productosDisponibles = computed(() => [...new Set(this.ventas().flatMap(v => v.items.map(i => i.producto)))].sort((a, b) => a.localeCompare(b, 'es')));
  regionesDisponibles = computed(() => [...new Set(this.ventas().map(v => v.region))].sort((a, b) => a.localeCompare(b, 'es')));

  vencida(v: Venta): boolean {
    return v.estado === 'activa' && v.forma_pago === 'credito' && v.saldo > 0 && !!v.fecha_vencimiento && v.fecha_vencimiento < this.hoy;
  }

  /** Ventas según los filtros de arriba (sin búsqueda ni filtros de columna). */
  filtradas = computed(() => {
    const tipo = this.fTipo(), prod = this.fProducto(), reg = this.fRegion(), pago = this.fPago(), est = this.fEstado();
    return this.ventas().filter(v => {
      if (tipo && v.tipo !== tipo) return false;
      if (est && v.estado !== est) return false;
      if (reg && v.region !== reg) return false;
      if (prod && !v.items.some(i => i.producto === prod)) return false;
      if (pago === 'contado' && v.forma_pago !== 'contado') return false;
      if (pago === 'credito' && v.forma_pago !== 'credito') return false;
      if (pago === 'pendiente' && !(v.estado === 'activa' && v.saldo > 0)) return false;
      if (pago === 'vencido' && !this.vencida(v)) return false;
      return true;
    });
  });

  /** Monto de una venta que cuenta para el filtro de producto (solo sus líneas). */
  private netoVisible(v: Venta): number {
    const prod = this.fProducto();
    return prod ? v.items.filter(i => i.producto === prod).reduce((s, i) => s + i.neto, 0) : v.total_neto;
  }

  // Filas del listado
  private textoCol(v: Venta, c: Col): string {
    switch (c) {
      case 'fecha': return v.fecha;
      case 'numero': return numeroVenta(v.id_venta);
      case 'tipo': return v.tipo === 'reses' ? 'Reses' : 'Productos';
      case 'comprador': return v.comprador_nombre + (v.comprador_tipo === 'asociado' ? ' (asociado)' : '');
      case 'productos': return this.resumenItems(v);
      case 'region': return v.region + (v.nombre_finca ? ' · ' + v.nombre_finca : '');
      case 'pago': return this.textoPago(v);
      case 'neto': return v.total_neto.toFixed(2);
      case 'estado': return v.estado === 'anulada' ? 'Anulada' : 'Activa';
    }
  }

  lista = computed(() => {
    const q = this.normalizar(this.busqueda());
    const fc = Object.entries(this.filtrosCol()).filter(([, t]) => t && t.trim()) as [Col, string][];
    const o = this.orden();
    const filas = this.filtradas().filter(v => {
      if (q && !q.split(/\s+/).every(t => this.normalizar(this.columnas.map(c => this.textoCol(v, c.clave)).join(' ')).includes(t))) return false;
      return fc.every(([c, t]) => this.normalizar(this.textoCol(v, c)).includes(this.normalizar(t)));
    });
    return [...filas].sort((a, b) => {
      const va = o.col === 'neto' ? a.total_neto : o.col === 'numero' ? a.id_venta : this.textoCol(a, o.col);
      const vb = o.col === 'neto' ? b.total_neto : o.col === 'numero' ? b.id_venta : this.textoCol(b, o.col);
      const cmp = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb), 'es');
      return cmp * o.dir || b.id_venta - a.id_venta;
    });
  });

  private normalizar(t: string): string {
    return (t || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').trim();
  }

  resumenItems(v: Venta): string {
    if (v.tipo === 'reses') {
      return `${v.total_reses} res(es)${v.total_kg ? ' · ' + v.total_kg.toLocaleString('en-US') + ' kg' : ''}`;
    }
    return v.items.map(i => `${i.cantidad.toLocaleString('en-US')} ${i.unidad || ''} ${i.producto}`.replace(/\s+/g, ' ')).join(', ');
  }

  textoPago(v: Venta): string {
    if (v.forma_pago === 'contado') return 'Contado';
    if (v.estado === 'anulada') return 'Crédito';
    if (v.saldo <= 0) return 'Crédito pagado';
    return this.vencida(v) ? 'Crédito vencido' : `Crédito · vence ${v.fecha_vencimiento}`;
  }

  filtrarCol(c: Col, t: string): void { this.filtrosCol.set({ ...this.filtrosCol(), [c]: t }); }
  ordenarPor(c: Col): void {
    const o = this.orden();
    this.orden.set({ col: c, dir: o.col === c ? (o.dir === 1 ? -1 : 1) : (c === 'fecha' || c === 'neto' ? -1 : 1) });
  }
  iconoOrden(c: Col): string { const o = this.orden(); return o.col === c ? (o.dir === 1 ? '▲' : '▼') : ''; }
  readonly porClaveCol = (_: number, c: { clave: Col }) => c.clave;

  hayFiltros = computed(() => !!(this.fTipo() || this.fProducto() || this.fRegion() || this.fPago() || this.fEstado() !== 'activa' ||
    this.busqueda() || Object.values(this.filtrosCol()).some(t => t)));
  limpiar(): void {
    this.fTipo.set(''); this.fProducto.set(''); this.fRegion.set(''); this.fPago.set(''); this.fEstado.set('activa');
    this.busqueda.set(''); this.filtrosCol.set({});
  }

  // ---------------------------------------------------------------------------
  // Pastillas (KPIs) y filtros rápidos
  // ---------------------------------------------------------------------------
  kpis = computed(() => {
    const vs = this.filtradas().filter(v => v.estado === 'activa');
    const neto = vs.reduce((s, v) => s + this.netoVisible(v), 0);
    const resesItems = vs.flatMap(v => v.items.filter(i => i.tipo === 'res' && (!this.fProducto() || i.producto === this.fProducto())));
    const kg = resesItems.reduce((s, i) => s + (i.peso || 0), 0);
    const totalReses = resesItems.reduce((s, i) => s + i.total, 0);
    const pendiente = vs.filter(v => v.saldo > 0).reduce((s, v) => s + v.saldo, 0);
    const vencido = vs.filter(v => this.vencida(v)).reduce((s, v) => s + v.saldo, 0);
    const conCosto = resesItems.filter(i => i.ganancia != null);
    return {
      neto, ventas: vs.length, promedio: vs.length ? neto / vs.length : 0,
      reses: resesItems.length, kg, precioKg: kg ? totalReses / kg : 0,
      productos: vs.filter(v => v.tipo === 'productos').length,
      pendiente, vencido, ganancia: conCosto.reduce((s, i) => s + (i.ganancia || 0), 0), hayGanancia: conCosto.length > 0
    };
  });

  pastillas = computed(() => {
    const vs = this.ventas();
    const activas = vs.filter(v => v.estado === 'activa');
    return [
      { k: 'reses', t: '🐄 Reses', n: activas.filter(v => v.tipo === 'reses').length, on: this.fTipo() === 'reses', c: 'p-azul' },
      { k: 'productos', t: '📦 Productos', n: activas.filter(v => v.tipo === 'productos').length, on: this.fTipo() === 'productos', c: 'p-teal' },
      { k: 'pendiente', t: '🕓 Por cobrar', n: activas.filter(v => v.saldo > 0).length, on: this.fPago() === 'pendiente', c: 'p-ambar' },
      { k: 'vencido', t: '⚠️ Crédito vencido', n: activas.filter(v => this.vencida(v)).length, on: this.fPago() === 'vencido', c: 'p-rojo' },
      { k: 'anulada', t: 'Anuladas', n: vs.filter(v => v.estado === 'anulada').length, on: this.fEstado() === 'anulada', c: 'p-gris' }
    ].filter(p => p.n > 0 || p.on);
  });

  elegirPastilla(k: string): void {
    if (k === 'reses' || k === 'productos') this.fTipo.set(this.fTipo() === k ? '' : k);
    else if (k === 'pendiente' || k === 'vencido') { this.fPago.set(this.fPago() === k ? '' : k); this.fEstado.set('activa'); }
    else if (k === 'anulada') this.fEstado.set(this.fEstado() === 'anulada' ? 'activa' : 'anulada');
  }

  // ---------------------------------------------------------------------------
  // Gráficos (SVG propio)
  // ---------------------------------------------------------------------------
  readonly G = { w: 640, h: 230, izq: 56, der: 12, arr: 14, abj: 30 };

  /** Ventas netas por mes (incluye meses sin ventas). */
  porMes = computed(() => {
    const totales = new Map<string, number>();
    for (const v of this.filtradas()) {
      if (v.estado !== 'activa') continue;
      const k = v.fecha.slice(0, 7);
      totales.set(k, (totales.get(k) || 0) + this.netoVisible(v));
    }
    const meses: { k: string; etiqueta: string; valor: number }[] = [];
    if (this.desde() && this.hasta()) {
      let a = Number(this.desde().slice(0, 4)), m = Number(this.desde().slice(5, 7));
      const fa = Number(this.hasta().slice(0, 4)), fm = Number(this.hasta().slice(5, 7));
      while ((a < fa || (a === fa && m <= fm)) && meses.length < 60) {
        const k = `${a}-${String(m).padStart(2, '0')}`;
        meses.push({ k, etiqueta: `${MESES[m - 1]}${meses.length === 0 || m === 1 ? ' ' + String(a).slice(2) : ''}`, valor: totales.get(k) || 0 });
        m++; if (m > 12) { m = 1; a++; }
      }
    }
    return meses;
  });

  /** Escala "bonita" para el eje: 0 → máximo redondeado, 4 divisiones. */
  private escala(max: number): number[] {
    if (max <= 0) return [0, 25, 50, 75, 100];
    const paso0 = max / 4;
    const mag = 10 ** Math.floor(Math.log10(paso0));
    const paso = [1, 2, 2.5, 5, 10].map(f => f * mag).find(p => p >= paso0) || paso0;
    return [0, 1, 2, 3, 4].map(i => i * paso);
  }

  graficoMes = computed(() => {
    const datos = this.porMes();
    const { w, h, izq, der, arr, abj } = this.G;
    const ticks = this.escala(Math.max(0, ...datos.map(d => d.valor)));
    const max = ticks[ticks.length - 1];
    const anchoArea = w - izq - der, altoArea = h - arr - abj;
    const paso = datos.length ? anchoArea / datos.length : anchoArea;
    const ancho = Math.max(4, Math.min(28, paso * 0.6));
    const barras: Barra[] = datos.map((d, i) => {
      const alto = max ? (d.valor / max) * altoArea : 0;
      const x = izq + i * paso + (paso - ancho) / 2;
      const y = arr + altoArea - alto;
      return { etiqueta: d.etiqueta, valor: d.valor, x, y, w: ancho, h: alto, d: this.barraVertical(x, y, ancho, alto) };
    });
    const iMax = datos.reduce((im, d, i, a) => (d.valor > a[im].valor ? i : im), 0);
    return {
      barras, paso, iMax: datos.length && datos[iMax].valor > 0 ? iMax : -1,
      ticks: ticks.map(t => ({ valor: t, y: arr + altoArea - (max ? (t / max) * altoArea : 0) })),
      saltoEtiqueta: Math.max(1, Math.ceil(datos.length / 12))
    };
  });

  /** Columna con las esquinas de arriba redondeadas (4px) y apoyada en la base. */
  private barraVertical(x: number, y: number, w: number, h: number): string {
    if (h <= 0) return '';
    const r = Math.min(4, w / 2, h);
    return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
  }

  /** Top de una dimensión (producto o región) con "Otros" a partir del 8.º. */
  private top(clave: (v: Venta) => { etiqueta: string; valor: number }[]): { etiqueta: string; valor: number; pct: number }[] {
    const m = new Map<string, number>();
    for (const v of this.filtradas()) {
      if (v.estado !== 'activa') continue;
      for (const x of clave(v)) m.set(x.etiqueta, (m.get(x.etiqueta) || 0) + x.valor);
    }
    let filas = [...m.entries()].map(([etiqueta, valor]) => ({ etiqueta, valor })).filter(f => f.valor > 0).sort((a, b) => b.valor - a.valor);
    if (filas.length > 8) {
      const otros = filas.slice(7).reduce((s, f) => s + f.valor, 0);
      filas = [...filas.slice(0, 7), { etiqueta: `Otros (${filas.length - 7})`, valor: otros }];
    }
    const max = Math.max(0, ...filas.map(f => f.valor));
    return filas.map(f => ({ ...f, pct: max ? (f.valor / max) * 100 : 0 }));
  }

  porProducto = computed(() => this.top(v => v.items
    .filter(i => !this.fProducto() || i.producto === this.fProducto())
    .map(i => ({ etiqueta: i.producto, valor: i.neto }))));
  porRegion = computed(() => this.top(v => [{ etiqueta: v.region, valor: this.netoVisible(v) }]));

  /** Clic en una barra de producto o región: filtra por ella. */
  filtrarDesdeGrafico(tipo: 'producto' | 'region', etiqueta: string): void {
    if (etiqueta.startsWith('Otros (')) return;
    if (tipo === 'producto') this.fProducto.set(this.fProducto() === etiqueta ? '' : etiqueta);
    else this.fRegion.set(this.fRegion() === etiqueta ? '' : etiqueta);
  }

  dinero(n: number): string {
    return Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  /** Eje: 1.2k, 15k… para que no se amontone. */
  corto(n: number): string {
    return n >= 1000 ? (n / 1000).toLocaleString('en-US', { maximumFractionDigits: 1 }) + 'k' : String(Math.round(n));
  }

  // ---------------------------------------------------------------------------
  // Detalle, comprobante y exportación
  // ---------------------------------------------------------------------------
  alternar(v: Venta): void {
    this.abierta.set(this.abierta() === v.id_venta ? null : v.id_venta);
  }

  async comprobante(v: Venta): Promise<void> {
    try {
      const res = await fetch(`${environment.apiUrl}/ventas/${v.id_venta}`, { headers: this.headers(), cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo cargar la venta.');
      await descargarComprobanteVenta(data as DatosVenta);
    } catch (e: any) {
      avisar(e.message || 'No se pudo generar el comprobante.', 'error');
    }
  }

  /** Exporta el listado filtrado (una fila por línea vendida) a CSV para Excel. */
  exportar(): void {
    const esc = (t: any) => `"${String(t ?? '').replace(/"/g, '""')}"`;
    const filas = [['Fecha', 'Venta', 'Tipo', 'Comprador', 'Region', 'Finca', 'Pago', 'Estado', 'Producto', 'Detalle', 'Cantidad', 'Unidad', 'Peso kg', 'Total', 'Gastos', 'Neto', 'Costo', 'Ganancia']];
    for (const v of this.lista()) {
      for (const i of v.items) {
        filas.push([v.fecha, numeroVenta(v.id_venta), v.tipo, v.comprador_nombre, v.region, v.nombre_finca || '', this.textoPago(v),
          v.estado, i.producto, i.descripcion, String(i.cantidad), i.unidad || '', i.peso != null ? String(i.peso) : '',
          i.total.toFixed(2), i.gasto.toFixed(2), i.neto.toFixed(2), i.costo != null ? i.costo.toFixed(2) : '', i.ganancia != null ? i.ganancia.toFixed(2) : '']);
      }
    }
    const csv = '﻿' + filas.map(f => f.map(esc).join(';')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `ventas_${this.desde()}_${this.hasta()}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
