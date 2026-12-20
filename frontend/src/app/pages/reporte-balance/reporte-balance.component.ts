import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { avisar } from '../../core/avisos/avisos';
import { TiposGastoService } from '../../core/tipos-gasto/tipos-gasto.service';
import { SessionService } from '../../core/services/session.service';

/** Tipos de gasto de Mis Cerdos (lista propia del módulo). */
interface Fila {
  mes: string; id_finca: number | null; nombre_finca: string; id_propietario: number;
  provincia: string; distrito: string; corregimiento: string;
  clase: 'cultivo' | 'ganado' | 'cerdos'; potrero: string | null; tipo: string; producto: string; unidad: string;
  cantidad: number; ingreso: number; estimado: number; gasto: number; compra: number; gasto_venta: number; propio: number; demo: number; tipo_gasto: string | null;
  /** Solo en los gastos de venta: Transporte, Impuesto… */
  concepto?: string | null;
}
/** Una línea del desglose que se abre dentro de las cajas del detalle. */
interface LineaSub { icono: string; nombre: string; produccion: number; gastos: number; }
type CajaSub = 'mes' | 'tipo' | 'parte';
interface Detalle {
  meses: { mes: string; etiqueta: string; produccion: number; gastos: number; resultado: number }[];
  gastosTipo: { nombre: string; icono: string; monto: number; pct: number }[];
  partes: { nombre: string; produccion: number; gastos: number; resultado: number }[];
}
type Agrupar = 'producto' | 'tipo' | 'finca' | 'potrero' | 'provincia' | 'distrito' | 'corregimiento';
interface FilaTabla {
  grupo: string; ingreso: number; estimado: number; gastos: number; resultado: number; margen: number | null;
  proyIngreso: number; proyGasto: number; proyResultado: number;
}
interface Mes { mes: string; etiqueta: string; ingreso: number; gasto: number; proyectado: boolean; enCurso: boolean; }

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/**
 * Producción vs gastos: ingresos (ventas reales + valor estimado de lo no
 * vendido) frente a gastos, por región, finca, potrero (ganado) y producto, con
 * proyección por tendencia lineal. El backend acota: asociado lo suyo; capítulo
 * y superadmin, totales.
 */
@Component({
  selector: 'app-reporte-balance',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './reporte-balance.component.html',
  styleUrls: ['./reporte-balance.component.scss']
})
export class ReporteBalanceComponent implements OnInit {
  private readonly api = environment.apiUrl;
  private readonly tiposGasto = inject(TiposGastoService);
  private readonly session = inject(SessionService);
  readonly hoy = new Date().toISOString().slice(0, 10);

  cargando = signal(true);
  error = signal('');
  filas = signal<Fila[]>([]);
  modo = signal<'global' | 'capitulo' | 'propio'>('propio');
  capitulos = signal<{ id_capitulo: number; nombre_capitulo: string }[]>([]);

  readonly periodos = [
    { v: '6', t: 'Últimos 6 meses' }, { v: '12', t: 'Últimos 12 meses' },
    { v: '24', t: 'Últimos 24 meses' }, { v: '36', t: 'Últimos 36 meses' }, { v: 'custom', t: 'Personalizado' }
  ];
  readonly horizontes = [3, 4, 6, 12, 18, 24];
  /** «Otro…»: el asociado escribe los meses (1 a 60). */
  horizonteOtro = signal(false);
  periodo = signal('12');
  desde = signal('');
  hasta = signal('');
  fCapitulo = signal('');
  fProvincia = signal('');
  fDistrito = signal('');
  fCorregimiento = signal('');
  fFinca = signal('');
  fPotrero = signal('');
  fTipo = signal('');
  fProducto = signal('');
  horizonte = signal(6);
  agrupar = signal<Agrupar>('producto');
  readonly agrupaciones: { v: Agrupar; t: string }[] = [
    { v: 'producto', t: 'Producto' }, { v: 'tipo', t: 'Tipo' }, { v: 'finca', t: 'Finca' }, { v: 'potrero', t: 'Potrero' },
    { v: 'provincia', t: 'Provincia' }, { v: 'distrito', t: 'Distrito' }, { v: 'corregimiento', t: 'Corregimiento' }
  ];
  nombreAgrupar = computed(() => this.agrupaciones.find(a => a.v === this.agrupar())?.t || 'Grupo');

