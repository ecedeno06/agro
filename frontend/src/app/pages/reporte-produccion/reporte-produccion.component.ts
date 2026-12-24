import { Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild, computed, effect, inject, signal } from '@angular/core';
import { IaBotonComponent } from '../../core/ia/ia-boton.component';
import { IaService } from '../../core/ia/ia.service';
import * as L from 'leaflet';
import { GRADIENTE_CALOR, agruparPorZoom, crearMapaCalor, dibujarFoco } from '../../core/geo/mapa-calor.util';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { avisar, confirmar } from '../../core/avisos/avisos';
import { leerPoligono } from '../../core/geo/potreros-geo';

interface Fila {
  mes: string; id_finca: number; nombre_finca: string; id_propietario: number; lat: number | null; lng: number | null;
  tipo: string; producto: string; unidad: string;
  provincia: string; distrito: string; corregimiento: string;
  cantidad: number; valor: number; registros: number; demo: number; demo_mio?: number;
}
type Nivel = 'provincia' | 'distrito' | 'corregimiento';
interface ResReporte {
  id_res: number; sexo: 'M' | 'H'; categoria: string | null; proposito: string | null; origen: string; estado: string;
  id_finca: number; id_propietario: number; raza: string; peso: number | null;
  alta: string; baja: string | null; provincia: string; distrito: string; corregimiento: string;
  kg_venta: number | null; monto_venta: number | null; demo?: boolean; demo_mio?: boolean;
  nombre_finca: string; lat: number | null; lng: number | null;
}
interface FilaGan {
  sector: string; categoria: string; cabezas: number; hembras: number; machos: number; pesoProm: number;
  nacimientos: number; compras: number; ventas: number; bajas: number; tendencia: number; proyeccion: number;
}
/** Lotes de cerdos y aves (pestañas «Cerdos» y «Aves»). ev: v venta en pie, b baja, m matanza, p venta de pelados. */
interface EvLote { f: string; t: 'v' | 'b' | 'm' | 'p'; n: number; monto: number; }
interface LoteRep {
  id_lote: number; nombre: string; clase: string; cantidad: number; estado: string;
  id_finca: number; id_propietario: number; alta: string;
  provincia: string; distrito: string; corregimiento: string; nombre_finca: string; lat: number | null; lng: number | null;
  ev: EvLote[];
}
interface FilaLote {
  sector: string; clase: string; lotes: number; alCierre: number; entradas: number;
  ventas: number; montoVentas: number; bajas: number; mortalidad: number; tendencia: number; proyeccion: number;
}
type Rubro = 'productos' | 'ganaderia' | 'cerdos' | 'aves';
interface PuntoMes { mes: string; etiqueta: string; valor: number; proyectado: boolean; enCurso: boolean; }
interface FilaTabla {
  producto: string; unidad: string; tipo: string; sector: string; fincas: number;
  cantidad: number; valor: number; promedio: number; tendencia: number; proyCantidad: number; proyValor: number;
}

const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

interface PuntoMapa {
  id_finca: number; finca: string; sector: string; lat: number; lng: number; valor: number;
  lineas: string[]; detalle: string;
}

/**
 * Reporte de producción: por tipo de producto, producto y sector (provincia /
 * distrito / corregimiento), con proyección a N meses por tendencia lineal.
 * Acceso por Roles y Permisos; el backend acota: superadmin todo, adm/tesorero
 * su capítulo, asociado solo sus fincas.
 */
@Component({
  selector: 'app-reporte-produccion',
  standalone: true,
  imports: [CommonModule, FormsModule, IaBotonComponent],
  templateUrl: './reporte-produccion.component.html',
  styleUrls: ['./reporte-produccion.component.scss']
})
export class ReporteProduccionComponent implements OnInit, OnDestroy {
  private readonly api = environment.apiUrl;
  readonly hoy = new Date().toISOString().slice(0, 10);

  cargando = signal(true);
  error = signal('');
  filas = signal<Fila[]>([]);
  modo = signal<'global' | 'capitulo' | 'propio'>('capitulo');
  capitulos = signal<{ id_capitulo: number; nombre_capitulo: string }[]>([]);

  // Filtros
  readonly periodos = [
    { v: '6', t: 'Últimos 6 meses' }, { v: '12', t: 'Últimos 12 meses' },
    { v: '24', t: 'Últimos 24 meses' }, { v: '36', t: 'Últimos 36 meses' }, { v: 'custom', t: 'Personalizado' }
  ];
  readonly horizontes = [3, 6, 12, 18, 24];
  periodo = signal('12');
  desde = signal('');
  hasta = signal('');
  fCapitulo = signal('');
  fTipo = signal('');
  fProducto = signal('');
  fProvincia = signal('');
  fDistrito = signal('');
  fCorregimiento = signal('');
  nivel = signal<Nivel>('provincia');
  horizonte = signal(6);

  // Opciones dependientes
  tipos = computed(() => this.unicos(this.filas().map(f => f.tipo)));
  productos = computed(() => this.unicos(this.filas().filter(f => !this.fTipo() || f.tipo === this.fTipo()).map(f => f.producto)));
  /** Ubicaciones del rubro que se está viendo (productos o ganado). */
  private ubicaciones = computed<{ provincia: string; distrito: string; corregimiento: string }[]>(() =>
    this.rubro() === 'ganaderia' ? this.reses() : this.esLotes() ? this.lotesRubro() : this.filas());
  provincias = computed(() => this.unicos(this.ubicaciones().map(f => f.provincia)));
  distritos = computed(() => this.unicos(this.ubicaciones().filter(f => !this.fProvincia() || f.provincia === this.fProvincia()).map(f => f.distrito)));
  corregimientos = computed(() => this.unicos(this.ubicaciones()
    .filter(f => (!this.fProvincia() || f.provincia === this.fProvincia()) && (!this.fDistrito() || f.distrito === this.fDistrito()))
    .map(f => f.corregimiento)));

  /** Filas con los filtros aplicados. */
  datos = computed(() => this.filas().filter(f =>
    (!this.fTipo() || f.tipo === this.fTipo()) &&
    (!this.fProducto() || f.producto === this.fProducto()) &&
    (!this.fProvincia() || f.provincia === this.fProvincia()) &&
    (!this.fDistrito() || f.distrito === this.fDistrito()) &&
    (!this.fCorregimiento() || f.corregimiento === this.fCorregimiento())
  ));

  /** Con un solo producto se mide en su unidad; si no, en valor estimado (las unidades no se suman). */
  porCantidad = computed(() => !!this.fProducto());
  unidad = computed(() => this.datos()[0]?.unidad || '');
  private medida(f: { cantidad: number; valor: number }): number { return this.porCantidad() ? f.cantidad : f.valor; }
  textoMedida(v: number): string {
    if (this.rubro() === 'ganaderia') return `${this.num(v)} ${Math.round(v) === 1 ? 'cabeza' : 'cabezas'}`;
    if (this.esLotes()) return `${this.num(v)} ${this.nombreAnimal(v)}`;
    return this.porCantidad() ? `${this.num(v)} ${this.unidad()}`.trim() : `B/. ${this.dinero(v)}`;
  }
  corto(v: number): string {
    const a = Math.abs(v);
    const s = a >= 1e6 ? `${this.num(v / 1e6)} M` : a >= 1e3 ? `${this.num(v / 1e3)} k` : this.num(v);
    return this.porCantidad() || this.rubro() !== 'productos' ? s : `B/. ${s}`;
  }

  // ---------- Serie mensual y proyección ----------
  /** Meses del rango (con ceros donde no hubo registros). */
  private mesesRango = computed(() => {
    const [dy, dm] = (this.desdeEfectivo() || this.hoy).slice(0, 7).split('-').map(Number);
    const [hy, hm] = (this.hastaEfectivo() || this.hoy).slice(0, 7).split('-').map(Number);
    const lista: string[] = [];
    let y = dy, m = dm;
    while (y < hy || (y === hy && m <= hm)) {
      lista.push(`${y}-${String(m).padStart(2, '0')}`);
      m++; if (m > 12) { m = 1; y++; }
      if (lista.length > 120) break;
    }
    return lista;
  });

  serieHistorica = computed(() => {
    const suma = new Map<string, number>();
    for (const f of this.datos()) suma.set(f.mes, (suma.get(f.mes) || 0) + this.medida(f));
    const mesActual = this.hoy.slice(0, 7);
    return this.mesesRango().map(m => ({ mes: m, valor: suma.get(m) || 0, enCurso: m === mesActual }));
  });

  /** Regresión lineal sobre los meses completos (el mes en curso no cuenta: está incompleto). */
  private ajuste(valores: number[]): { a: number; b: number; n: number } {
    const n = valores.length;
    if (!n) return { a: 0, b: 0, n: 0 };
    if (n === 1) return { a: valores[0], b: 0, n };
    const mx = (n - 1) / 2;
    const my = valores.reduce((s, v) => s + v, 0) / n;
    let num = 0, den = 0;
    valores.forEach((v, i) => { num += (i - mx) * (v - my); den += (i - mx) ** 2; });
    const b = den ? num / den : 0;
    return { a: my - b * mx, b, n };
  }
  private valoresAjuste(serie: { valor: number; enCurso: boolean }[]): number[] {
    const completos = serie.filter(s => !s.enCurso).map(s => s.valor);
    // Desde el primer mes con producción (los ceros iniciales no son "producción cero")
    const i = completos.findIndex(v => v > 0);
    return i < 0 ? [] : completos.slice(i);
  }
  private proyectar(valores: number[], h: number): number[] {
    const { a, b, n } = this.ajuste(valores);
    if (!n) return Array(h).fill(0);
    return Array.from({ length: h }, (_, k) => Math.max(0, a + b * (n + k)));
  }

