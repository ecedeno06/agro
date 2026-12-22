import { Component, OnInit, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { CuotasResumenComponent } from '../cuotas-resumen/cuotas-resumen.component';
import { TarjetaGuiaComponent } from '../../core/guia/tarjeta-guia.component';
import { UsoIaComponent } from '../../core/ia/uso-ia.component';
import { environment } from '../../../environments/environment';

interface FincaResumen {
  id_finca: number;
  nombre_finca?: string;
  tamano?: number | string | null;
  nombre_tipo_produccion?: string | null;
  nombre_producto?: string | null;
}
interface FilaProduccion { producto: string; unidad: string; region: string; cantidad: number; valor: number; registros: number; }
interface FilaGanado { region: string; sexo: 'M' | 'H'; edad: string; cabezas: number; }
interface FilaLote { region: string; tipo?: 'engorde' | 'postura'; lotes: number; animales: number; }
interface MesCuota { anio: number; mes: number; cuota: number; total: number; saldo: number; pagado: number; vencimiento: string; estado: string; }
interface Barra { etiqueta: string; valor: number; pct: number; texto: string; ayuda: string; }

type GrupoCuota = 'al_dia' | 'pendiente' | 'futura';

const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const EDADES: { clave: string; texto: string }[] = [
  { clave: '0-1', texto: 'Menos de 1 año' },
  { clave: '1-2', texto: '1 a 2 años' },
  { clave: '2-3', texto: '2 a 3 años' },
  { clave: '3-5', texto: '3 a 5 años' },
  { clave: '5+', texto: 'Más de 5 años' },
  { clave: 'sin_fecha', texto: 'Sin fecha de nacimiento' }
];

@Component({
  selector: 'app-monitoreo',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, CuotasResumenComponent, TarjetaGuiaComponent, UsoIaComponent],
  templateUrl: './monitoreo.component.html',
  styleUrls: ['./monitoreo.component.scss']
})
export class MonitoreoComponent implements OnInit {
  private readonly apiBaseUrl = environment.apiUrl;
  readonly edades = EDADES;

  loading = signal(true);
  error = signal('');
  private fincas = signal<FincaResumen[]>([]);

  totalFincas = computed(() => this.fincas().length);
  hectareasTotales = computed(() => this.fincas().reduce((acc, f) => acc + (Number(f.tamano) || 0), 0));
  fincasConProduccion = computed(() => this.fincas().filter(f => f.nombre_tipo_produccion || f.nombre_producto).length);

  // ---------------- Producción ----------------
  readonly periodos = [
    { v: 'mes', t: 'Este mes' },
    { v: '3m', t: 'Últimos 3 meses' },
    { v: '12m', t: 'Últimos 12 meses' }
  ];
  periodo = signal('12m');
  cargandoProd = signal(true);
  produccion = signal<FilaProduccion[]>([]);
  fProducto = signal('');

  productos = computed(() => [...new Set(this.produccion().map(f => this.claveProducto(f)))].sort());

  /** Producción por producto: cantidad en su unidad; barras ordenadas por valor estimado. */
  porProducto = computed<Barra[]>(() => {
    const m = new Map<string, { cantidad: number; valor: number; unidad: string; registros: number }>();
    for (const f of this.produccion()) {
      const k = this.claveProducto(f);
      const a = m.get(k) || { cantidad: 0, valor: 0, unidad: f.unidad, registros: 0 };
      a.cantidad += f.cantidad; a.valor += f.valor; a.registros += f.registros;
      m.set(k, a);
    }
    const lista = [...m.entries()].sort((a, b) => b[1].valor - a[1].valor || b[1].cantidad - a[1].cantidad);
    // Cada producto tiene su unidad: la barra compara el valor estimado; el texto muestra la cantidad.
    const usarValor = lista.some(([, a]) => a.valor > 0);
    const max = Math.max(1, ...lista.map(([, a]) => usarValor ? a.valor : a.cantidad));
    return lista.map(([k, a]) => ({
      etiqueta: k,
      valor: a.cantidad,
      pct: ((usarValor ? a.valor : a.cantidad) / max) * 100,
      texto: `${this.num(a.cantidad)} ${a.unidad}`.trim(),
      ayuda: `${k}: ${this.num(a.cantidad)} ${a.unidad} · ${a.registros} registro(s)` + (a.valor > 0 ? ` · valor estimado B/. ${this.dinero(a.valor)}` : '')
    }));
  });
  /** Las barras por producto comparan valor (si hay precios) porque las unidades no se pueden sumar. */
  productoPorValor = computed(() => this.produccion().some(f => f.valor > 0));