  // ---------- Opciones de los filtros (dependientes) ----------
  private unicos(l: (string | null)[]): string[] {
    return [...new Set(l.filter((x): x is string => !!x))].sort((a, b) => a.localeCompare(b, 'es'));
  }
  provincias = computed(() => this.unicos(this.filas().map(f => f.provincia)));
  distritos = computed(() => this.unicos(this.filas().filter(f => !this.fProvincia() || f.provincia === this.fProvincia()).map(f => f.distrito)));
  corregimientos = computed(() => this.unicos(this.filas()
    .filter(f => (!this.fProvincia() || f.provincia === this.fProvincia()) && (!this.fDistrito() || f.distrito === this.fDistrito()))
    .map(f => f.corregimiento)));
  private enRegion = computed(() => this.filas().filter(f =>
    (!this.fProvincia() || f.provincia === this.fProvincia()) &&
    (!this.fDistrito() || f.distrito === this.fDistrito()) &&
    (!this.fCorregimiento() || f.corregimiento === this.fCorregimiento())));
  fincas = computed(() => this.unicos(this.enRegion().map(f => f.nombre_finca)));
  potreros = computed(() => this.unicos(this.enRegion()
    .filter(f => f.clase === 'ganado' && (!this.fFinca() || f.nombre_finca === this.fFinca())).map(f => f.potrero)));
  tipos = computed(() => this.unicos(this.enRegion().map(f => f.tipo)));
  productos = computed(() => this.unicos(this.enRegion().filter(f => !this.fTipo() || f.tipo === this.fTipo()).map(f => f.producto)));

  /** Filas con todos los filtros. Con un potrero elegido solo queda el ganado (los cultivos no tienen potrero). */
  datos = computed(() => this.enRegion().filter(f =>
    (!this.fFinca() || f.nombre_finca === this.fFinca()) &&
    (!this.fPotrero() || (f.clase === 'ganado' && f.potrero === this.fPotrero())) &&
    (!this.fTipo() || f.tipo === this.fTipo()) &&
    (!this.fProducto() || f.producto === this.fProducto())));

  private gastos(f: Pick<Fila, 'gasto' | 'compra' | 'gasto_venta'>): number { return f.gasto + f.compra + f.gasto_venta; }

  // ---------- Serie mensual y proyección ----------
  private mesesRango = computed(() => {
    const [dy, dm] = (this.desde() || this.hoy).slice(0, 7).split('-').map(Number);
    const [hy, hm] = (this.hasta() || this.hoy).slice(0, 7).split('-').map(Number);
    const lista: string[] = [];
    let y = dy, m = dm;
    while ((y < hy || (y === hy && m <= hm)) && lista.length < 120) {
      lista.push(`${y}-${String(m).padStart(2, '0')}`);
      m++; if (m > 12) { m = 1; y++; }
    }
    return lista;
  });

  private serie(filas: Fila[]): { mes: string; ingreso: number; gasto: number; enCurso: boolean }[] {
    const ing = new Map<string, number>();
    const gas = new Map<string, number>();
    for (const f of filas) {
      ing.set(f.mes, (ing.get(f.mes) || 0) + f.ingreso + f.estimado);
      gas.set(f.mes, (gas.get(f.mes) || 0) + this.gastos(f));
    }
    const actual = this.hoy.slice(0, 7);
    return this.mesesRango().map(m => ({ mes: m, ingreso: ing.get(m) || 0, gasto: gas.get(m) || 0, enCurso: m === actual }));
  }

  /** Tendencia lineal sobre los meses completos, desde el primero con movimiento. */
  private proyectar(valores: number[], h: number): number[] {
    const i = valores.findIndex(v => v !== 0);
    const v = i < 0 ? [] : valores.slice(i);
    const n = v.length;
    if (!n) return Array(h).fill(0);
    let a = v[0], b = 0;
    if (n > 1) {
      const mx = (n - 1) / 2;
      const my = v.reduce((s, x) => s + x, 0) / n;
      let num = 0, den = 0;
      v.forEach((x, k) => { num += (k - mx) * (x - my); den += (k - mx) ** 2; });
      b = den ? num / den : 0;
      a = my - b * mx;
    }
    return Array.from({ length: h }, (_, k) => Math.max(0, a + b * (n + k)));
  }

  private proyeccion(filas: Fila[]): { ingreso: number[]; gasto: number[] } {
    const s = this.serie(filas).filter(x => !x.enCurso);
    const h = this.horizonte();
    return { ingreso: this.proyectar(s.map(x => x.ingreso), h), gasto: this.proyectar(s.map(x => x.gasto), h) };
  }