  serieCompleta = computed<PuntoMes[]>(() => {
    const hist = this.rubro() === 'ganaderia' ? this.serieInventario() : this.esLotes() ? this.serieLotes() : this.serieHistorica();
    const h = this.horizonte();
    const proy = this.proyectar(this.valoresAjuste(hist), h);
    const puntos: PuntoMes[] = hist.map(s => ({ mes: s.mes, etiqueta: this.etiquetaMes(s.mes), valor: s.valor, proyectado: false, enCurso: s.enCurso }));
    let [y, m] = (hist.length ? hist[hist.length - 1].mes : this.hoy.slice(0, 7)).split('-').map(Number);
    // Si el último mes es el actual (incompleto), la proyección empieza en el siguiente
    for (let k = 0; k < h; k++) {
      m++; if (m > 12) { m = 1; y++; }
      const mes = `${y}-${String(m).padStart(2, '0')}`;
      puntos.push({ mes, etiqueta: this.etiquetaMes(mes), valor: proy[k], proyectado: true, enCurso: false });
    }
    return puntos;
  });

  kpis = computed(() => {
    const d = this.datos();
    const hist = this.serieHistorica();
    const valores = this.valoresAjuste(hist);
    const { b } = this.ajuste(valores);
    const promedio = valores.length ? valores.reduce((s, v) => s + v, 0) / valores.length : 0;
    const proy = this.serieCompleta().filter(p => p.proyectado).reduce((s, p) => s + p.valor, 0);
    return {
      total: d.reduce((s, f) => s + this.medida(f), 0),
      registros: d.reduce((s, f) => s + f.registros, 0),
      fincas: new Set(d.map(f => f.id_finca)).size,
      productores: new Set(d.map(f => f.id_propietario)).size,
      promedio,
      tendencia: promedio ? (b / promedio) * 100 : 0,
      proyeccion: proy
    };
  });

  // =================== GANADERÍA ===================
  rubro = signal<Rubro>('productos');
  reses = signal<ResReporte[]>([]);
  fCategoria = signal('');
  fSexo = signal('');
  fProposito = signal('');
  fRaza = signal('');
  readonly nombresCategoria: Record<string, string> = { ternero: 'Ternero', ternera: 'Ternera', novillo: 'Novillo', novilla: 'Novilla', vaca: 'Vaca', toro: 'Toro', buey: 'Buey' };
  readonly nombresProposito: Record<string, string> = { carne: 'Carne', leche: 'Leche', doble: 'Doble propósito', reproduccion: 'Reproducción' };
  categoria(r: ResReporte): string { return this.nombresCategoria[r.categoria || ''] || (r.sexo === 'H' ? 'Hembra sin categoría' : 'Macho sin categoría'); }
  proposito(r: ResReporte): string { return this.nombresProposito[r.proposito || ''] || 'Sin propósito'; }

  categorias = computed(() => this.unicos(this.reses().map(r => this.categoria(r))));
  propositos = computed(() => this.unicos(this.reses().map(r => this.proposito(r))));
  razas = computed(() => this.unicos(this.reses().map(r => r.raza)));

  resesFiltradas = computed(() => this.reses().filter(r =>
    (!this.fCategoria() || this.categoria(r) === this.fCategoria()) &&
    (!this.fSexo() || r.sexo === this.fSexo()) &&
    (!this.fProposito() || this.proposito(r) === this.fProposito()) &&
    (!this.fRaza() || r.raza === this.fRaza()) &&
    (!this.fProvincia() || r.provincia === this.fProvincia()) &&
    (!this.fDistrito() || r.distrito === this.fDistrito()) &&
    (!this.fCorregimiento() || r.corregimiento === this.fCorregimiento())
  ));

  /** Último día de un mes 'YYYY-MM' (o hoy si es el mes en curso). */
  private finDeMes(m: string): string {
    const [y, mm] = m.split('-').map(Number);
    const fin = `${m}-${String(new Date(y, mm, 0).getDate()).padStart(2, '0')}`;
    return fin > this.hoy ? this.hoy : fin;
  }
  private activaAl(r: ResReporte, fecha: string): boolean { return r.alta <= fecha && (!r.baja || r.baja > fecha); }

  /** Inventario (cabezas) al cierre de cada mes. */
  private inventarioMensual(lista: ResReporte[]): { mes: string; valor: number; enCurso: boolean }[] {
    const mesActual = this.hoy.slice(0, 7);
    return this.mesesRango().map(m => {
      const fin = this.finDeMes(m);
      return { mes: m, valor: lista.filter(r => this.activaAl(r, fin)).length, enCurso: m === mesActual };
    });
  }
  serieInventario = computed(() => this.inventarioMensual(this.resesFiltradas()));

  /** Movimientos del período: nacimientos, compras, ventas y bajas. */
  private movimientos(lista: ResReporte[]) {
    const d = this.desde(), h = this.hasta();
    const en = (f: string | null) => !!f && f >= d && f <= h;
    const vendidas = lista.filter(r => r.estado === 'vendida' && en(r.baja));
    return {
      nacimientos: lista.filter(r => r.origen === 'nacida' && en(r.alta)).length,
      compras: lista.filter(r => r.origen !== 'nacida' && en(r.alta)).length,
      ventas: vendidas.length,
      kgVendidos: vendidas.reduce((s, r) => s + (r.kg_venta || 0), 0),
      montoVentas: vendidas.reduce((s, r) => s + (r.monto_venta || 0), 0),
      muertes: lista.filter(r => r.estado === 'muerta' && en(r.baja)).length,
      robos: lista.filter(r => r.estado === 'robada' && en(r.baja)).length,
      traslados: lista.filter(r => r.estado === 'trasladada' && en(r.baja)).length
    };
  }
  /** Reses activas al cierre del período. */
  private activasAlFinal(lista: ResReporte[]): ResReporte[] {
    const fin = this.hasta() > this.hoy ? this.hoy : this.hasta();
    return lista.filter(r => this.activaAl(r, fin));
  }

  kpisGan = computed(() => {
    const lista = this.resesFiltradas();
    const activas = this.activasAlFinal(lista);
    const conPeso = activas.filter(r => r.peso && r.peso > 0);
    const valores = this.valoresAjuste(this.serieInventario());
    const { b } = this.ajuste(valores);
    const promedio = valores.length ? valores.reduce((s, v) => s + v, 0) / valores.length : 0;
    const proy = this.serieCompleta().filter(p => p.proyectado);
    const mov = this.movimientos(lista);
    return {
      cabezas: activas.length,
      hembras: activas.filter(r => r.sexo === 'H').length,
      machos: activas.filter(r => r.sexo === 'M').length,
      pesoTotal: conPeso.reduce((s, r) => s + (r.peso || 0), 0),
      pesoProm: conPeso.length ? conPeso.reduce((s, r) => s + (r.peso || 0), 0) / conPeso.length : 0,
      fincas: new Set(activas.map(r => r.id_finca)).size,
      productores: new Set(activas.map(r => r.id_propietario)).size,
      tendencia: promedio ? (b / promedio) * 100 : 0,
      variacion: b,
      proyeccion: proy.length ? proy[proy.length - 1].valor : 0,
      ...mov
    };
  });

  private hbarrasGan(clave: (r: ResReporte) => string) {
    const m = new Map<string, { H: number; M: number }>();
    for (const r of this.activasAlFinal(this.resesFiltradas())) {
      const k = clave(r);
      const a = m.get(k) || { H: 0, M: 0 };
      a[r.sexo] += 1;
      m.set(k, a);
    }
    const lista = [...m.entries()].map(([k, a]) => ({ k, total: a.H + a.M, ...a })).sort((x, y) => y.total - x.total);
    const max = Math.max(1, ...lista.map(x => x.total));
    return lista.map(x => ({
      etiqueta: x.k, pct: (x.total / max) * 100, pctH: (x.H / max) * 100, pctM: (x.M / max) * 100,
      texto: `${x.total} cab.`, sub: `${x.H} H · ${x.M} M`
    }));
  }
  ganPorCategoria = computed(() => this.hbarrasGan(r => this.categoria(r)));
  ganPorSector = computed(() => this.hbarrasGan(r => this.sectorDe(r)));
  ganPorRaza = computed(() => this.hbarrasGan(r => r.raza));
  ganPorProposito = computed(() => this.hbarrasGan(r => this.proposito(r)));

  // Tabla sector × categoría
  readonly columnasGan: { clave: keyof FilaGan; texto: string; num?: boolean }[] = [
    { clave: 'sector', texto: 'Sector' }, { clave: 'categoria', texto: 'Categoría' },
    { clave: 'cabezas', texto: 'Cabezas', num: true }, { clave: 'hembras', texto: 'Hembras', num: true }, { clave: 'machos', texto: 'Machos', num: true },
    { clave: 'pesoProm', texto: 'Peso prom.', num: true }, { clave: 'nacimientos', texto: 'Nacimientos', num: true },
    { clave: 'compras', texto: 'Compras', num: true }, { clave: 'ventas', texto: 'Ventas', num: true }, { clave: 'bajas', texto: 'Muertes/robos', num: true },
    { clave: 'tendencia', texto: 'Tendencia', num: true }, { clave: 'proyeccion', texto: 'Proyección', num: true }
  ];
  filtrosColGan = signal<Record<string, string>>({});
  ordenGan = signal<{ col: keyof FilaGan; asc: boolean }>({ col: 'cabezas', asc: false });

