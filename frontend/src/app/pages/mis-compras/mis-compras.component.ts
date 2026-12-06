import { Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild, computed, effect, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import * as L from 'leaflet';
import { environment } from '../../../environments/environment';
import { avisar } from '../../core/avisos/avisos';
import { numeroVenta, verComprobanteAdjunto } from '../../core/pdf/comprobante-venta-pdf';
import { GRADIENTE_CALOR, agruparPorZoom, crearMapaCalor, dibujarFoco } from '../../core/geo/mapa-calor.util';
import { leerPoligono } from '../../core/geo/potreros-geo';

type Origen = 'ganado' | 'producto' | 'insumo';
interface Item { concepto: string; descripcion: string; cantidad: number; unidad: string | null; peso?: number | null; total: number; sexo?: 'M' | 'H' | null; }
interface Compra {
  id: string; id_venta?: number; id_compra?: number; tiene_comprobante?: boolean; origen: Origen; fuente: 'asociado' | 'externo' | 'compartido' | 'traslado' | 'individual';
  fecha: string; estado: 'activa' | 'anulada'; proveedor: string; forma_pago: 'contado' | 'credito'; saldo: number; fecha_vencimiento: string | null;
  total: number; kg: number; reses: number;
  id_finca: number | null; nombre_finca: string | null; region: string; lat: number | null; lng: number | null; poligono_finca: any; items: Item[];
}
type Col = 'fecha' | 'tipo' | 'concepto' | 'proveedor' | 'region' | 'pago' | 'total' | 'estado';
type Medida = 'monto' | 'compras' | 'reses';
interface PuntoFinca { id_finca: number; finca: string; region: string; lat: number; lng: number; valor: number; compras: number; monto: number; reses: number; conceptos: Map<string, number>; }

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const ORIGEN_TEXTO: Record<Origen, string> = { ganado: '🐄 Ganado', producto: '📦 Productos', insumo: '🌾 Insumos' };
const FUENTE_TEXTO: Record<string, string> = {
  asociado: 'a un asociado', externo: 'compra externa', compartido: 'gasto compartido', traslado: 'transporte de traslado', individual: 'gasto de una res'
};

/**
 * Mis Compras: lo que el asociado pagó (ganado, productos a otros asociados e
 * insumos) con indicadores, pastillas, gráficos, mapa de calor por finca,
 * listado con filtros por columna, detalle y exportación. Mismo diseño que Mis Ventas.
 */
@Component({
  selector: 'app-mis-compras',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './mis-compras.component.html',
  styleUrls: ['../mis-ventas/mis-ventas.component.scss']
})
export class MisComprasComponent implements OnInit, OnDestroy {
  readonly numeroVenta = numeroVenta;
  readonly origenTexto = ORIGEN_TEXTO;
  readonly fuenteTexto = FUENTE_TEXTO;
  readonly periodos = [
    { v: 'mes', t: 'Este mes' }, { v: '30', t: 'Últimos 30 días' }, { v: '90', t: 'Últimos 90 días' },
    { v: 'anio', t: 'Este año' }, { v: '12m', t: 'Últimos 12 meses' }, { v: 'custom', t: 'Personalizado' }
  ];
  readonly columnas: { clave: Col; texto: string; num?: boolean }[] = [
    { clave: 'fecha', texto: 'Fecha' }, { clave: 'tipo', texto: 'Tipo' }, { clave: 'concepto', texto: 'Concepto / detalle' },
    { clave: 'proveedor', texto: 'Proveedor' }, { clave: 'region', texto: 'Región' }, { clave: 'pago', texto: 'Pago' },
    { clave: 'total', texto: 'Total (B/.)', num: true }, { clave: 'estado', texto: 'Estado' }
  ];
  readonly medidas: { v: Medida; t: string }[] = [{ v: 'monto', t: 'Monto' }, { v: 'compras', t: 'N.º de compras' }, { v: 'reses', t: 'Reses' }];
  hoy = iso(new Date());

  compras = signal<Compra[]>([]);
  cargando = signal(false);
  error = signal('');

  periodo = signal('12m');
  desde = signal('');
  hasta = signal('');
  fOrigen = signal<'' | Origen>('');
  fConcepto = signal('');
  fProveedor = signal('');
  fRegion = signal('');
  fPago = signal<'' | 'contado' | 'credito' | 'pendiente' | 'vencido'>('');
  fEstado = signal<'activa' | 'anulada' | ''>('activa');
  busqueda = signal('');
  filtrosCol = signal<Partial<Record<Col, string>>>({});
  orden = signal<{ col: Col; dir: 1 | -1 }>({ col: 'fecha', dir: -1 });
  abierta = signal<string | null>(null);
  hover = signal<{ grafico: string; i: number } | null>(null);

  pestana = signal<'resumen' | 'mapa'>('resumen');
  medida = signal<Medida>('monto');
  fincaElegida = signal<number | null>(null);
  maximizado = signal(false);
  readonly gradiente = GRADIENTE_CALOR;
  private mapa: L.Map | null = null;
  private capa: L.LayerGroup | null = null;
  private cajaMapa?: ElementRef<HTMLDivElement>;

  @ViewChild('mapaCalor') set contenedorMapa(el: ElementRef<HTMLDivElement> | undefined) {
    if (el && !this.mapa) {
      const r = crearMapaCalor(el.nativeElement);
      this.mapa = r.mapa;
      this.capa = r.capa;
      this.mapa.on('zoomend', () => this.dibujarFocos());
      setTimeout(() => { this.encuadrar(); this.dibujarFocos(); }, 250);
    } else if (!el && this.mapa) {
      this.mapa.remove();
      this.mapa = null;
      this.capa = null;
    }
  }
  @ViewChild('cajaMapa') set refCaja(el: ElementRef<HTMLDivElement> | undefined) { this.cajaMapa = el; }

  constructor() {
    effect(() => {
      this.puntosFincas();
      this.medida();
      this.fincaElegida();
      if (this.mapa) setTimeout(() => this.dibujarFocos());
    });
  }

  ngOnInit(): void { this.aplicarPeriodo('12m'); }

  ngOnDestroy(): void {
    document.body.classList.remove('pa-mapa-abierto');
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    this.mapa?.remove();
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
    else d = new Date(hoy.getFullYear() - 1, hoy.getMonth() + 1, 1);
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
      const res = await fetch(`${environment.apiUrl}/compras/reporte?desde=${this.desde()}&hasta=${this.hasta()}`, { headers: this.headers(), cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo cargar el reporte.');
      this.compras.set(data.compras || []);
    } catch (e: any) {
      this.compras.set([]);
      this.error.set(e.message || 'Error de conexión.');
    } finally {
      this.cargando.set(false);
    }
  }

  // --- Filtrado -------------------------------------------------------------
  conceptosDisponibles = computed(() => [...new Set(this.compras().flatMap(c => c.items.map(i => i.concepto)))].sort((a, b) => a.localeCompare(b, 'es')));
  proveedoresDisponibles = computed(() => [...new Set(this.compras().map(c => c.proveedor))].sort((a, b) => a.localeCompare(b, 'es')));
  regionesDisponibles = computed(() => [...new Set(this.compras().map(c => c.region))].sort((a, b) => a.localeCompare(b, 'es')));

  vencida(c: Compra): boolean {
    return c.estado === 'activa' && c.forma_pago === 'credito' && c.saldo > 0 && !!c.fecha_vencimiento && c.fecha_vencimiento < this.hoy;
  }

  filtradas = computed(() => {
    const o = this.fOrigen(), con = this.fConcepto(), pr = this.fProveedor(), reg = this.fRegion(), pago = this.fPago(), est = this.fEstado();
    return this.compras().filter(c => {
      if (o && c.origen !== o) return false;
      if (est && c.estado !== est) return false;
      if (reg && c.region !== reg) return false;
      if (pr && c.proveedor !== pr) return false;
      if (con && !c.items.some(i => i.concepto === con)) return false;
      if (pago === 'contado' && c.forma_pago !== 'contado') return false;
      if (pago === 'credito' && c.forma_pago !== 'credito') return false;
      if (pago === 'pendiente' && !(c.estado === 'activa' && c.saldo > 0)) return false;
      if (pago === 'vencido' && !this.vencida(c)) return false;
      return true;
    });
  });

  /** Monto que cuenta para el filtro de concepto (solo esas líneas). */
  private totalVisible(c: Compra): number {
    const con = this.fConcepto();
    return con ? c.items.filter(i => i.concepto === con).reduce((s, i) => s + i.total, 0) : c.total;
  }

  /** Reses de una compra agrupadas por categoría y sexo (para mostrar ♀ / ♂). */
  gruposGanado(c: Compra): { categoria: string; sexo: 'M' | 'H' | null; n: number }[] {
    const m = new Map<string, { categoria: string; sexo: 'M' | 'H' | null; n: number }>();
    for (const i of c.items) {
      const categoria = i.concepto.replace('Ganado · ', '');
      const k = categoria + '|' + (i.sexo || '');
      const g = m.get(k) || { categoria, sexo: i.sexo || null, n: 0 };
      g.n += 1;
      m.set(k, g);
    }
    return [...m.values()];
  }

  resumenItems(c: Compra): string {
    if (c.origen === 'ganado') {
      const cat = [...new Set(c.items.map(i => i.concepto.replace('Ganado · ', '')))].join(', ');
      return `${c.reses} res(es) · ${cat}${c.kg ? ' · ' + c.kg.toLocaleString('en-US') + ' kg' : ''}`;
    }
    return c.items.map(i => `${i.descripcion}${i.cantidad && i.unidad ? ' · ' + i.cantidad.toLocaleString('en-US') + ' ' + i.unidad : ''}`).join(', ');
  }

  textoPago(c: Compra): string {
    if (c.forma_pago === 'contado') return 'Contado';
    if (c.estado === 'anulada') return 'Crédito';
    if (c.saldo <= 0) return 'Crédito pagado';
    return this.vencida(c) ? 'Crédito vencido' : `Crédito · vence ${c.fecha_vencimiento}`;
  }

  private textoCol(c: Compra, col: Col): string {
    switch (col) {
      case 'fecha': return c.fecha;
      case 'tipo': return ORIGEN_TEXTO[c.origen] + ' ' + (FUENTE_TEXTO[c.fuente] || '');
      case 'concepto': return this.resumenItems(c);
      case 'proveedor': return c.proveedor;
      case 'region': return c.region + (c.nombre_finca ? ' · ' + c.nombre_finca : '');
      case 'pago': return this.textoPago(c);
      case 'total': return c.total.toFixed(2);
      case 'estado': return c.estado === 'anulada' ? 'Anulada' : 'Activa';
    }
  }

  lista = computed(() => {
    const q = this.normalizar(this.busqueda());
    const fc = Object.entries(this.filtrosCol()).filter(([, t]) => t && t.trim()) as [Col, string][];
    const o = this.orden();
    const filas = this.filtradas().filter(c => {
      if (q && !q.split(/\s+/).every(t => this.normalizar(this.columnas.map(k => this.textoCol(c, k.clave)).join(' ')).includes(t))) return false;
      return fc.every(([k, t]) => this.normalizar(this.textoCol(c, k)).includes(this.normalizar(t)));
    });
    return [...filas].sort((a, b) => {
      const va = o.col === 'total' ? a.total : this.textoCol(a, o.col);
      const vb = o.col === 'total' ? b.total : this.textoCol(b, o.col);
      const cmp = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb), 'es');
      return cmp * o.dir;
    });
  });

  private normalizar(t: string): string {
    return (t || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').trim();
  }

  filtrarCol(c: Col, t: string): void { this.filtrosCol.set({ ...this.filtrosCol(), [c]: t }); }
  ordenarPor(c: Col): void {
    const o = this.orden();
    this.orden.set({ col: c, dir: o.col === c ? (o.dir === 1 ? -1 : 1) : (c === 'fecha' || c === 'total' ? -1 : 1) });
  }
  iconoOrden(c: Col): string { const o = this.orden(); return o.col === c ? (o.dir === 1 ? '▲' : '▼') : ''; }
  readonly porClaveCol = (_: number, c: { clave: Col }) => c.clave;

  hayFiltros = computed(() => !!(this.fOrigen() || this.fConcepto() || this.fProveedor() || this.fRegion() || this.fPago() ||
    this.fEstado() !== 'activa' || this.busqueda() || Object.values(this.filtrosCol()).some(t => t)));
  limpiar(): void {
    this.fOrigen.set(''); this.fConcepto.set(''); this.fProveedor.set(''); this.fRegion.set(''); this.fPago.set('');
    this.fEstado.set('activa'); this.busqueda.set(''); this.filtrosCol.set({});
  }

  // --- Indicadores y pastillas -----------------------------------------------
  kpis = computed(() => {
    const cs = this.filtradas().filter(c => c.estado === 'activa');
    const total = cs.reduce((s, c) => s + this.totalVisible(c), 0);
    const ganado = cs.filter(c => c.origen === 'ganado');
    const reses = ganado.reduce((s, c) => s + c.reses, 0);
    const montoGanado = ganado.reduce((s, c) => s + this.totalVisible(c), 0);
    const insumos = cs.filter(c => c.origen === 'insumo').reduce((s, c) => s + this.totalVisible(c), 0);
    const productos = cs.filter(c => c.origen === 'producto').reduce((s, c) => s + this.totalVisible(c), 0);
    const porPagar = cs.filter(c => c.saldo > 0).reduce((s, c) => s + c.saldo, 0);
    const vencido = cs.filter(c => this.vencida(c)).reduce((s, c) => s + c.saldo, 0);
    return { total, compras: cs.length, reses, montoGanado, promedioRes: reses ? montoGanado / reses : 0, insumos, productos, porPagar, vencido };
  });

  pastillas = computed(() => {
    const cs = this.compras();
    const act = cs.filter(c => c.estado === 'activa');
    return [
      { k: 'ganado', t: '🐄 Ganado', n: act.filter(c => c.origen === 'ganado').length, on: this.fOrigen() === 'ganado', c: 'p-azul' },
      { k: 'insumo', t: '🌾 Insumos', n: act.filter(c => c.origen === 'insumo').length, on: this.fOrigen() === 'insumo', c: 'p-teal' },
      { k: 'producto', t: '📦 Productos', n: act.filter(c => c.origen === 'producto').length, on: this.fOrigen() === 'producto', c: 'p-teal' },
      { k: 'pendiente', t: '🕓 Por pagar', n: act.filter(c => c.saldo > 0).length, on: this.fPago() === 'pendiente', c: 'p-ambar' },
      { k: 'vencido', t: '⚠️ Crédito vencido', n: act.filter(c => this.vencida(c)).length, on: this.fPago() === 'vencido', c: 'p-rojo' },
      { k: 'anulada', t: 'Anuladas', n: cs.filter(c => c.estado === 'anulada').length, on: this.fEstado() === 'anulada', c: 'p-gris' }
    ].filter(p => p.n > 0 || p.on);
  });

  elegirPastilla(k: string): void {
    if (k === 'ganado' || k === 'insumo' || k === 'producto') this.fOrigen.set(this.fOrigen() === k ? '' : k);
    else if (k === 'pendiente' || k === 'vencido') { this.fPago.set(this.fPago() === k ? '' : k); this.fEstado.set('activa'); }
    else if (k === 'anulada') this.fEstado.set(this.fEstado() === 'anulada' ? 'activa' : 'anulada');
  }

  // --- Gráficos -------------------------------------------------------------
  readonly G = { w: 640, h: 230, izq: 56, der: 12, arr: 14, abj: 30 };

  porMes = computed(() => {
    const totales = new Map<string, number>();
    for (const c of this.filtradas()) {
      if (c.estado !== 'activa') continue;
      const k = c.fecha.slice(0, 7);
      totales.set(k, (totales.get(k) || 0) + this.totalVisible(c));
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
    const barras = datos.map((d, i) => {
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

  private barraVertical(x: number, y: number, w: number, h: number): string {
    if (h <= 0) return '';
    const r = Math.min(4, w / 2, h);
    return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
  }

  private top(clave: (c: Compra) => { etiqueta: string; valor: number }[]): { etiqueta: string; valor: number; pct: number }[] {
    const m = new Map<string, number>();
    for (const c of this.filtradas()) {
      if (c.estado !== 'activa') continue;
      for (const x of clave(c)) m.set(x.etiqueta, (m.get(x.etiqueta) || 0) + x.valor);
    }
    let filas = [...m.entries()].map(([etiqueta, valor]) => ({ etiqueta, valor })).filter(f => f.valor > 0).sort((a, b) => b.valor - a.valor);
    if (filas.length > 8) {
      const otros = filas.slice(7).reduce((s, f) => s + f.valor, 0);
      filas = [...filas.slice(0, 7), { etiqueta: `Otros (${filas.length - 7})`, valor: otros }];
    }
    const max = Math.max(0, ...filas.map(f => f.valor));
    return filas.map(f => ({ ...f, pct: max ? (f.valor / max) * 100 : 0 }));
  }

  porConcepto = computed(() => this.top(c => c.items.filter(i => !this.fConcepto() || i.concepto === this.fConcepto()).map(i => ({ etiqueta: i.concepto, valor: i.total }))));
  porProveedor = computed(() => this.top(c => [{ etiqueta: c.proveedor, valor: this.totalVisible(c) }]));

  filtrarDesdeGrafico(tipo: 'concepto' | 'proveedor', etiqueta: string): void {
    if (etiqueta.startsWith('Otros (')) return;
    if (tipo === 'concepto') this.fConcepto.set(this.fConcepto() === etiqueta ? '' : etiqueta);
    else this.fProveedor.set(this.fProveedor() === etiqueta ? '' : etiqueta);
  }

  dinero(n: number): string { return Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  corto(n: number): string { return n >= 1000 ? (n / 1000).toLocaleString('en-US', { maximumFractionDigits: 1 }) + 'k' : String(Math.round(n)); }

  // --- Mapa de calor ----------------------------------------------------------
  puntosFincas = computed<PuntoFinca[]>(() => {
    const m = new Map<number, PuntoFinca>();
    for (const c of this.filtradas()) {
      if (c.estado !== 'activa' || !c.id_finca) continue;
      let lat = c.lat, lng = c.lng;
      if (lat == null || lng == null) {
        const pol = leerPoligono(c.poligono_finca);
        if (pol.length >= 3) { lat = pol.reduce((a, p) => a + p[0], 0) / pol.length; lng = pol.reduce((a, p) => a + p[1], 0) / pol.length; }
      }
      if (lat == null || lng == null) continue;
      const p = m.get(c.id_finca) || { id_finca: c.id_finca, finca: c.nombre_finca || 'Finca', region: c.region, lat, lng, valor: 0, compras: 0, monto: 0, reses: 0, conceptos: new Map<string, number>() };
      p.compras++;
      p.monto += this.totalVisible(c);
      p.reses += c.origen === 'ganado' ? c.reses : 0;
      for (const i of c.items) if (!this.fConcepto() || i.concepto === this.fConcepto()) p.conceptos.set(i.concepto, (p.conceptos.get(i.concepto) || 0) + i.total);
      m.set(c.id_finca, p);
    }
    const med = this.medida();
    return [...m.values()].map(p => ({ ...p, valor: med === 'monto' ? p.monto : med === 'compras' ? p.compras : p.reses })).filter(p => p.valor > 0);
  });

  sinUbicacion = computed(() => this.filtradas().filter(c => c.estado === 'activa' && (!c.id_finca ||
    ((c.lat == null || c.lng == null) && leerPoligono(c.poligono_finca).length < 3))).length);

  rankingRegiones = computed(() => {
    const m = new Map<string, { region: string; valor: number; compras: number; fincas: Set<number> }>();
    for (const p of this.puntosFincas()) {
      const r = m.get(p.region) || { region: p.region, valor: 0, compras: 0, fincas: new Set<number>() };
      r.valor += p.valor; r.compras += p.compras; r.fincas.add(p.id_finca);
      m.set(p.region, r);
    }
    const filas = [...m.values()].sort((a, b) => b.valor - a.valor);
    const max = Math.max(0, ...filas.map(f => f.valor));
    return filas.map(f => ({ region: f.region, valor: f.valor, compras: f.compras, fincas: f.fincas.size, pct: max ? (f.valor / max) * 100 : 0 }));
  });
  rankingFincas = computed(() => [...this.puntosFincas()].sort((a, b) => b.valor - a.valor));

  valorMedida(n: number): string {
    const med = this.medida();
    return med === 'monto' ? 'B/. ' + this.dinero(n) : med === 'reses' ? n + ' res(es)' : String(n);
  }

  private valorCorto(n: number): string {
    const med = this.medida();
    if (med !== 'monto') return med === 'reses' ? n + ' res.' : String(n);
    return 'B/. ' + (n >= 1000 ? (n / 1000).toLocaleString('en-US', { maximumFractionDigits: 1 }) + 'k' : Math.round(n).toLocaleString('en-US'));
  }

  private esc(t: string): string {
    return String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
  }

  private encuadrar(): void {
    const pts = this.puntosFincas();
    if (!this.mapa || !pts.length) return;
    this.mapa.fitBounds(L.latLngBounds(pts.map(p => [p.lat, p.lng] as L.LatLngTuple)), { padding: [50, 50], maxZoom: 12 });
  }

  private dibujarFocos(): void {
    if (!this.mapa || !this.capa) return;
    this.capa.clearLayers();
    const focos = agruparPorZoom(this.mapa, this.puntosFincas());
    const max = Math.max(0, ...focos.map(f => f.valor));
    for (const f of focos) {
      const unica = f.miembros.length === 1 ? f.miembros[0] : null;
      const conceptos = new Map<string, number>();
      f.miembros.forEach(m => m.conceptos.forEach((v, k) => conceptos.set(k, (conceptos.get(k) || 0) + v)));
      const lista = [...conceptos.entries()].sort((a, b) => b[1] - a[1]);
      const lineas = lista.slice(0, 3).map(([k, v]) => `<span class="tc-prod">${this.esc(k)}: B/. ${this.dinero(v)}</span>`);
      if (lista.length > 3) lineas.push(`<span class="tc-prod">+${lista.length - 3} concepto(s) más</span>`);
      const etiqueta = `<strong class="tc-titulo">${unica ? this.esc(unica.finca) : f.miembros.length + ' fincas'}</strong>${lineas.join('')}<span class="tc-valor">${this.valorCorto(f.valor)}</span>`;
      const detalle = (unica ? `<b>${this.esc(unica.finca)}</b><br>${this.esc(unica.region)}` : `<b>${f.miembros.length} fincas</b>`) +
        `<br>Compras: ${f.miembros.reduce((a, m) => a + m.compras, 0)}<br>Monto: B/. ${this.dinero(f.miembros.reduce((a, m) => a + m.monto, 0))}` +
        (unica ? '' : '<br><i>Acerque el mapa para separar las fincas.</i>');
      dibujarFoco(this.capa, [f.lat, f.lng], max ? f.valor / max : 0, etiqueta, detalle,
        !!unica && unica.id_finca === this.fincaElegida(),
        () => {
          if (unica) this.fincaElegida.set(unica.id_finca);
          else this.mapa?.setView([f.lat, f.lng], Math.min((this.mapa?.getZoom() || 7) + 2, 16));
        });
    }
  }

  irAFinca(p: PuntoFinca): void { this.fincaElegida.set(p.id_finca); this.mapa?.setView([p.lat, p.lng], 13); }
  irARegion(region: string): void {
    const pts = this.puntosFincas().filter(p => p.region === region);
    if (this.mapa && pts.length) this.mapa.fitBounds(L.latLngBounds(pts.map(p => [p.lat, p.lng] as L.LatLngTuple)), { padding: [50, 50], maxZoom: 12 });
  }
  verTodo(): void { this.fincaElegida.set(null); this.encuadrar(); }

  async alternarMaximizado(): Promise<void> {
    const caja = this.cajaMapa?.nativeElement;
    if (document.fullscreenElement) { await document.exitFullscreen().catch(() => {}); return; }
    if (!this.maximizado() && caja?.requestFullscreen) {
      try { await caja.requestFullscreen(); return; } catch { /* respaldo CSS */ }
    }
    this.fijarMaximizado(!this.maximizado());
  }
  private fijarMaximizado(v: boolean): void {
    this.maximizado.set(v);
    document.body.classList.toggle('pa-mapa-abierto', v && !document.fullscreenElement);
    setTimeout(() => { this.mapa?.invalidateSize(); this.dibujarFocos(); }, 120);
  }
  @HostListener('document:fullscreenchange')
  alCambiarPantallaCompleta(): void {
    const caja = this.cajaMapa?.nativeElement;
    if (caja) this.fijarMaximizado(document.fullscreenElement === caja);
  }
  @HostListener('document:keydown.escape')
  alEscape(): void {
    if (this.maximizado() && !document.fullscreenElement) this.fijarMaximizado(false);
  }

  // --- Detalle y exportación --------------------------------------------------
  alternar(c: Compra): void { this.abierta.set(this.abierta() === c.id ? null : c.id); }

  async comprobante(c: Compra): Promise<void> {
    if (!c.id_venta) return;
    try {
      await verComprobanteAdjunto(environment.apiUrl, c.id_venta);
    } catch (e: any) {
      avisar(e.message || 'No se pudo generar el comprobante.', 'error');
    }
  }

  exportar(): void {
    const esc = (t: any) => `"${String(t ?? '').replace(/"/g, '""')}"`;
    const filas = [['Fecha', 'Tipo', 'Origen', 'Proveedor', 'Region', 'Finca', 'Pago', 'Estado', 'Concepto', 'Detalle', 'Cantidad', 'Unidad', 'Peso kg', 'Total']];
    for (const c of this.lista()) {
      for (const i of c.items) {
        filas.push([c.fecha, c.origen, FUENTE_TEXTO[c.fuente] || c.fuente, c.proveedor, c.region, c.nombre_finca || '', this.textoPago(c), c.estado,
          i.concepto, i.descripcion, String(i.cantidad ?? ''), i.unidad || '', i.peso != null ? String(i.peso) : '', i.total.toFixed(2)]);
      }
    }
    const csv = '﻿' + filas.map(f => f.map(esc).join(';')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `compras_${this.desde()}_${this.hasta()}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