  serieCompleta = computed<Mes[]>(() => {
    const hist = this.serie(this.datos());
    const p = this.proyeccion(this.datos());
    const puntos: Mes[] = hist.map(s => ({ mes: s.mes, etiqueta: this.etiquetaMes(s.mes), ingreso: s.ingreso, gasto: s.gasto, proyectado: false, enCurso: s.enCurso }));
    let [y, m] = (hist.length ? hist[hist.length - 1].mes : this.hoy.slice(0, 7)).split('-').map(Number);
    for (let k = 0; k < this.horizonte(); k++) {
      m++; if (m > 12) { m = 1; y++; }
      const mes = `${y}-${String(m).padStart(2, '0')}`;
      puntos.push({ mes, etiqueta: this.etiquetaMes(mes), ingreso: p.ingreso[k], gasto: p.gasto[k], proyectado: true, enCurso: false });
    }
    return puntos;
  });

  kpis = computed(() => {
    const d = this.datos();
    const suma = (fn: (f: Fila) => number) => d.reduce((s, f) => s + fn(f), 0);
    const ingreso = suma(f => f.ingreso);
    const estimado = suma(f => f.estimado);
    const operacion = suma(f => f.gasto);
    const compra = suma(f => f.compra);
    const venta = suma(f => f.gasto_venta);
    const gastos = operacion + compra + venta;
    const total = ingreso + estimado;
    const proy = this.serieCompleta().filter(p => p.proyectado);
    const proyIngreso = proy.reduce((s, p) => s + p.ingreso, 0);
    const proyGasto = proy.reduce((s, p) => s + p.gasto, 0);
    return {
      ingreso, estimado, total, operacion, compra, venta, gastos,
      propio: suma(f => f.propio),
      resultado: total - gastos,
      margen: total > 0 ? ((total - gastos) / total) * 100 : null,
      proyIngreso, proyGasto, proyResultado: proyIngreso - proyGasto,
      fincas: new Set(d.filter(f => f.id_finca != null).map(f => f.id_finca)).size,
      demo: suma(f => f.demo)
    };
  });

  // ---------- Gráfico ----------
  readonly G = { w: 1200, h: 280, izq: 58, der: 12, arr: 14, abj: 30 };
  hoverMes = signal<number | null>(null);
  grafico = computed(() => {
    const pts = this.serieCompleta();
    const G = this.G;
    const max = Math.max(1, ...pts.map(p => Math.max(p.ingreso, p.gasto)));
    // Incluye el resultado: en un mes con gastos y sin producción la línea baja de cero
    const min = Math.min(0, ...pts.map(p => Math.min(p.ingreso, p.ingreso - p.gasto)));
    const alto = G.h - G.arr - G.abj;
    const y = (v: number) => G.arr + ((max - v) / (max - min)) * alto;
    const paso = (G.w - G.izq - G.der) / Math.max(1, pts.length);
    const ancho = Math.max(2, Math.min(16, paso * 0.36));
    const barras = pts.map((p, i) => {
      const x = G.izq + i * paso + paso / 2;
      const yi = y(Math.max(0, p.ingreso)), yg = y(p.gasto), y0 = y(0);
      return { ...p, x, ancho, xi: x - ancho - 1, xg: x + 1, yi, hi: Math.max(0, y0 - yi), yg, hg: Math.max(0, y0 - yg), yr: y(p.ingreso - p.gasto) };
    });
    const linea = barras.map((b, i) => `${i ? 'L' : 'M'}${b.x.toFixed(1)},${b.yr.toFixed(1)}`).join(' ');
    const ticks = [0, 0.25, 0.5, 0.75, 1].map(t => { const v = min + (max - min) * t; return { v, y: y(v) }; });
    const iCorte = pts.findIndex(p => p.proyectado);
    return {
      barras, linea, ticks, paso, y0: y(0),
      xCorte: iCorte > 0 ? G.izq + iCorte * paso : null,
      salto: Math.max(1, Math.ceil(pts.length / 12))
    };
  });

  // ---------- Tabla agrupada ----------
  private clave(f: Fila, a: Agrupar): string {
    switch (a) {
      case 'producto': return f.producto;
      case 'tipo': return f.tipo;
      case 'finca': return f.nombre_finca;
      case 'potrero': return f.clase === 'ganado' ? `${f.nombre_finca} › ${f.potrero}` : `${f.nombre_finca} › (${f.clase === 'cerdos' ? 'cerdos' : 'cultivos'}, sin potrero)`;
      default: return f[a];
    }
  }