  tablaGan = computed<FilaGan[]>(() => {
    const h = this.horizonte();
    const grupos = new Map<string, ResReporte[]>();
    for (const r of this.resesFiltradas()) {
      const k = `${this.sectorDe(r)}|${this.categoria(r)}`;
      grupos.set(k, [...(grupos.get(k) || []), r]);
    }
    return [...grupos.entries()].map(([k, lista]) => {
      const [sector, categoria] = k.split('|');
      const activas = this.activasAlFinal(lista);
      const conPeso = activas.filter(r => r.peso && r.peso > 0);
      const vals = this.valoresAjuste(this.inventarioMensual(lista));
      const { b } = this.ajuste(vals);
      const prom = vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : 0;
      const proy = this.proyectar(vals, h);
      const mov = this.movimientos(lista);
      return {
        sector, categoria, cabezas: activas.length,
        hembras: activas.filter(r => r.sexo === 'H').length, machos: activas.filter(r => r.sexo === 'M').length,
        pesoProm: conPeso.length ? conPeso.reduce((s, r) => s + (r.peso || 0), 0) / conPeso.length : 0,
        nacimientos: mov.nacimientos, compras: mov.compras, ventas: mov.ventas, bajas: mov.muertes + mov.robos,
        tendencia: prom ? (b / prom) * 100 : 0,
        proyeccion: proy.length ? Math.round(proy[proy.length - 1]) : activas.length
      };
    });
  });
  tablaGanVisible = computed(() => {
    const fc = this.filtrosColGan();
    const { col, asc } = this.ordenGan();
    return this.tablaGan()
      .filter(r => Object.entries(fc).every(([k, v]) => !v || this.textoCeldaGan(r, k as keyof FilaGan).toLowerCase().includes(v.toLowerCase())))
      .sort((a, b) => {
        const x = a[col], y = b[col];
        const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
        return asc ? c : -c;
      });
  });
  textoCeldaGan(r: FilaGan, k: keyof FilaGan): string {
    if (k === 'pesoProm') return r.pesoProm ? `${this.num(r.pesoProm)} kg` : '—';
    if (k === 'tendencia') return `${r.tendencia >= 0 ? '+' : ''}${this.num(r.tendencia)}%/mes`;
    return String(r[k] ?? '');
  }
  ordenarGan(col: keyof FilaGan): void {
    const o = this.ordenGan();
    this.ordenGan.set({ col, asc: o.col === col ? !o.asc : false });
  }
  iconoOrdenGan(col: keyof FilaGan): string {
    const o = this.ordenGan();
    return o.col === col ? (o.asc ? '▲' : '▼') : '';
  }
  private senalGan(tipo: string) {
    return tipo === 'categoria' ? this.fCategoria : tipo === 'proposito' ? this.fProposito : tipo === 'raza' ? this.fRaza : null;
  }
  filtroGan(tipo: string): string { return this.senalGan(tipo)?.() || ''; }
  filtrarGan(tipo: string, valor: string): void {
    const sig = this.senalGan(tipo);
    if (sig) sig.set(sig() === valor ? '' : valor);
  }
  filtrarColGan(k: string, v: string): void { this.filtrosColGan.set({ ...this.filtrosColGan(), [k]: v }); }

  // =================== CERDOS Y AVES (por lotes) ===================
  lotesCerdos = signal<LoteRep[]>([]);
  lotesAves = signal<LoteRep[]>([]);
  fClase = signal('');
  esLotes = computed(() => this.rubro() === 'cerdos' || this.rubro() === 'aves');
  lotesRubro = computed(() => this.rubro() === 'aves' ? this.lotesAves() : this.rubro() === 'cerdos' ? this.lotesCerdos() : []);
  private readonly nombresClase: Record<string, string> = { compra: 'Comprados', camada: 'Camadas (nacidos)', engorde: 'Engorde', postura: 'Postura' };
  claseLote(l: LoteRep): string { return this.nombresClase[l.clase] || l.clase || 'Sin tipo'; }
  clases = computed(() => this.unicos(this.lotesRubro().map(l => this.claseLote(l))));
  /** «cerdo/cerdos» o «ave/aves» según la pestaña. */
  nombreAnimal(v = 2): string {
    const uno = Math.round(v) === 1;
    return this.rubro() === 'aves' ? (uno ? 'ave' : 'aves') : (uno ? 'cerdo' : 'cerdos');
  }

  lotesFiltrados = computed(() => this.lotesRubro().filter(l =>
    (!this.fClase() || this.claseLote(l) === this.fClase()) &&
    (!this.fProvincia() || l.provincia === this.fProvincia()) &&
    (!this.fDistrito() || l.distrito === this.fDistrito()) &&
    (!this.fCorregimiento() || l.corregimiento === this.fCorregimiento())
  ));

  /** Animales vivos del lote al cierre de `fecha` (antes de `fecha` si `antes`): entraron − ventas en pie − bajas − matanza. */
  private vivosLote(l: LoteRep, fecha: string, antes = false): number {
    const cuenta = (f: string) => antes ? f < fecha : f <= fecha;
    if (!cuenta(l.alta)) return 0;
    const salen = l.ev.filter(e => e.t !== 'p' && cuenta(e.f)).reduce((s, e) => s + e.n, 0);
    return Math.max(0, l.cantidad - salen);
  }
  private inventarioLotes(lista: LoteRep[]): { mes: string; valor: number; enCurso: boolean }[] {
    const mesActual = this.hoy.slice(0, 7);
    return this.mesesRango().map(m => {
      const fin = this.finDeMes(m);
      return { mes: m, valor: lista.reduce((s, l) => s + this.vivosLote(l, fin), 0), enCurso: m === mesActual };
    });
  }
  serieLotes = computed(() => this.inventarioLotes(this.lotesFiltrados()));
  private finPeriodo(): string { return this.hasta() > this.hoy ? this.hoy : this.hasta(); }

  /** Movimientos del período: entradas, ventas (en pie y pelados), bajas y matanza; mortalidad sobre lo que hubo. */
  private movLotes(lista: LoteRep[]) {
    const d = this.desde(), h = this.hasta();
    const en = (f: string) => f >= d && f <= h;
    let entradas = 0, ventas = 0, pelados = 0, montoVentas = 0, bajas = 0, matanza = 0, inicio = 0;
    const porClase = new Map<string, number>();
    for (const l of lista) {
      if (en(l.alta)) { entradas += l.cantidad; porClase.set(this.claseLote(l), (porClase.get(this.claseLote(l)) || 0) + l.cantidad); }
      inicio += this.vivosLote(l, d, true);
      for (const e of l.ev) {
        if (!en(e.f)) continue;
        if (e.t === 'v') { ventas += e.n; montoVentas += e.monto; }
        else if (e.t === 'p') { pelados += e.n; montoVentas += e.monto; }
        else if (e.t === 'b') bajas += e.n;
        else if (e.t === 'm') matanza += e.n;
      }
    }
    const base = inicio + entradas;
    return {
      entradas, ventas, pelados, montoVentas, bajas, matanza,
      mortalidad: base ? (bajas / base) * 100 : 0,
      entradasPor: [...porClase.entries()].map(([k, n]) => `${k.toLowerCase()} ${this.num(n)}`).join(' · ')
    };
  }

  kpisLotes = computed(() => {
    const lista = this.lotesFiltrados();
    const fin = this.finPeriodo();
    const vivos = lista.map(l => ({ l, n: this.vivosLote(l, fin) })).filter(x => x.n > 0);
    const valores = this.valoresAjuste(this.serieLotes());
    const { b } = this.ajuste(valores);
    const promedio = valores.length ? valores.reduce((s, v) => s + v, 0) / valores.length : 0;
    const proy = this.serieCompleta().filter(p => p.proyectado);
    return {
      alCierre: vivos.reduce((s, x) => s + x.n, 0),
      lotes: vivos.length,
      fincas: new Set(vivos.map(x => x.l.id_finca)).size,
      productores: new Set(vivos.map(x => x.l.id_propietario)).size,
      tendencia: promedio ? (b / promedio) * 100 : 0,
      variacion: b,
      proyeccion: proy.length ? proy[proy.length - 1].valor : 0,
      ...this.movLotes(lista)
    };
  });

  /** Barras por clave con los animales al cierre (solo los grupos que tienen animales). */
  private hbarrasLotes(clave: (l: LoteRep) => string) {
    const fin = this.finPeriodo();
    const m = new Map<string, { n: number; lotes: number }>();
    for (const l of this.lotesFiltrados()) {
      const n = this.vivosLote(l, fin);
      if (n <= 0) continue;
      const k = clave(l);
      const a = m.get(k) || { n: 0, lotes: 0 };
      a.n += n; a.lotes += 1;
      m.set(k, a);
    }
    const lista = [...m.entries()].sort((x, y) => y[1].n - x[1].n);
    const max = Math.max(1, ...lista.map(([, a]) => a.n));
    return lista.map(([k, a]) => ({ etiqueta: k, pct: (a.n / max) * 100, texto: this.textoMedida(a.n), sub: `${a.lotes} ${a.lotes === 1 ? 'lote' : 'lotes'}` }));
  }
  lotesPorClase = computed(() => this.hbarrasLotes(l => this.claseLote(l)));
  lotesPorSector = computed(() => this.hbarrasLotes(l => this.sectorDe(l)));

  // Tabla sector × tipo
  readonly columnasLotes: { clave: keyof FilaLote; texto: string; num?: boolean }[] = [
    { clave: 'sector', texto: 'Sector' }, { clave: 'clase', texto: 'Tipo' },
    { clave: 'lotes', texto: 'Lotes', num: true }, { clave: 'alCierre', texto: 'Al cierre', num: true },
    { clave: 'entradas', texto: 'Entradas', num: true }, { clave: 'ventas', texto: 'Vendidos', num: true },
    { clave: 'montoVentas', texto: 'Ventas B/.', num: true }, { clave: 'bajas', texto: 'Bajas', num: true },
    { clave: 'mortalidad', texto: 'Mortalidad', num: true }, { clave: 'tendencia', texto: 'Tendencia', num: true },
    { clave: 'proyeccion', texto: 'Proyección', num: true }
  ];
  filtrosColLotes = signal<Record<string, string>>({});
  ordenLotes = signal<{ col: keyof FilaLote; asc: boolean }>({ col: 'alCierre', asc: false });