  /** Producción por región: si hay producto elegido, en su unidad; si no, valor estimado en B/. */
  porRegion = computed<Barra[]>(() => {
    const p = this.fProducto();
    const m = new Map<string, { cantidad: number; valor: number; unidad: string }>();
    for (const f of this.produccion()) {
      if (p && this.claveProducto(f) !== p) continue;
      const a = m.get(f.region) || { cantidad: 0, valor: 0, unidad: f.unidad };
      a.cantidad += f.cantidad; a.valor += f.valor;
      m.set(f.region, a);
    }
    const porValor = !p;
    const lista = [...m.entries()].map(([k, a]) => ({ k, v: porValor ? a.valor : a.cantidad, a }))
      .sort((x, y) => y.v - x.v);
    const max = Math.max(1, ...lista.map(x => x.v));
    return lista.map(x => ({
      etiqueta: x.k,
      valor: x.v,
      pct: (x.v / max) * 100,
      texto: porValor ? `B/. ${this.dinero(x.v)}` : `${this.num(x.v)} ${x.a.unidad}`.trim(),
      ayuda: porValor ? `${x.k}: valor estimado B/. ${this.dinero(x.v)}` : `${x.k}: ${this.num(x.v)} ${x.a.unidad}`
    }));
  });

  // ---------------- Ganado ----------------
  cargandoGanado = signal(true);
  ganado = signal<FilaGanado[]>([]);
  fRegionGanado = signal('');
  hoverGanado = signal<string | null>(null);

  totalCabezas = computed(() => this.ganado().reduce((s, f) => s + f.cabezas, 0));
  cerdos = signal<FilaLote[]>([]);
  aves = signal<FilaLote[]>([]);
  totalCerdos = computed(() => this.cerdos().reduce((s, f) => s + f.animales, 0));
  totalAves = computed(() => this.aves().reduce((s, f) => s + f.animales, 0));
  lotesCerdos = computed(() => this.cerdos().reduce((s, f) => s + f.lotes, 0));
  lotesAves = computed(() => this.aves().reduce((s, f) => s + f.lotes, 0));
  /** Reses, cerdos y aves por región, todas en la misma escala (el animal con más cabezas marca el 100 %). */
  animalesPorRegion = computed(() => {
    type R = { M: number; H: number; cerdos: number; lc: number; engorde: number; postura: number; la: number };
    const m = new Map<string, R>();
    const de = (r: string) => { let a = m.get(r); if (!a) { a = { M: 0, H: 0, cerdos: 0, lc: 0, engorde: 0, postura: 0, la: 0 }; m.set(r, a); } return a; };
    for (const f of this.ganado()) de(f.region)[f.sexo] += f.cabezas;
    for (const f of this.cerdos()) { const a = de(f.region); a.cerdos += f.animales; a.lc += f.lotes; }
    for (const f of this.aves()) { const a = de(f.region); a[f.tipo === 'postura' ? 'postura' : 'engorde'] += f.animales; a.la += f.lotes; }
    const lista = [...m.entries()].map(([region, a]) => ({ region, ...a, reses: a.M + a.H, aves: a.engorde + a.postura }));
    const max = Math.max(1, ...lista.flatMap(x => [x.reses, x.cerdos, x.aves]));
    const pct = (n: number) => (n / max) * 100;
    return lista.sort((x, y) => (y.reses + y.cerdos + y.aves) - (x.reses + x.cerdos + x.aves))
      .map(x => ({ ...x, pctM: pct(x.M), pctH: pct(x.H), pctC: pct(x.cerdos), pctA: pct(x.aves) }));
  });
  ganadoPorRegion = computed(() => {
    const m = new Map<string, { M: number; H: number }>();
    for (const f of this.ganado()) {
      const a = m.get(f.region) || { M: 0, H: 0 };
      a[f.sexo] += f.cabezas;
      m.set(f.region, a);
    }
    const lista = [...m.entries()].map(([region, a]) => ({ region, M: a.M, H: a.H, total: a.M + a.H }))
      .sort((x, y) => y.total - x.total);
    const max = Math.max(1, ...lista.map(x => x.total));
    return lista.map(x => ({ ...x, pctM: (x.M / max) * 100, pctH: (x.H / max) * 100 }));
  });
  /** Pirámide de edades (machos a la izquierda, hembras a la derecha) de la región elegida. */
  piramide = computed(() => {
    const r = this.fRegionGanado();
    const filas = EDADES.map(e => ({ ...e, M: 0, H: 0 }));
    for (const f of this.ganado()) {
      if (r && f.region !== r) continue;
      const fila = filas.find(x => x.clave === f.edad);
      if (fila) fila[f.sexo] += f.cabezas;
    }
    const visibles = filas.filter(x => x.clave !== 'sin_fecha' || x.M + x.H > 0);
    const max = Math.max(1, ...visibles.map(x => Math.max(x.M, x.H)));
    return visibles.map(x => ({ ...x, pctM: (x.M / max) * 100, pctH: (x.H / max) * 100 }));
  });
  /** Enlace a Mis Reses con el sexo, el rango de edad y la región elegida. */
  paramsEdad(sexo: 'M' | 'H', edad: string): Record<string, string> {
    const p: Record<string, string> = { sexo, edad };
    if (this.fRegionGanado()) p['region'] = this.fRegionGanado();
    return p;
  }
  totalesPiramide = computed(() => this.piramide().reduce((a, x) => ({ M: a.M + x.M, H: a.H + x.H }), { M: 0, H: 0 }));