  tabla = computed<FilaTabla[]>(() => {
    const grupos = new Map<string, Fila[]>();
    for (const f of this.datos()) {
      const k = this.clave(f, this.agrupar());
      if (!grupos.has(k)) grupos.set(k, []);
      grupos.get(k)!.push(f);
    }
    return [...grupos.entries()].map(([grupo, fs]) => {
      const ingreso = fs.reduce((s, f) => s + f.ingreso, 0);
      const estimado = fs.reduce((s, f) => s + f.estimado, 0);
      const gastos = fs.reduce((s, f) => s + this.gastos(f), 0);
      const p = this.proyeccion(fs);
      const proyIngreso = p.ingreso.reduce((s, v) => s + v, 0);
      const proyGasto = p.gasto.reduce((s, v) => s + v, 0);
      const total = ingreso + estimado;
      return {
        grupo, ingreso, estimado, gastos, resultado: total - gastos,
        margen: total > 0 ? ((total - gastos) / total) * 100 : null,
        proyIngreso, proyGasto, proyResultado: proyIngreso - proyGasto
      };
    });
  });

  readonly columnas: { clave: keyof FilaTabla; texto: string; num?: boolean }[] = [
    { clave: 'grupo', texto: 'Grupo' },
    { clave: 'ingreso', texto: 'Ventas', num: true }, { clave: 'estimado', texto: 'Estimado', num: true },
    { clave: 'gastos', texto: 'Gastos', num: true }, { clave: 'resultado', texto: 'Resultado', num: true },
    { clave: 'margen', texto: 'Margen', num: true },
    { clave: 'proyIngreso', texto: 'Ingreso proy.', num: true }, { clave: 'proyGasto', texto: 'Gasto proy.', num: true },
    { clave: 'proyResultado', texto: 'Resultado proy.', num: true }
  ];
  orden = signal<{ col: keyof FilaTabla; asc: boolean }>({ col: 'resultado', asc: false });
  filtrosCol = signal<Partial<Record<keyof FilaTabla, string>>>({});

  tablaVisible = computed(() => {
    const { col, asc } = this.orden();
    const fc = this.filtrosCol();
    return this.tabla()
      .filter(r => Object.entries(fc).every(([k, v]) => !v || this.celda(r, k as keyof FilaTabla).toLowerCase().includes(v.toLowerCase())))
      .sort((a, b) => {
        const x = a[col], y = b[col];
        const c = typeof x === 'string' || typeof y === 'string'
          ? String(x ?? '').localeCompare(String(y ?? ''), 'es')
          : (Number(x ?? -Infinity) - Number(y ?? -Infinity));
        return asc ? c : -c;
      });
  });

  /** Los grupos que más dejan y los que pierden (para la tarjeta lateral). */
  mejores = computed(() => [...this.tabla()].sort((a, b) => b.resultado - a.resultado).filter(r => r.resultado > 0).slice(0, 4));
  peores = computed(() => [...this.tabla()].sort((a, b) => a.resultado - b.resultado).filter(r => r.resultado < 0).slice(0, 4));
  /** Escala de las barras de «Lo que más deja»: el cero queda donde termina la pérdida más grande. */
  private escalaDeja = computed(() => {
    const pos = Math.max(0, ...this.mejores().map(r => r.resultado));
    const neg = Math.max(0, ...this.peores().map(r => -r.resultado));
    const total = pos + neg || 1;
    return { total, cero: (neg / total) * 100 };
  });
  ceroDeja = computed(() => this.escalaDeja().cero);
  barraDeja(v: number): { izq: number; ancho: number } {
    const e = this.escalaDeja(), ancho = (Math.abs(v) / e.total) * 100;
    return { izq: v >= 0 ? e.cero : e.cero - ancho, ancho };
  }

  ordenar(col: keyof FilaTabla): void {
    const o = this.orden();
    this.orden.set({ col, asc: o.col === col ? !o.asc : col === 'grupo' });
  }
  iconoOrden(col: keyof FilaTabla): string { const o = this.orden(); return o.col !== col ? '' : o.asc ? '▲' : '▼'; }
  filtrarCol(col: keyof FilaTabla, v: string): void { this.filtrosCol.update(f => ({ ...f, [col]: v })); }

  celda(r: FilaTabla, k: keyof FilaTabla): string {
    if (k === 'grupo') return r.grupo;
    if (k === 'margen') return r.margen === null ? '—' : `${this.num(r.margen)} %`;
    return this.dinero(r[k] as number);
  }

  // ---------- Detalle desplegable de cada línea ----------
  abiertos = signal<Set<string>>(new Set());
  alternar(grupo: string): void {
    this.abiertos.update(s => { const n = new Set(s); n.has(grupo) ? n.delete(grupo) : n.add(grupo); return n; });
  }
  /** Con qué se reparte cada línea: por producto si está agrupada por finca o potrero; si no, por finca. */
  nombreParte = computed(() => ['finca', 'potrero'].includes(this.agrupar()) ? 'producto' : 'finca');