  tablaLotes = computed<FilaLote[]>(() => {
    const h = this.horizonte();
    const fin = this.finPeriodo();
    const grupos = new Map<string, LoteRep[]>();
    for (const l of this.lotesFiltrados()) {
      const k = `${this.sectorDe(l)}|${this.claseLote(l)}`;
      grupos.set(k, [...(grupos.get(k) || []), l]);
    }
    return [...grupos.entries()].map(([k, lista]) => {
      const [sector, clase] = k.split('|');
      const alCierre = lista.reduce((s, l) => s + this.vivosLote(l, fin), 0);
      const vals = this.valoresAjuste(this.inventarioLotes(lista));
      const { b } = this.ajuste(vals);
      const prom = vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : 0;
      const proy = this.proyectar(vals, h);
      const mov = this.movLotes(lista);
      return {
        sector, clase, lotes: lista.filter(l => this.vivosLote(l, fin) > 0).length, alCierre,
        entradas: mov.entradas, ventas: mov.ventas + mov.pelados, montoVentas: mov.montoVentas, bajas: mov.bajas, mortalidad: mov.mortalidad,
        tendencia: prom ? (b / prom) * 100 : 0,
        proyeccion: proy.length ? Math.round(proy[proy.length - 1]) : alCierre
      };
    });
  });
  tablaLotesVisible = computed(() => {
    const fc = this.filtrosColLotes();
    const { col, asc } = this.ordenLotes();
    return this.tablaLotes()
      .filter(r => Object.entries(fc).every(([k, v]) => !v || this.textoCeldaLote(r, k as keyof FilaLote).toLowerCase().includes(v.toLowerCase())))
      .sort((a, b) => {
        const x = a[col], y = b[col];
        const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
        return asc ? c : -c;
      });
  });
  textoCeldaLote(r: FilaLote, k: keyof FilaLote): string {
    if (k === 'montoVentas') return r.montoVentas ? `B/. ${this.dinero(r.montoVentas)}` : '—';
    if (k === 'mortalidad') return `${this.num(r.mortalidad)} %`;
    if (k === 'tendencia') return `${r.tendencia >= 0 ? '+' : ''}${this.num(r.tendencia)}%/mes`;
    if (typeof r[k] === 'number') return this.num(r[k] as number);
    return String(r[k] ?? '');
  }
  ordenarLotes(col: keyof FilaLote): void {
    const o = this.ordenLotes();
    this.ordenLotes.set({ col, asc: o.col === col ? !o.asc : false });
  }
  iconoOrdenLotes(col: keyof FilaLote): string {
    const o = this.ordenLotes();
    return o.col === col ? (o.asc ? '▲' : '▼') : '';
  }
  filtrarColLotes(k: string, v: string): void { this.filtrosColLotes.set({ ...this.filtrosColLotes(), [k]: v }); }

  /** Título de la pestaña de lotes para el gráfico, el mapa y el PDF. */
  tituloAnimales(): string { return this.rubro() === 'aves' ? 'Aves' : 'Cerdos'; }

  // Geometría del gráfico mensual
  readonly G = { w: 720, h: 250, izq: 60, der: 12, arr: 16, abj: 30 };
  hoverMes = signal<number | null>(null);
  grafico = computed(() => {
    const datos = this.serieCompleta();
    const { w, h, izq, der, arr, abj } = this.G;
    const ticks = this.escala(Math.max(0, ...datos.map(d => d.valor)));
    const max = ticks[ticks.length - 1];
    const anchoArea = w - izq - der, altoArea = h - arr - abj;
    const paso = datos.length ? anchoArea / datos.length : anchoArea;
    const ancho = Math.max(3, Math.min(26, paso * 0.62));
    const barras = datos.map((d, i) => {
      const alto = max ? (d.valor / max) * altoArea : 0;
      const x = izq + i * paso + (paso - ancho) / 2;
      const y = arr + altoArea - alto;
      return { ...d, x, y, w: ancho, h: alto, path: this.barraVertical(x, y, ancho, alto) };
    });
    const iCorte = datos.findIndex(d => d.proyectado);
    return {
      barras, paso,
      ticks: ticks.map(t => ({ valor: t, y: arr + altoArea - (max ? (t / max) * altoArea : 0) })),
      saltoEtiqueta: Math.max(1, Math.ceil(datos.length / 14)),
      xCorte: iCorte >= 0 ? izq + iCorte * paso : null
    };
  });

  // ---------- Barras horizontales ----------
  private hbarras(clave: (f: Fila) => string, conUnidad = false) {
    const m = new Map<string, { v: number; cantidad: number; unidad: string }>();
    for (const f of this.datos()) {
      const k = clave(f);
      const a = m.get(k) || { v: 0, cantidad: 0, unidad: f.unidad };
      a.v += this.medida(f); a.cantidad += f.cantidad;
      m.set(k, a);
    }
    const lista = [...m.entries()].sort((x, y) => y[1].v - x[1].v);
    const max = Math.max(1, ...lista.map(([, a]) => a.v));
    return lista.map(([k, a]) => ({
      etiqueta: k, pct: (a.v / max) * 100,
      texto: this.textoMedida(a.v),
      sub: conUnidad && !this.porCantidad() ? `${this.num(a.cantidad)} ${a.unidad}`.trim() : ''
    }));
  }
  porTipo = computed(() => this.hbarras(f => f.tipo));
  porProducto = computed(() => this.hbarras(f => f.producto, true));
  porSector = computed(() => this.hbarras(f => this.sectorDe(f)));
  readonly nombresNivel: Record<Nivel, string> = { provincia: 'Provincia', distrito: 'Distrito', corregimiento: 'Corregimiento' };
  private sectorDe(f: { provincia: string; distrito: string; corregimiento: string }): string {
    const n = this.nivel();
    if (n === 'provincia') return f.provincia;
    if (n === 'distrito') return `${f.distrito} (${f.provincia})`;
    return `${f.corregimiento} (${f.distrito})`;
  }

  // ---------- Tabla producto × sector con proyección ----------
  filtrosCol = signal<Record<string, string>>({});
  orden = signal<{ col: keyof FilaTabla; asc: boolean }>({ col: 'proyValor', asc: false });
  readonly columnas: { clave: keyof FilaTabla; texto: string; num?: boolean }[] = [
    { clave: 'producto', texto: 'Producto' }, { clave: 'tipo', texto: 'Tipo' }, { clave: 'sector', texto: 'Sector' },
    { clave: 'fincas', texto: 'Fincas', num: true }, { clave: 'cantidad', texto: 'Producido', num: true },
    { clave: 'promedio', texto: 'Prom. mensual', num: true }, { clave: 'tendencia', texto: 'Tendencia', num: true },
    { clave: 'proyCantidad', texto: 'Proyección', num: true }, { clave: 'proyValor', texto: 'Valor proyectado', num: true }
  ];

  tabla = computed<FilaTabla[]>(() => {
    const h = this.horizonte();
    const mesActual = this.hoy.slice(0, 7);
    const meses = this.mesesRango();
    const grupos = new Map<string, { f: Fila; filas: Fila[] }>();
    for (const f of this.datos()) {
      const k = `${f.producto}|${f.unidad}|${this.sectorDe(f)}`;
      const g = grupos.get(k) || { f, filas: [] };
      g.filas.push(f);
      grupos.set(k, g);
    }
    const res: FilaTabla[] = [];
    for (const { f, filas } of grupos.values()) {
      const porMesCant = new Map<string, number>();
      let cantidad = 0, valor = 0;
      for (const x of filas) { porMesCant.set(x.mes, (porMesCant.get(x.mes) || 0) + x.cantidad); cantidad += x.cantidad; valor += x.valor; }
      const precio = cantidad ? valor / cantidad : 0;
      const serie = meses.map(m => ({ valor: porMesCant.get(m) || 0, enCurso: m === mesActual }));
      const vals = this.valoresAjuste(serie);
      const { b } = this.ajuste(vals);
      const promedio = vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : 0;
      const proyCantidad = this.proyectar(vals, h).reduce((s, v) => s + v, 0);
      res.push({
        producto: f.producto, unidad: f.unidad, tipo: f.tipo, sector: this.sectorDe(f),
        fincas: new Set(filas.map(x => x.id_finca)).size,
        cantidad, valor, promedio, tendencia: promedio ? (b / promedio) * 100 : 0,
        proyCantidad, proyValor: proyCantidad * precio
      });
    }
    return res;
  });

  tablaVisible = computed(() => {
    const fc = this.filtrosCol();
    const { col, asc } = this.orden();
    return this.tabla()
      .filter(r => Object.entries(fc).every(([k, v]) => !v || this.textoCelda(r, k as keyof FilaTabla).toLowerCase().includes(v.toLowerCase())))
      .sort((a, b) => {
        const x = a[col], y = b[col];
        const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
        return asc ? c : -c;
      });
  });

  textoCelda(r: FilaTabla, k: keyof FilaTabla): string {
    switch (k) {
      case 'cantidad': case 'promedio': case 'proyCantidad': return `${this.num(r[k])} ${r.unidad}`.trim();
      case 'proyValor': return `B/. ${this.dinero(r.proyValor)}`;
      case 'tendencia': return `${r.tendencia >= 0 ? '+' : ''}${this.num(r.tendencia)}%/mes`;
      default: return String(r[k] ?? '');
    }
  }
  ordenarPor(col: keyof FilaTabla): void {
    const o = this.orden();
    this.orden.set({ col, asc: o.col === col ? !o.asc : false });
  }
  iconoOrden(col: keyof FilaTabla): string {
    const o = this.orden();
    return o.col === col ? (o.asc ? '▲' : '▼') : '';
  }
  filtrarCol(k: string, v: string): void { this.filtrosCol.set({ ...this.filtrosCol(), [k]: v }); }

  // ---------- Carga ----------
  ngOnInit(): void { this.aplicarPeriodo('12'); }