  // ---------------- Cuotas (las propias, si es asociado) ----------------
  cargandoCuotas = signal(true);
  esAsociado = signal(false);
  nombreCapitulo = signal('');
  mesesCuota = signal<MesCuota[]>([]);
  deudaVencida = signal(0);
  proximoPago = signal<{ vencimiento: string; monto: number } | null>(null);

  readonly gruposCuota: { clave: GrupoCuota; texto: string; icono: string; color: string; ayuda: string }[] = [
    { clave: 'al_dia', texto: 'Al día', icono: '✓', color: '#0aac23', ayuda: 'Meses pagados (incluye adelantados)' },
    { clave: 'pendiente', texto: 'Pendientes', icono: '!', color: '#fbb315', ayuda: 'Meses vencidos o del mes en curso sin pagar completo' },
    { clave: 'futura', texto: 'Futuras', icono: '○', color: 'var(--viz-neutro)', ayuda: 'Meses que aún no llegan' }
  ];

  private grupoDe(m: MesCuota): GrupoCuota | null {
    if (m.estado === 'pagado' || m.estado === 'adelantado') return 'al_dia';
    if (m.estado === 'futuro') return 'futura';
    if (m.estado === 'sin_cuota') return null;
    return 'pendiente';
  }
  resumenCuotas = computed(() => {
    const r: Record<GrupoCuota, { meses: number; monto: number; vencidos: number }> = {
      al_dia: { meses: 0, monto: 0, vencidos: 0 }, pendiente: { meses: 0, monto: 0, vencidos: 0 }, futura: { meses: 0, monto: 0, vencidos: 0 }
    };
    for (const m of this.mesesCuota()) {
      const g = this.grupoDe(m);
      if (!g) continue;
      r[g].meses++;
      r[g].monto += g === 'al_dia' ? m.pagado : m.saldo;
      if (g === 'pendiente' && (m.estado === 'vencido' || m.estado === 'parcial_vencido')) r[g].vencidos++;
    }
    return r;
  });
  maxMesesCuota = computed(() => {
    const r = this.resumenCuotas();
    return Math.max(1, r.al_dia.meses, r.pendiente.meses, r.futura.meses);
  });
  /** Tira de meses (últimos 12 + próximos), cada uno con su estado. */
  tiraCuotas = computed(() => this.mesesCuota()
    .filter(m => this.grupoDe(m))
    .slice(-18)
    .map(m => {
      const g = this.grupoDe(m)!;
      const def = this.gruposCuota.find(x => x.clave === g)!;
      return {
        etiqueta: `${MESES[m.mes - 1]} ${String(m.anio).slice(2)}`,
        grupo: g, color: def.color, icono: def.icono,
        ayuda: `${MESES[m.mes - 1]} ${m.anio}: ${def.texto}` + (m.saldo > 0 ? ` · saldo B/. ${this.dinero(m.saldo)}` : ` · pagado B/. ${this.dinero(m.pagado)}`) + ` · vence ${m.vencimiento}`
      };
    }));