  /** Nombre e ícono de un tipo de gasto (del catálogo, o los dos propios del reporte). */
  tipoGasto(f: Pick<Fila, 'clase' | 'tipo_gasto'>): { nombre: string; icono: string } {
    if (f.tipo_gasto === 'compra_animales') return { nombre: 'Compra de animales', icono: '🐄' };
    if (f.tipo_gasto === 'gasto_venta') return { nombre: 'Gastos de venta', icono: '🚚' };
    if (!f.tipo_gasto) return { nombre: 'Otro', icono: '📦' };
    const t = this.tiposGasto.tipo(f.clase === 'ganado' ? 'res' : f.clase === 'cerdos' ? 'cerdo' : 'produccion', f.tipo_gasto);
    return { nombre: t.nombre, icono: t.icono || '📦' };
  }

  /** Gastos por tipo de un conjunto de filas, de mayor a menor. */
  gastosPorTipo(filas: Fila[]): { nombre: string; icono: string; monto: number; pct: number }[] {
    const m = new Map<string, { nombre: string; icono: string; monto: number }>();
    for (const f of filas) {
      const g = this.gastos(f);
      if (!g) continue;
      const t = this.tipoGasto(f);
      const x = m.get(t.nombre) || { ...t, monto: 0 };
      x.monto += g;
      m.set(t.nombre, x);
    }
    const lista = [...m.values()].sort((a, b) => b.monto - a.monto);
    const max = lista[0]?.monto || 0;
    return lista.map(x => ({ ...x, pct: this.pct(x.monto, max) }));
  }
  gastosTipoTotal = computed(() => this.gastosPorTipo(this.datos()));

  private detalleDe(grupo: string): Detalle {
    const fs = this.datos().filter(f => this.clave(f, this.agrupar()) === grupo);
    const meses = new Map<string, { produccion: number; gastos: number }>();
    const partes = new Map<string, { produccion: number; gastos: number }>();
    const parte = this.nombreParte();
    for (const f of fs) {
      const p = f.ingreso + f.estimado, g = this.gastos(f);
      const mm = meses.get(f.mes) || { produccion: 0, gastos: 0 };
      mm.produccion += p; mm.gastos += g; meses.set(f.mes, mm);
      const k = this.parteDe(f, parte);
      const pp = partes.get(k) || { produccion: 0, gastos: 0 };
      pp.produccion += p; pp.gastos += g; partes.set(k, pp);
    }
    return {
      meses: [...meses.entries()].sort(([a], [b]) => a.localeCompare(b))
        .filter(([, v]) => Math.abs(v.produccion) > 0.004 || v.gastos > 0.004)
        .map(([mes, v]) => ({ mes, etiqueta: this.etiquetaMes(mes), ...v, resultado: v.produccion - v.gastos })),
      gastosTipo: this.gastosPorTipo(fs),
      partes: [...partes.entries()].map(([nombre, v]) => ({ nombre, ...v, resultado: v.produccion - v.gastos }))
        .sort((a, b) => b.resultado - a.resultado)
    };
  }
  private parteDe(f: Fila, parte: string): string {
    return parte === 'producto' ? f.producto : (f.clase === 'ganado' && f.potrero ? `${f.nombre_finca} › ${f.potrero}` : f.nombre_finca);
  }