  /** Imagen del mapa de calor y ranking por finca para el informe PDF. */
  private async datosMapaPdf() {
    const pts = this.puntosMapa();
    const gan = this.rubro() === 'ganaderia';
    const { mapaCalorPng } = await import('../../core/geo/mapa-estatico.util');
    const imagen = await mapaCalorPng(pts.map(p => ({
      lat: p.lat, lng: p.lng, valor: p.valor, nombre: p.finca,
      texto: gan ? `${this.num(p.valor)} cab.` : this.esLotes() ? this.textoMedida(p.valor) : this.corto(p.valor)
    })));
    return {
      imagen,
      titulo: `Mapa de calor · ${gan ? 'ganado (cabezas al cierre)' : this.esLotes() ? `${this.nombreAnimal()} al cierre` : (this.porCantidad() ? `${this.fProducto()} (${this.unidad()})` : 'producción (valor estimado)')}`,
      ranking: this.rankingFincas().map(p => ({ finca: p.finca, sector: p.sector, texto: this.textoMedida(p.valor) })),
      sinUbicacion: this.sinUbicacion()
    };
  }

  // =================== MAPA DE CALOR (según los filtros) ===================
  readonly gradiente = GRADIENTE_CALOR;
  fincaElegida = signal<number | null>(null);
  maximizado = signal(false);
  private mapa: L.Map | null = null;
  private capa: L.LayerGroup | null = null;
  private cajaMapa?: ElementRef<HTMLDivElement>;
  private ultimaHuella = '';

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
    // Redibuja al cambiar filtros o rubro; reencuadra si cambió el conjunto de fincas
    effect(() => {
      const pts = this.puntosMapa();
      this.fincaElegida();
      const huella = pts.map(p => p.id_finca).sort((a, b) => a - b).join(',');
      setTimeout(() => {
        if (huella !== this.ultimaHuella) { this.ultimaHuella = huella; this.encuadrar(); }
        this.dibujarFocos();
      });
    });
  }
  ngOnDestroy(): void {
    document.body.classList.remove('pa-mapa-abierto');
    this.mapa?.remove();
  }

  /** Un punto por finca con la medida del rubro que se está viendo. */
  puntosMapa = computed<PuntoMapa[]>(() => {
    const m = new Map<number, { base: { nombre: string; sector: string; lat: number; lng: number }; valor: number; items: Map<string, { cant: number; unidad: string; valor: number }>; H: number; M: number }>();
    const agregar = (id: number, base: { nombre: string; sector: string; lat: number; lng: number }) => {
      let x = m.get(id);
      if (!x) { x = { base, valor: 0, items: new Map(), H: 0, M: 0 }; m.set(id, x); }
      return x;
    };
    if (this.rubro() === 'ganaderia') {
      for (const r of this.activasAlFinal(this.resesFiltradas())) {
        if (r.lat == null || r.lng == null) continue;
        const x = agregar(r.id_finca, { nombre: r.nombre_finca, sector: this.sectorDe(r), lat: r.lat, lng: r.lng });
        x.valor += 1; x[r.sexo] += 1;
        const c = this.categoria(r);
        const it = x.items.get(c) || { cant: 0, unidad: 'cab.', valor: 0 };
        it.cant += 1; it.valor += 1;
        x.items.set(c, it);
      }
    } else if (this.esLotes()) {
      const fin = this.finPeriodo();
      for (const l of this.lotesFiltrados()) {
        const n = this.vivosLote(l, fin);
        if (n <= 0 || l.lat == null || l.lng == null) continue;
        const x = agregar(l.id_finca, { nombre: l.nombre_finca, sector: this.sectorDe(l), lat: l.lat, lng: l.lng });
        x.valor += n;
        const c = this.claseLote(l);
        const it = x.items.get(c) || { cant: 0, unidad: this.nombreAnimal(), valor: 0 };
        it.cant += n; it.valor += n;
        x.items.set(c, it);
      }
    } else {
      for (const f of this.datos()) {
        if (f.lat == null || f.lng == null) continue;
        const x = agregar(f.id_finca, { nombre: f.nombre_finca, sector: this.sectorDe(f), lat: f.lat, lng: f.lng });
        x.valor += this.medida(f);
        const it = x.items.get(f.producto) || { cant: 0, unidad: f.unidad, valor: 0 };
        it.cant += f.cantidad; it.valor += f.valor;
        x.items.set(f.producto, it);
      }
    }
    return [...m.entries()].map(([id, x]) => {
      const items = [...x.items.entries()].sort((a, b) => b[1].valor - a[1].valor);
      const lineas = items.map(([k, it]) => `${k}: ${this.num(it.cant)} ${it.unidad}`.trim());
      const extra = this.rubro() === 'ganaderia' ? `<br>Hembras: ${x.H} · Machos: ${x.M}` : '';
      return {
        id_finca: id, finca: x.base.nombre, sector: x.base.sector, lat: x.base.lat, lng: x.base.lng, valor: x.valor, lineas,
        detalle: `<b>${this.esc(x.base.nombre)}</b><br>${this.esc(x.base.sector)}<br>${this.esc(this.textoMedida(x.valor))}${extra}<br>${lineas.slice(0, 6).map(l => this.esc(l)).join('<br>')}`
      };
    });
  });
  rankingFincas = computed(() => [...this.puntosMapa()].sort((a, b) => b.valor - a.valor));
  /** Fincas con datos pero sin ubicación (no salen en el mapa). */
  sinUbicacion = computed(() => {
    const ids = this.rubro() === 'ganaderia'
      ? this.activasAlFinal(this.resesFiltradas()).filter(r => r.lat == null || r.lng == null).map(r => r.id_finca)
      : this.esLotes()
        ? this.lotesFiltrados().filter(l => (l.lat == null || l.lng == null) && this.vivosLote(l, this.finPeriodo()) > 0).map(l => l.id_finca)
        : this.datos().filter(f => f.lat == null || f.lng == null).map(f => f.id_finca);
    return new Set(ids).size;
  });
  maxRanking = computed(() => Math.max(1, ...this.puntosMapa().map(p => p.valor)));

  private encuadrar(): void {
    const pts = this.puntosMapa();
    if (!this.mapa || !pts.length) return;
    this.mapa.fitBounds(L.latLngBounds(pts.map(p => [p.lat, p.lng] as L.LatLngTuple)), { padding: [50, 50], maxZoom: 12 });
  }

  private dibujarFocos(): void {
    if (!this.mapa || !this.capa) return;
    this.capa.clearLayers();
    const focos = agruparPorZoom(this.mapa, this.puntosMapa());
    const max = Math.max(0, ...focos.map(f => f.valor));
    const elegida = this.fincaElegida();
    for (const f of focos) {
      const unica = f.miembros.length === 1 ? f.miembros[0] : null;
      const titulo = unica ? this.esc(unica.finca) : `${f.miembros.length} fincas`;
      const lineas = unica ? unica.lineas : this.lineasGrupo(f.miembros);
      const etiqueta = `<strong class="tc-titulo">${titulo}</strong>` +
        lineas.slice(0, 3).map(l => `<span class="tc-prod">${this.esc(l)}</span>`).join('') +
        (lineas.length > 3 ? `<span class="tc-prod">+${lineas.length - 3} más</span>` : '') +
        `<span class="tc-valor">${this.esc(this.corto(f.valor))}${this.rubro() === 'ganaderia' ? ' cab.' : this.esLotes() ? ' ' + this.nombreAnimal() : ''}</span>`;
      const detalle = unica ? unica.detalle
        : `<b>${f.miembros.length} fincas</b><br>${this.esc(this.textoMedida(f.valor))}<br><i>Acerque el mapa para separarlas.</i>`;
      dibujarFoco(this.capa, [f.lat, f.lng], max ? f.valor / max : 0, etiqueta, detalle,
        !!unica && unica.id_finca === elegida,
        () => {
          if (unica) this.fincaElegida.set(unica.id_finca);
          else this.mapa?.setView([f.lat, f.lng], Math.min((this.mapa?.getZoom() || 7) + 2, 16));
        });
    }
  }
  private lineasGrupo(miembros: PuntoMapa[]): string[] {
    // Suma por nombre de producto/categoría a partir de las líneas "Nombre: cantidad unidad"
    const suma = new Map<string, { cant: number; unidad: string }>();
    for (const p of miembros) for (const l of p.lineas) {
      const i = l.lastIndexOf(': ');
      const nombre = l.slice(0, i), resto = l.slice(i + 2);
      const [cantTxt, ...u] = resto.split(' ');
      const cant = Number(cantTxt.replace(/[^\d.-]/g, '')) || 0;
      const x = suma.get(nombre) || { cant: 0, unidad: u.join(' ') };
      x.cant += cant;
      suma.set(nombre, x);
    }
    return [...suma.entries()].sort((a, b) => b[1].cant - a[1].cant).map(([n, x]) => `${n}: ${this.num(x.cant)} ${x.unidad}`.trim());
  }

  irAFinca(p: PuntoMapa): void {
    this.fincaElegida.set(p.id_finca);
    this.mapa?.setView([p.lat, p.lng], 13);
  }
  verTodoMapa(): void {
    this.fincaElegida.set(null);
    this.encuadrar();
  }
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
    this.maximizado.set(!!document.fullscreenElement);
    setTimeout(() => { this.mapa?.invalidateSize(); this.dibujarFocos(); }, 120);
  }
  @HostListener('document:keydown.escape')
  alEscape(): void { if (this.maximizado() && !document.fullscreenElement) this.fijarMaximizado(false); }
  private esc(t: string): string {
    return String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
  }

  private desdeEfectivo(): string { return this.desde(); }
  private hastaEfectivo(): string { return this.hasta(); }

  aplicarPeriodo(v: string): void {
    this.periodo.set(v);
    if (v !== 'custom') {
      const d = new Date();
      const n = Number(v);
      const ini = new Date(d.getFullYear(), d.getMonth() - (n - 1), 1);
      this.desde.set(`${ini.getFullYear()}-${String(ini.getMonth() + 1).padStart(2, '0')}-01`);
      this.hasta.set(this.hoy);
      this.cargar();
    }
  }
  cambiarFechas(c: 'desde' | 'hasta', v: string): void {
    (c === 'desde' ? this.desde : this.hasta).set(v);
    this.periodo.set('custom');
    if (this.desde() && this.hasta() && this.desde() <= this.hasta()) this.cargar();
  }
  cambiarCapitulo(v: string): void { this.fCapitulo.set(v); this.cargar(); }
  cambiarTipo(v: string): void { this.fTipo.set(v); if (this.fProducto() && !this.productos().includes(this.fProducto())) this.fProducto.set(''); }
  cambiarProvincia(v: string): void { this.fProvincia.set(v); this.fDistrito.set(''); this.fCorregimiento.set(''); }
  cambiarDistrito(v: string): void { this.fDistrito.set(v); this.fCorregimiento.set(''); }
  limpiar(): void {
    this.fTipo.set(''); this.fProducto.set(''); this.fProvincia.set(''); this.fDistrito.set(''); this.fCorregimiento.set('');
    this.fCategoria.set(''); this.fSexo.set(''); this.fProposito.set(''); this.fRaza.set('');
    this.fClase.set('');
    this.filtrosCol.set({}); this.filtrosColGan.set({}); this.filtrosColLotes.set({});
  }

  cambiarRubro(r: Rubro): void {
    this.rubro.set(r);
    this.fClase.set(''); this.filtrosColLotes.set({});
    // Las ubicaciones de un rubro pueden no existir en el otro
    this.fProvincia.set(''); this.fDistrito.set(''); this.fCorregimiento.set('');
  }

  async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set('');
    try {
      const q = new URLSearchParams({ desde: this.desde(), hasta: this.hasta() });
      if (this.fCapitulo()) q.set('capitulo', this.fCapitulo());
      const token = localStorage.getItem('agro_session_token');
      const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
      // Productos y ganadería en paralelo
      const [r, rg, rl] = await Promise.all([
        fetch(`${this.api}/reportes/produccion?${q}`, { headers }),
        fetch(`${this.api}/reportes/ganaderia?${q}`, { headers }),
        fetch(`${this.api}/reportes/lotes-animales?${q}`, { headers })
      ]);
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.message || 'No se pudo cargar el reporte.');
      this.filas.set(this.ubicar(d.filas || [], d.poligonos));
      this.modo.set(d.modo || 'capitulo');
      if (d.capitulos?.length) this.capitulos.set(d.capitulos);
      const g = await rg.json().catch(() => ({}));
      this.reses.set(rg.ok ? this.ubicar(g.reses || [], g.poligonos) : []);
      const lt = await rl.json().catch(() => ({}));
      this.lotesCerdos.set(rl.ok ? this.ubicar(lt.cerdos || [], lt.poligonos) : []);
      this.lotesAves.set(rl.ok ? this.ubicar(lt.aves || [], lt.poligonos) : []);
    } catch (e: any) {
      this.error.set(e.message || 'Error de conexión');
      this.filas.set([]);
      this.reses.set([]);
      this.lotesCerdos.set([]);
      this.lotesAves.set([]);
    } finally {
      this.cargando.set(false);
    }
  }

  /** Fincas sin punto en el mapa: se ubican en el centro de su área (como en Mis Ventas). */
  private ubicar<T extends { id_finca: number; lat: number | null; lng: number | null }>(lista: T[], poligonos: Record<string, any> | undefined): T[] {
    if (!poligonos) return lista;
    const centros = new Map<number, [number, number]>();
    for (const [id, geo] of Object.entries(poligonos)) {
      const pol = leerPoligono(geo);
      if (pol.length >= 3) centros.set(Number(id), [pol.reduce((a, p) => a + p[0], 0) / pol.length, pol.reduce((a, p) => a + p[1], 0) / pol.length]);
    }
    return lista.map(x => {
      if (x.lat != null && x.lng != null) return x;
      const c = centros.get(Number(x.id_finca));
      return c ? { ...x, lat: c[0], lng: c[1] } : x;
    });
  }

  exportar(): void {
    if (this.rubro() === 'ganaderia') { this.exportarGan(); return; }
    if (this.esLotes()) { this.exportarLotes(); return; }
    const enc =['Producto', 'Unidad', 'Tipo', 'Sector', 'Fincas', 'Producido', 'Promedio mensual', 'Tendencia %/mes', `Proyección ${this.horizonte()} meses`, 'Valor proyectado B/.'];
    const filas = this.tablaVisible().map(r => [r.producto, r.unidad, r.tipo, r.sector, r.fincas, r.cantidad.toFixed(2), r.promedio.toFixed(2), r.tendencia.toFixed(1), r.proyCantidad.toFixed(2), r.proyValor.toFixed(2)]);
    const csv = [enc, ...filas].map(f => f.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = `reporte-produccion-${this.hoy}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  private exportarGan(): void {
    const enc = this.columnasGan.map(c => c.clave === 'proyeccion' ? `Proyección ${this.horizonte()} meses` : c.texto);
    const filas = this.tablaGanVisible().map(r => this.columnasGan.map(c => this.textoCeldaGan(r, c.clave)));
    const csv = [enc, ...filas].map(f => f.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = `reporte-ganaderia-${this.hoy}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  private exportarLotes(): void {
    const enc = this.columnasLotes.map(c => c.clave === 'proyeccion' ? `Proyección ${this.horizonte()} meses` : c.texto);
    const filas = this.tablaLotesVisible().map(r => this.columnasLotes.map(c => this.textoCeldaLote(r, c.clave)));
    const csv = [enc, ...filas].map(f => f.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = `reporte-${this.rubro()}-${this.hoy}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ---------- Informe ejecutivo en PDF ----------
  generandoPdf = signal(false);

  /** Informe ejecutivo de ganadería (mismo formato que el de productos). */
  private async pdfGanaderia(alcance: string, filtrosBase: { etiqueta: string; valor: string }[]): Promise<void> {
    const k = this.kpisGan();
    const h = this.horizonte();
    const tendTxt = k.tendencia > 0.5 ? 'en crecimiento' : k.tendencia < -0.5 ? 'en disminución' : 'estable';
    const cat = this.ganPorCategoria()[0], sector = this.ganPorSector()[0];
    const filtros = [
      ...filtrosBase,
      { etiqueta: 'Categoría', valor: this.fCategoria() || 'Todas' },
      { etiqueta: 'Sexo', valor: this.fSexo() === 'H' ? 'Hembras' : this.fSexo() === 'M' ? 'Machos' : 'Ambos' },
      { etiqueta: 'Propósito', valor: this.fProposito() || 'Todos' },
      { etiqueta: 'Raza', valor: this.fRaza() || 'Todas' }
    ];
    const resumen = [
      `Inventario al cierre: ${k.cabezas} cabezas (${k.hembras} hembras y ${k.machos} machos) en ${k.fincas} finca(s) de ${k.productores} productor(es).`,
      ...(k.pesoProm ? [`Peso promedio de ${this.num(k.pesoProm)} kg; peso total registrado de ${this.num(k.pesoTotal)} kg.`] : []),
      `En el período: ${k.nacimientos} nacimientos, ${k.compras} compras, ${k.ventas} ventas${k.ventas ? ` (${this.num(k.kgVendidos)} kg, B/. ${this.dinero(k.montoVentas)})` : ''}, ${k.muertes} muertes y ${k.robos} robos.`,
      `El hato está ${tendTxt} (${k.variacion >= 0 ? '+' : ''}${this.num(k.variacion)} cabezas por mes, ${k.tendencia >= 0 ? '+' : ''}${this.num(k.tendencia)} %).`,
      `Proyección: ${Math.round(k.proyeccion)} cabezas dentro de ${h} meses si se mantiene la tendencia.`,
      ...(cat ? [`Categoría principal: ${cat.etiqueta} (${cat.texto}).`] : []),
      ...(sector ? [`Sector con más ganado (${this.nombresNivel[this.nivel()].toLowerCase()}): ${sector.etiqueta} (${sector.texto}).`] : [])
    ];
    const { verInformeProduccion } = await import('../../core/pdf/reporte-produccion-pdf');
    const mapa = await this.datosMapaPdf();
    await verInformeProduccion({
      mapa, tituloDetalle: 'Detalle por sector y categoría',
      titulo: 'Informe de ganadería',
      alcance, filtros, resumen,
      kpis: [
        { etiqueta: 'Cabezas al cierre', valor: String(k.cabezas), sub: `${k.hembras} H · ${k.machos} M`, color: '#0F766E' },
        { etiqueta: 'Peso promedio', valor: k.pesoProm ? `${this.num(k.pesoProm)} kg` : '—', sub: `total ${this.num(k.pesoTotal)} kg` },
        { etiqueta: 'Nacimientos / compras', valor: `${k.nacimientos} / ${k.compras}`, sub: 'en el período' },
        { etiqueta: 'Ventas / bajas', valor: `${k.ventas} / ${k.muertes + k.robos}`, sub: k.ventas ? `B/. ${this.dinero(k.montoVentas)}` : 'en el período' },
        { etiqueta: `Proyección ${h} meses`, valor: `${Math.round(k.proyeccion)} cab.`, sub: `tendencia ${k.tendencia >= 0 ? '+' : ''}${this.num(k.tendencia)} %/mes`, color: '#257de0' }
      ],
      medida: 'cabezas al cierre de cada mes',
      serie: this.serieCompleta().map(s => ({ etiqueta: s.etiqueta, valor: s.valor, proyectado: s.proyectado, enCurso: s.enCurso })),
      ticks: this.grafico().ticks.map(t => ({ valor: t.valor, texto: this.corto(t.valor) })),
      horizonte: h,
      graficos: [
        { titulo: 'Por categoría', sub: 'cabezas al cierre', barras: this.ganPorCategoria() },
        { titulo: `Por sector · ${this.nombresNivel[this.nivel()]}`, sub: 'cabezas al cierre · ubicación de la finca', barras: this.ganPorSector() },
        { titulo: 'Por raza', sub: 'cabezas al cierre', barras: this.ganPorRaza() },
        { titulo: 'Por propósito', sub: 'cabezas al cierre', barras: this.ganPorProposito() }
      ],
      columnas: this.columnasGan.map(c => ({ texto: c.texto, num: c.num })),
      filas: this.tablaGanVisible().map(r => this.columnasGan.map(c => this.textoCeldaGan(r, c.clave))),
      demo: this.reses().filter(r => r.demo).length,
      notaSerie: 'Inventario: reses activas al cierre de cada mes. La proyección sigue la tendencia lineal de los meses completos.'
    });
  }

  /** Informe ejecutivo de cerdos o aves (mismo formato que el de ganadería). */
  private async pdfLotes(alcance: string, filtrosBase: { etiqueta: string; valor: string }[]): Promise<void> {
    const k = this.kpisLotes();
    const h = this.horizonte();
    const animal = this.nombreAnimal();
    const aves = this.rubro() === 'aves';
    const tendTxt = k.tendencia > 0.5 ? 'en crecimiento' : k.tendencia < -0.5 ? 'en disminución' : 'estable';
    const clase = this.lotesPorClase()[0], sector = this.lotesPorSector()[0];
    const resumen = [
      `Al cierre: ${this.num(k.alCierre)} ${animal} en ${k.lotes} lote(s), ${k.fincas} finca(s) de ${k.productores} productor(es).`,
      `En el período: ${this.num(k.entradas)} entradas${k.entradasPor ? ` (${k.entradasPor})` : ''}, ${this.num(k.ventas)} vendidos en pie${aves ? `, ${this.num(k.pelados)} pollos pelados vendidos y ${this.num(k.matanza)} aves a matanza` : ''}.`,
      ...(k.montoVentas ? [`Ventas por B/. ${this.dinero(k.montoVentas)}.`] : []),
      `Bajas: ${this.num(k.bajas)} (mortalidad de ${this.num(k.mortalidad)} % sobre los animales del período).`,
      `El inventario está ${tendTxt} (${k.variacion >= 0 ? '+' : ''}${this.num(k.variacion)} ${animal} por mes).`,
      `Proyección: ${Math.round(k.proyeccion)} ${animal} dentro de ${h} meses si se mantiene la tendencia.`,
      ...(clase ? [`Tipo principal: ${clase.etiqueta} (${clase.texto}).`] : []),
      ...(sector ? [`Sector con más ${animal} (${this.nombresNivel[this.nivel()].toLowerCase()}): ${sector.etiqueta} (${sector.texto}).`] : [])
    ];
    const { verInformeProduccion } = await import('../../core/pdf/reporte-produccion-pdf');
    const mapa = await this.datosMapaPdf();
    await verInformeProduccion({
      mapa, tituloDetalle: 'Detalle por sector y tipo',
      titulo: `Informe de ${animal}`,
      alcance, filtros: [...filtrosBase, { etiqueta: 'Tipo', valor: this.fClase() || 'Todos' }], resumen,
      kpis: [
        { etiqueta: `${this.tituloAnimales()} al cierre`, valor: this.num(k.alCierre), sub: `${k.lotes} lote(s)`, color: '#0F766E' },
        { etiqueta: 'Entradas', valor: this.num(k.entradas), sub: k.entradasPor || 'en el período' },
        { etiqueta: 'Vendidos', valor: this.num(k.ventas + k.pelados), sub: k.montoVentas ? `B/. ${this.dinero(k.montoVentas)}` : 'en el período' },
        { etiqueta: 'Bajas', valor: this.num(k.bajas), sub: `mortalidad ${this.num(k.mortalidad)} %`, color: k.mortalidad > 5 ? '#c00000' : undefined },
        { etiqueta: `Proyección ${h} meses`, valor: `${Math.round(k.proyeccion)}`, sub: animal, color: '#257de0' }
      ],
      medida: `${animal} al cierre de cada mes`,
      serie: this.serieCompleta().map(x => ({ etiqueta: x.etiqueta, valor: x.valor, proyectado: x.proyectado, enCurso: x.enCurso })),
      ticks: this.grafico().ticks.map(t => ({ valor: t.valor, texto: this.corto(t.valor) })),
      horizonte: h,
      graficos: [
        { titulo: 'Por tipo', sub: `${animal} al cierre`, barras: this.lotesPorClase() },
        { titulo: `Por sector · ${this.nombresNivel[this.nivel()]}`, sub: `${animal} al cierre · ubicación de la finca`, barras: this.lotesPorSector() }
      ],
      columnas: this.columnasLotes.map(c => ({ texto: c.texto, num: c.num })),
      filas: this.tablaLotesVisible().map(r => this.columnasLotes.map(c => this.textoCeldaLote(r, c.clave))),
      demo: 0,
      notaSerie: `Inventario: ${animal} vivos de los lotes al cierre de cada mes (entradas menos ventas en pie, bajas${aves ? ' y matanza' : ''}). La proyección sigue la tendencia lineal de los meses completos.`
    });
  }

  async imprimirPdf(): Promise<void> {
    if (this.esLotes()) {
      this.generandoPdf.set(true);
      try {
        const alcance = this.modo() === 'global'
          ? (this.fCapitulo() ? (this.capitulos().find(c => String(c.id_capitulo) === this.fCapitulo())?.nombre_capitulo || 'Capítulo') : 'Todos los capítulos')
          : this.modo() === 'propio' ? `Mis ${this.nombreAnimal()}` : `${this.tituloAnimales()} del capítulo`;
        const fecha = (iso: string) => iso ? iso.split('-').reverse().join('/') : '';
        await this.pdfLotes(alcance, [
          { etiqueta: 'Período', valor: `${fecha(this.desde())} al ${fecha(this.hasta())}` },
          { etiqueta: 'Alcance', valor: alcance },
          { etiqueta: 'Provincia', valor: this.fProvincia() || 'Todas' },
          { etiqueta: 'Distrito', valor: this.fDistrito() || 'Todos' },
          { etiqueta: 'Corregimiento', valor: this.fCorregimiento() || 'Todos' },
          { etiqueta: 'Sector por', valor: this.nombresNivel[this.nivel()] },
          { etiqueta: 'Proyección', valor: `${this.horizonte()} meses` }
        ]);
      } catch (e: any) {
        avisar(e.message || 'No se pudo generar el PDF.', 'error');
      } finally {
        this.generandoPdf.set(false);
      }
      return;
    }
    if (this.rubro() === 'ganaderia') {
      this.generandoPdf.set(true);
      try {
        const alcance = this.modo() === 'global'
          ? (this.fCapitulo() ? (this.capitulos().find(c => String(c.id_capitulo) === this.fCapitulo())?.nombre_capitulo || 'Capítulo') : 'Todos los capítulos')
          : this.modo() === 'propio' ? 'Mi ganado' : 'Ganado del capítulo';
        const fecha = (iso: string) => iso ? iso.split('-').reverse().join('/') : '';
        await this.pdfGanaderia(alcance, [
          { etiqueta: 'Período', valor: `${fecha(this.desde())} al ${fecha(this.hasta())}` },
          { etiqueta: 'Alcance', valor: alcance },
          { etiqueta: 'Provincia', valor: this.fProvincia() || 'Todas' },
          { etiqueta: 'Distrito', valor: this.fDistrito() || 'Todos' },
          { etiqueta: 'Corregimiento', valor: this.fCorregimiento() || 'Todos' },
          { etiqueta: 'Sector por', valor: this.nombresNivel[this.nivel()] },
          { etiqueta: 'Proyección', valor: `${this.horizonte()} meses` }
        ]);
      } catch (e: any) {
        avisar(e.message || 'No se pudo generar el PDF.', 'error');
      } finally {
        this.generandoPdf.set(false);
      }
      return;
    }
    this.generandoPdf.set(true);
    try {
      const k = this.kpis();
      const h = this.horizonte();
      const alcance = this.modo() === 'global'
        ? (this.fCapitulo() ? (this.capitulos().find(c => String(c.id_capitulo) === this.fCapitulo())?.nombre_capitulo || 'Capítulo') : 'Todos los capítulos')
        : this.modo() === 'propio' ? 'Mis fincas' : 'Fincas del capítulo';
      const fecha = (iso: string) => iso ? iso.split('-').reverse().join('/') : '';
      const filtros = [
        { etiqueta: 'Período', valor: `${fecha(this.desde())} al ${fecha(this.hasta())}` },
        { etiqueta: 'Alcance', valor: alcance },
        { etiqueta: 'Tipo', valor: this.fTipo() || 'Todos' },
        { etiqueta: 'Producto', valor: this.fProducto() || 'Todos (valor estimado)' },
        { etiqueta: 'Provincia', valor: this.fProvincia() || 'Todas' },
        { etiqueta: 'Distrito', valor: this.fDistrito() || 'Todos' },
        { etiqueta: 'Corregimiento', valor: this.fCorregimiento() || 'Todos' },
        { etiqueta: 'Sector por', valor: this.nombresNivel[this.nivel()] },
        { etiqueta: 'Proyección', valor: `${h} meses` }
      ];
      const tendTxt = k.tendencia > 0.5 ? 'al alza' : k.tendencia < -0.5 ? 'a la baja' : 'estable';
      const tipo = this.porTipo()[0], prod = this.porProducto()[0], sector = this.porSector()[0];
      const resumen = [
        `Producción del período: ${this.textoMedida(k.total)}${this.porCantidad() ? '' : ' (valor estimado al precio actual)'}, en ${k.fincas} finca(s) de ${k.productores} productor(es) y ${k.registros} registros.`,
        `Promedio mensual de ${this.textoMedida(k.promedio)}, con tendencia ${tendTxt} de ${k.tendencia >= 0 ? '+' : ''}${this.num(k.tendencia)} % por mes.`,
        `Proyección para los próximos ${h} meses: ${this.textoMedida(k.proyeccion)}.`,
        ...(tipo ? [`Tipo de producto principal: ${tipo.etiqueta} (${tipo.texto}).`] : []),
        ...(prod && !this.fProducto() ? [`Producto principal: ${prod.etiqueta} (${prod.texto}).`] : []),
        ...(sector ? [`Sector con mayor producción (${this.nombresNivel[this.nivel()].toLowerCase()}): ${sector.etiqueta} (${sector.texto}).`] : [])
      ];
      const { verInformeProduccion } = await import('../../core/pdf/reporte-produccion-pdf');
      const mapa = await this.datosMapaPdf();
      await verInformeProduccion({
        mapa,
        alcance, filtros, resumen,
        kpis: [
          { etiqueta: 'Producción del período', valor: this.textoMedida(k.total), sub: this.porCantidad() ? this.fProducto() : 'valor estimado', color: '#0F766E' },
          { etiqueta: 'Promedio mensual', valor: this.textoMedida(k.promedio), sub: 'meses completos' },
          { etiqueta: 'Tendencia', valor: `${k.tendencia >= 0 ? '+' : ''}${this.num(k.tendencia)} %`, sub: `por mes · ${tendTxt}`, color: k.tendencia > 0.5 ? '#008a17' : k.tendencia < -0.5 ? '#c00000' : undefined },
          { etiqueta: `Proyección ${h} meses`, valor: this.textoMedida(k.proyeccion), sub: 'tendencia lineal', color: '#257de0' },
          { etiqueta: 'Fincas / productores', valor: `${k.fincas} / ${k.productores}`, sub: `${k.registros} registros` }
        ],
        medida: this.porCantidad() ? `${this.fProducto()} · ${this.unidad()}` : 'valor estimado B/.',
        serie: this.serieCompleta().map(s => ({ etiqueta: s.etiqueta, valor: s.valor, proyectado: s.proyectado, enCurso: s.enCurso })),
        ticks: this.grafico().ticks.map(t => ({ valor: t.valor, texto: this.corto(t.valor) })),
        horizonte: h,
        graficos: [
          { titulo: 'Por tipo de producto', sub: this.porCantidad() ? 'cantidad' : 'valor estimado', barras: this.porTipo() },
          { titulo: 'Por producto', sub: this.porCantidad() ? 'cantidad' : 'valor estimado', barras: this.porProducto() },
          { titulo: `Por sector · ${this.nombresNivel[this.nivel()]}`, sub: 'ubicación de la finca', barras: this.porSector() }
        ],
        columnas: this.columnas.map(c => ({ texto: c.texto, num: c.num })),
        filas: this.tablaVisible().map(r => this.columnas.map(c => this.textoCelda(r, c.clave))),
        demo: this.filas().reduce((s, f) => s + (f.demo || 0), 0)
      });
    } catch (e: any) {
      avisar(e.message || 'No se pudo generar el PDF.', 'error');
    } finally {
      this.generandoPdf.set(false);
    }
  }

  // ---------- IA: explicar el reporte ----------
  private readonly ia = inject(IaService);
  /** Lo que ve en pantalla, resumido y sin nombres de personas, para que la IA lo explique. */
  private datosIA(): unknown {
    const r = (n: number, d = 1) => Math.round((Number(n) || 0) * 10 ** d) / 10 ** d;
    const barras = (l: { etiqueta: string; texto: string; sub?: string }[], n = 10) => l.slice(0, n).map(x => ({ nombre: x.etiqueta, valor: x.texto, detalle: x.sub }));
    const meses = this.serieCompleta().map(p => ({ mes: p.etiqueta, valor: r(p.valor), proyectado: p.proyectado || undefined, en_curso: p.enCurso || undefined }));
    const base = { periodo: { desde: this.desde(), hasta: this.hasta() }, alcance: this.modo() === 'propio' ? 'mis fincas' : this.modo() === 'global' ? 'todos los capítulos' : 'fincas del capítulo' };
    const redondear = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).map(([a, v]) => [a, typeof v === 'number' ? r(v) : v]));
    if (this.esLotes()) {
      return { ...base, tipo: this.rubro() === 'aves' ? 'aves (lotes de engorde y postura)' : 'cerdos (lotes por compra o camada)',
        filtros: { tipo: this.fClase() || 'todos' },
        indicadores: redondear(this.kpisLotes() as unknown as Record<string, unknown>),
        inventario_por_mes: meses, por_tipo: barras(this.lotesPorClase()), por_sector: barras(this.lotesPorSector(), 8) };
    }
    if (this.rubro() === 'ganaderia') {
      return { ...base, tipo: 'ganadería (cabezas de ganado)', indicadores: redondear(this.kpisGan() as unknown as Record<string, unknown>),
        inventario_por_mes: meses, por_categoria: barras(this.ganPorCategoria()), por_raza: barras(this.ganPorRaza(), 8),
        por_proposito: barras(this.ganPorProposito()), por_sector: barras(this.ganPorSector(), 8) };
    }
    return { ...base, tipo: 'producción agrícola', filtros: { tipo: this.fTipo() || 'todos', producto: this.fProducto() || 'todos' },
      medida: this.porCantidad() ? 'cantidad en ' + (this.unidad() || 'unidades') : 'valor en balboas',
      indicadores: redondear(this.kpis() as unknown as Record<string, unknown>),
      por_mes: meses, por_tipo: barras(this.porTipo()), por_producto: barras(this.porProducto(), 12), por_sector: barras(this.porSector(), 8),
      productos: this.tabla().slice(0, 15).map(t => ({ producto: t.producto, unidad: t.unidad, cantidad: r(t.cantidad), valor: r(t.valor, 2), tendencia_pct_mes: r(t.tendencia), proyeccion_valor: r(t.proyValor, 2) })) };
  }
  explicarIA = () => this.ia.resumen(this.rubro() === 'productos' ? 'produccion' : this.rubro() as 'ganaderia' | 'cerdos' | 'aves', this.datosIA());

  // ---------- Datos de prueba ----------
  generandoDemo = signal(false);
  /** Registros de prueba propios (los que «Borrar datos de prueba» puede quitar). */
  registrosDemo = computed(() => this.esLotes() ? 0 : this.rubro() === 'ganaderia'
    ? this.reses().filter(r => r.demo_mio).length
    : this.filas().reduce((s, f) => s + (f.demo_mio || 0), 0));
  /** Registros de prueba de otros usuarios que también entran en el reporte (vista de varios capítulos). */
  registrosDemoAjenos = computed(() => this.esLotes() ? 0 : (this.rubro() === 'ganaderia'
    ? this.reses().filter(r => r.demo).length
    : this.filas().reduce((s, f) => s + (f.demo || 0), 0)) - this.registrosDemo());

  async generarDemo(): Promise<void> {
    const gan = this.rubro() === 'ganaderia';
    const ok = await confirmar(
      gan
        ? 'Se creará un hato de PRUEBA en tus propias fincas: un inventario inicial y 18 meses de nacimientos, compras, ventas y muertes. Las reses aparecen en Mis Reses con arete DEMO-… y se borran con "Borrar datos de prueba".'
        : 'Se crearán registros de producción de PRUEBA en tus propias fincas (18 meses, en cada producto activo) para ver el reporte y la proyección. No cambian la existencia y se pueden borrar con "Borrar datos de prueba".',
      { titulo: 'Generar datos de prueba', aceptar: 'Generar' }
    );
    if (!ok) return;
    await this.llamarDemo('POST');
  }
  async borrarDemo(): Promise<void> {
    const gan = this.rubro() === 'ganaderia';
    const ok = await confirmar(
      gan ? 'Se borrarán las reses de prueba (arete DEMO-…) de tus fincas. Las reses reales no se tocan.' : 'Se borrarán todos los registros de prueba de tus fincas. Los registros reales no se tocan.',
      { titulo: 'Borrar datos de prueba', aceptar: 'Borrar', peligro: true });
    if (!ok) return;
    await this.llamarDemo('DELETE');
  }
  private async llamarDemo(metodo: 'POST' | 'DELETE'): Promise<void> {
    this.generandoDemo.set(true);
    try {
      const token = localStorage.getItem('agro_session_token');
      const ruta = this.rubro() === 'ganaderia' ? 'ganaderia' : 'produccion';
      const r = await fetch(`${this.api}/reportes/${ruta}/demo`, {
        method: metodo,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: metodo === 'POST' ? JSON.stringify({ meses: 18 }) : undefined
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.message || 'No se pudo completar.');
      avisar(d.message, 'exito', 6000);
      if (metodo === 'POST' && Number(this.periodo()) < 24 && this.periodo() !== 'custom') this.aplicarPeriodo('24');
      else await this.cargar();
    } catch (e: any) {
      avisar(e.message || 'Error de conexión', 'error');
    } finally {
      this.generandoDemo.set(false);
    }
  }

  // ---------- Utilidades ----------
  private unicos(v: string[]): string[] { return [...new Set(v)].sort((a, b) => a.localeCompare(b)); }
  private etiquetaMes(m: string): string { const [y, mm] = m.split('-').map(Number); return `${MESES[mm - 1]} ${String(y).slice(2)}`; }
  private escala(max: number): number[] {
    if (max <= 0) return [0, 25, 50, 75, 100];
    const paso0 = max / 4;
    const mag = 10 ** Math.floor(Math.log10(paso0));
    const paso = [1, 2, 2.5, 5, 10].map(f => f * mag).find(p => p >= paso0) || paso0;
    return [0, 1, 2, 3, 4].map(i => i * paso);
  }
  private barraVertical(x: number, y: number, w: number, h: number): string {
    if (h <= 0) return '';
    const r = Math.min(4, w / 2, h);
    return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
  }
  num(v: number): string { return new Intl.NumberFormat('es-PA', { maximumFractionDigits: 1 }).format(v || 0); }
  dinero(v: number): string { return new Intl.NumberFormat('es-PA', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v || 0); }
}