  ngOnInit(): void {
    this.cargarResumen();
    this.cargarProduccion();
    this.cargarGanado();
    this.cargarCuotas();
  }

  cambiarPeriodo(v: string): void {
    this.periodo.set(v);
    this.cargarProduccion();
  }

  private rangoPeriodo(): { desde: string; hasta: string } {
    const hoy = new Date();
    const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const hasta = iso(hoy);
    if (this.periodo() === 'mes') return { desde: iso(new Date(hoy.getFullYear(), hoy.getMonth(), 1)), hasta };
    const meses = this.periodo() === '3m' ? 3 : 12;
    return { desde: iso(new Date(hoy.getFullYear(), hoy.getMonth() - meses, hoy.getDate() + 1)), hasta };
  }

  private async cargarResumen(): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    try {
      const response = await fetch(`${this.apiBaseUrl}/fincas`, { headers: this.getAuthHeaders() });
      if (!response.ok) throw new Error('No se pudo cargar el resumen de fincas');
      const data = await response.json();
      this.fincas.set(Array.isArray(data) ? data : []);
    } catch (e: any) {
      this.error.set(e.message || 'Error de conexion');
    } finally {
      this.loading.set(false);
    }
  }

  private async cargarProduccion(): Promise<void> {
    this.cargandoProd.set(true);
    try {
      const { desde, hasta } = this.rangoPeriodo();
      const r = await fetch(`${this.apiBaseUrl}/monitoreo/produccion?desde=${desde}&hasta=${hasta}`, { headers: this.getAuthHeaders() });
      const d = r.ok ? await r.json() : { filas: [] };
      this.produccion.set(d.filas || []);
      if (this.fProducto() && !this.productos().includes(this.fProducto())) this.fProducto.set('');
    } catch {
      this.produccion.set([]);
    } finally {
      this.cargandoProd.set(false);
    }
  }

  private async cargarGanado(): Promise<void> {
    this.cargandoGanado.set(true);
    try {
      const r = await fetch(`${this.apiBaseUrl}/monitoreo/ganado`, { headers: this.getAuthHeaders() });
      const d = r.ok ? await r.json() : { filas: [] };
      this.ganado.set(d.filas || []);
      this.cerdos.set(d.cerdos || []);
      this.aves.set(d.aves || []);
    } catch {
      this.ganado.set([]);
    } finally {
      this.cargandoGanado.set(false);
    }
  }

  private async cargarCuotas(): Promise<void> {
    this.cargandoCuotas.set(true);
    try {
      const r = await fetch(`${this.apiBaseUrl}/mis-cuotas/estado`, { headers: this.getAuthHeaders() });
      if (!r.ok) return;
      const d = await r.json();
      if (!d.capitulos?.length) return;
      this.esAsociado.set(true);
      this.nombreCapitulo.set(d.capitulos.find((c: any) => c.id_capitulo === d.id_capitulo)?.nombre_capitulo || '');
      this.mesesCuota.set(d.meses || []);
      this.deudaVencida.set(Number(d.resumen?.deuda_vencida) || 0);
      this.proximoPago.set(d.resumen?.proximo || d.proximo || null);
    } catch {
      /* sin cuotas */
    } finally {
      this.cargandoCuotas.set(false);
    }
  }

  filtrarRegionGanado(region: string): void {
    this.fRegionGanado.set(this.fRegionGanado() === region ? '' : region);
  }

  private claveProducto(f: FilaProduccion): string { return f.producto; }
  num(v: number): string { return new Intl.NumberFormat('es-PA', { maximumFractionDigits: 2 }).format(v || 0); }
  dinero(v: number): string { return new Intl.NumberFormat('es-PA', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v || 0); }

  private getAuthHeaders(): Record<string, string> {
    const token = localStorage.getItem('agro_session_token');
    return {
      'Content-Type': 'application/json',
      ...(token ? { 'Authorization': `Bearer ${token}` } : {})
    };
  }
}