  // ---------- Desglose dentro de cada caja del detalle (mes, tipo de gasto, finca o producto) ----------
  subAbiertos = signal<Set<string>>(new Set());
  claveSub(grupo: string, caja: CajaSub, clave: string): string { return `${grupo}|${caja}|${clave}`; }
  alternarSub(grupo: string, caja: CajaSub, clave: string): void {
    const k = this.claveSub(grupo, caja, clave);
    this.subAbiertos.update(s => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
  }
  subAbierto(grupo: string, caja: CajaSub, clave: string): boolean { return this.subAbiertos().has(this.claveSub(grupo, caja, clave)); }
  /** Desgloses de lo abierto: un mes y una finca/producto se abren en producción por producto y gastos por tipo; un tipo de gasto, por mes y finca. */
  subDetalles = computed(() => {
    const m = new Map<string, LineaSub[]>();
    for (const k of this.subAbiertos()) {
      const [grupo, caja, clave] = k.split('|');
      m.set(k, this.lineasSub(grupo, caja as CajaSub, clave));
    }
    return m;
  });
  /** Desglose de un mes, un tipo de gasto o una finca/producto dentro de una línea de la tabla. */
  lineasSub(grupo: string, caja: CajaSub, clave: string): LineaSub[] {
      const parte = this.nombreParte();
      let fs = this.datos().filter(f => this.clave(f, this.agrupar()) === grupo);
      if (caja === 'mes') fs = fs.filter(f => f.mes === clave);
      else if (caja === 'parte') fs = fs.filter(f => this.parteDe(f, parte) === clave);
      else fs = fs.filter(f => this.gastos(f) > 0 && this.tipoGasto(f).nombre === clave);
      const lineas = new Map<string, LineaSub>();
      const sumar = (id: string, icono: string, nombre: string, p: number, g: number) => {
        const x = lineas.get(id) || { icono, nombre, produccion: 0, gastos: 0 };
        x.produccion += p; x.gastos += g; lineas.set(id, x);
      };
      for (const f of fs) {
        if (caja === 'tipo') {
          const lugar = parte === 'producto' ? f.producto : this.parteDe(f, 'finca');
          const c = f.concepto ? `${f.concepto} · ` : '';
          sumar(c + f.mes + lugar, f.concepto ? '🧾' : '📅', `${c}${this.etiquetaMes(f.mes)} · ${lugar}`, 0, this.gastos(f));
        } else {
          const p = f.ingreso + f.estimado, g = this.gastos(f);
          if (Math.abs(p) > 0.004) sumar('p' + f.producto, '🌾', `${f.producto}${f.estimado ? ' (incl. estimado)' : ''}`, p, 0);
          if (g > 0.004) { const t = this.tipoGasto(f); const n = f.concepto ? `${t.nombre}: ${f.concepto}` : t.nombre; sumar('g' + n, t.icono, n, 0, g); }
        }
      }
      const lista = [...lineas.entries()].sort(([a], [b]) => caja === 'tipo' ? a.localeCompare(b) : 0).map(([, v]) => v);
      if (caja !== 'tipo') lista.sort((a, b) => (b.produccion - a.produccion) || (b.gastos - a.gastos));
      return lista;
  }
  /** Para el PDF: cada línea visible con su detalle completo y cada desglose ya abierto. */
  private desglosesPdf() {
    const txt = (l: LineaSub[]) => l.map(x => ({
      nombre: x.nombre,
      texto: [x.produccion ? this.dinero(x.produccion) : '', x.gastos ? '- ' + this.dinero(x.gastos) : ''].filter(Boolean).join('  ')
    }));
    return this.tablaVisible().map(r => {
      const d = this.detalleDe(r.grupo);
      const fila = (nombre: string, p: number, g: number, res: number, sub: LineaSub[]) =>
        ({ nombre, produccion: this.dinero(p), gastos: this.dinero(g), resultado: this.dinero(res), negativo: res < 0, sub: txt(sub) });
      return {
        grupo: r.grupo, resultado: this.dinero(r.resultado), negativo: r.resultado < 0,
        meses: d.meses.map(m => fila(m.etiqueta, m.produccion, m.gastos, m.resultado, this.lineasSub(r.grupo, 'mes', m.mes))),
        tipos: d.gastosTipo.map(g => ({ nombre: g.nombre, monto: this.dinero(g.monto), sub: txt(this.lineasSub(r.grupo, 'tipo', g.nombre)) })),
        partes: d.partes.map(p => fila(p.nombre, p.produccion, p.gastos, p.resultado, this.lineasSub(r.grupo, 'parte', p.nombre)))
      };
    });
  }
  sub(grupo: string, caja: CajaSub, clave: string): LineaSub[] { return this.subDetalles().get(this.claveSub(grupo, caja, clave)) || []; }

  /** Detalle solo de las líneas abiertas. */
  detalles = computed(() => {
    const m = new Map<string, Detalle>();
    for (const g of this.abiertos()) m.set(g, this.detalleDe(g));
    return m;
  });

  // ---------- Informe ejecutivo en PDF ----------
  generandoPdf = signal(false);
  async imprimirPdf(): Promise<void> {
    this.generandoPdf.set(true);
    try {
      const k = this.kpis();
      const h = this.horizonte();
      const alcance = this.modo() === 'global'
        ? (this.fCapitulo() ? (this.capitulos().find(c => String(c.id_capitulo) === this.fCapitulo())?.nombre_capitulo || 'Capítulo') : 'Todos los capítulos')
        : this.modo() === 'propio' ? 'Mis fincas y reses' : 'Totales del capítulo';
      const fecha = (iso: string) => iso ? iso.split('-').reverse().join('/') : '';
      const filtros = [
        { etiqueta: 'Período', valor: `${fecha(this.desde())} al ${fecha(this.hasta())}` },
        { etiqueta: 'Alcance', valor: alcance },
        { etiqueta: 'Provincia', valor: this.fProvincia() || 'Todas' },
        { etiqueta: 'Distrito', valor: this.fDistrito() || 'Todos' },
        { etiqueta: 'Corregimiento', valor: this.fCorregimiento() || 'Todos' },
        { etiqueta: 'Finca', valor: this.fFinca() || 'Todas' },
        { etiqueta: 'Potrero', valor: this.fPotrero() || 'Todos' },
        { etiqueta: 'Tipo', valor: this.fTipo() || 'Todos' },
        { etiqueta: 'Producto', valor: this.fProducto() || 'Todos' },
        { etiqueta: 'Agrupado por', valor: this.nombreAgrupar() },
        { etiqueta: 'Proyección', valor: `${h} meses` }
      ];
      const mejor = this.mejores()[0], peor = this.peores()[0], gt = this.gastosTipoTotal()[0];
      const resumen = [
        `Producción del período: ${this.dinero(k.total)} (ventas ${this.dinero(k.ingreso)} y estimado de lo no vendido ${this.dinero(k.estimado)}), en ${k.fincas} finca(s).`,
        `Gastos: ${this.dinero(k.gastos)} (insumos y trabajo ${this.dinero(k.operacion)}, compra de animales ${this.dinero(k.compra)}, gastos de venta ${this.dinero(k.venta)}).`,
        `${k.resultado < 0 ? 'Pérdida' : 'Ganancia'} del período: ${this.dinero(k.resultado)}${k.margen === null ? '' : `, margen de ${this.num(k.margen)} %`}.`,
        `Proyección para los próximos ${h} meses: producción ${this.dinero(k.proyIngreso)}, gastos ${this.dinero(k.proyGasto)}, resultado ${this.dinero(k.proyResultado)}.`,
        ...(gt ? [`El gasto principal es «${gt.nombre}»: ${this.dinero(gt.monto)}.`] : []),
        ...(mejor ? [`Lo que más deja (por ${this.nombreAgrupar().toLowerCase()}): ${mejor.grupo}, ${this.dinero(mejor.resultado)}.`] : []),
        ...(peor ? [`Con mayor pérdida: ${peor.grupo}, ${this.dinero(peor.resultado)}.`] : []),
        ...(k.propio > 0 && this.modo() === 'propio' ? [`Trabajo propio o de la familia (no sumado a los gastos): ${this.dinero(k.propio)}.`] : [])
      ];
      const maxTipo = this.gastosTipoTotal()[0]?.monto || 0;
      const { verInformeBalance } = await import('../../core/pdf/reporte-balance-pdf');
      const u = this.session.user();
      const persona = {
        etiqueta: this.modo() === 'propio' ? 'Asociado' : 'Preparado por',
        nombre: String(u?.nombre || '').trim(),
        detalle: [u?.nombreCapitulo, `Generado el ${fecha(this.hoy)}`].filter(Boolean).join('   ·   ')
      };
      await verInformeBalance({
        alcance, filtros, resumen, persona,
        kpis: [
          { etiqueta: 'Producción', valor: this.dinero(k.total), sub: 'ventas + estimado', color: '#059669' },
          { etiqueta: 'Gastos', valor: this.dinero(k.gastos), sub: `${k.fincas} finca(s)`, color: '#e11d48' },
          { etiqueta: k.resultado < 0 ? 'Pérdida' : 'Ganancia', valor: this.dinero(k.resultado), sub: k.margen === null ? 'sin producción' : `margen ${this.num(k.margen)} %`, color: k.resultado < 0 ? '#e11d48' : '#2563eb' },
          { etiqueta: `Proyección ${h} meses`, valor: this.dinero(k.proyResultado), sub: 'resultado esperado', color: '#2563eb' }
        ],
        serie: this.serieCompleta().map(p => ({ etiqueta: p.etiqueta, ingreso: p.ingreso, gasto: p.gasto, proyectado: p.proyectado })),
        horizonte: h,
        gastosTipo: this.gastosTipoTotal().map(g => ({ etiqueta: g.nombre, pct: this.pct(g.monto, maxTipo), texto: this.dinero(g.monto) })),
        gastosResumen: [
          { etiqueta: 'Insumos y trabajo', pct: this.pct(k.operacion, k.gastos), texto: this.dinero(k.operacion) },
          { etiqueta: 'Compra de animales', pct: this.pct(k.compra, k.gastos), texto: this.dinero(k.compra), color: '#f59e0b' },
          { etiqueta: 'Gastos de venta', pct: this.pct(k.venta, k.gastos), texto: this.dinero(k.venta), color: '#94a3b8' }
        ],
        resultados: [...this.tabla()].sort((a, b) => b.resultado - a.resultado).map(r => ({ etiqueta: r.grupo, valor: r.resultado, texto: this.dinero(r.resultado) })),
        agrupadoPor: this.nombreAgrupar(),
        columnas: this.columnas.map(c => ({ texto: c.clave === 'grupo' ? this.nombreAgrupar() : c.texto, num: c.num })),
        filas: this.tablaVisible().map(r => this.columnas.map(c => this.celda(r, c.clave))),
        desgloses: this.desglosesPdf(),
        parteTitulo: this.nombreParte() === 'producto' ? 'Por producto' : 'Por finca',
        demo: k.demo
      });
    } catch (e: any) {
      avisar(e?.message || 'No se pudo generar el PDF.', 'error');
    } finally {
      this.generandoPdf.set(false);
    }
  }

  // ---------- Carga y filtros ----------
  ngOnInit(): void {
    this.tiposGasto.cargar();
    this.aplicarPeriodo('12');
  }

  aplicarPeriodo(v: string): void {
    this.periodo.set(v);
    if (v === 'custom') return;
    const d = new Date();
    this.desde.set(new Date(d.getFullYear(), d.getMonth() - Number(v) + 1, 1).toISOString().slice(0, 10));
    this.hasta.set(this.hoy);
    this.cargar();
  }
  cambiarFechas(c: 'desde' | 'hasta', v: string): void {
    (c === 'desde' ? this.desde : this.hasta).set(v);
    this.periodo.set('custom');
    if (this.desde() && this.hasta() && this.desde() <= this.hasta()) this.cargar();
  }
  elegirHorizonte(v: string): void {
    if (v === 'otro') { this.horizonteOtro.set(true); return; }
    this.horizonteOtro.set(false);
    this.horizonte.set(+v);
  }
  horizonteManual(v: number | string): void {
    const n = Math.round(Number(v));
    if (Number.isFinite(n) && n >= 1) this.horizonte.set(Math.min(60, n));
  }
  cambiarCapitulo(v: string): void { this.fCapitulo.set(v); this.cargar(); }
  cambiarProvincia(v: string): void { this.fProvincia.set(v); this.fDistrito.set(''); this.fCorregimiento.set(''); this.fFinca.set(''); this.fPotrero.set(''); }
  cambiarDistrito(v: string): void { this.fDistrito.set(v); this.fCorregimiento.set(''); this.fFinca.set(''); this.fPotrero.set(''); }
  cambiarCorregimiento(v: string): void { this.fCorregimiento.set(v); this.fFinca.set(''); this.fPotrero.set(''); }
  cambiarFinca(v: string): void { this.fFinca.set(v); this.fPotrero.set(''); }
  cambiarTipo(v: string): void { this.fTipo.set(v); this.fProducto.set(''); }
  limpiar(): void {
    for (const s of [this.fProvincia, this.fDistrito, this.fCorregimiento, this.fFinca, this.fPotrero, this.fTipo, this.fProducto]) s.set('');
    this.filtrosCol.set({});
  }

  async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set('');
    try {
      const qs = new URLSearchParams({ desde: this.desde(), hasta: this.hasta() });
      if (this.fCapitulo()) qs.set('capitulo', this.fCapitulo());
      const r = await fetch(`${this.api}/reportes/balance?${qs}`, {
        headers: { Authorization: `Bearer ${localStorage.getItem('agro_session_token') || ''}` }
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.message || 'No se pudo cargar el reporte.');
      this.filas.set(j.filas || []);
      this.modo.set(j.modo || 'propio');
      this.capitulos.set(j.capitulos || []);
    } catch (e: any) {
      this.error.set(e?.message || 'No se pudo cargar el reporte.');
      this.filas.set([]);
    } finally {
      this.cargando.set(false);
    }
  }

  exportar(): void {
    const enc = this.columnas.map(c => c.clave === 'grupo' ? this.nombreAgrupar() : c.texto);
    const filas = this.tablaVisible().map(r => this.columnas.map(c => {
      const v = r[c.clave];
      return c.clave === 'grupo' ? r.grupo : v === null ? '' : (v as number).toFixed(2);
    }));
    const csv = [enc, ...filas].map(f => f.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = `produccion-vs-gastos-${this.hoy}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ---------- Formato ----------
  num(v: number): string { return new Intl.NumberFormat('es-PA', { maximumFractionDigits: 1 }).format(v || 0); }
  dinero(v: number): string { return `B/. ${new Intl.NumberFormat('es-PA', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v || 0)}`; }
  corto(v: number): string {
    const a = Math.abs(v);
    return a >= 1e6 ? `${this.num(v / 1e6)} M` : a >= 1e3 ? `${this.num(v / 1e3)} k` : this.num(v);
  }
  etiquetaMes(m: string): string { const [y, mm] = m.split('-').map(Number); return `${MESES[mm - 1]} ${String(y).slice(2)}`; }
  pct(v: number, total: number): number { return total > 0 ? Math.max(0, Math.min(100, (v / total) * 100)) : 0; }
}
