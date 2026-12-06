import { Component, OnInit, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { avisar, confirmar } from '../../core/avisos/avisos';

interface Fila {
  mes: string; id_finca: number; nombre_finca: string; id_propietario: number;
  tipo: string; producto: string; unidad: string;
  provincia: string; distrito: string; corregimiento: string;
  cantidad: number; valor: number; registros: number; demo: number;
}
type Nivel = 'provincia' | 'distrito' | 'corregimiento';
interface PuntoMes { mes: string; etiqueta: string; valor: number; proyectado: boolean; enCurso: boolean; }
interface FilaTabla {
  producto: string; unidad: string; tipo: string; sector: string; fincas: number;
  cantidad: number; valor: number; promedio: number; tendencia: number; proyCantidad: number; proyValor: number;
}

const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

/**
 * Reporte de producción: por tipo de producto, producto y sector (provincia /
 * distrito / corregimiento), con proyección a N meses por tendencia lineal.
 * Acceso por Roles y Permisos; el backend acota: superadmin todo, adm/tesorero
 * su capítulo, asociado solo sus fincas.
 */
@Component({
  selector: 'app-reporte-produccion',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './reporte-produccion.component.html',
  styleUrls: ['./reporte-produccion.component.scss']
})
export class ReporteProduccionComponent implements OnInit {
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
  provincias = computed(() => this.unicos(this.filas().map(f => f.provincia)));
  distritos = computed(() => this.unicos(this.filas().filter(f => !this.fProvincia() || f.provincia === this.fProvincia()).map(f => f.distrito)));
  corregimientos = computed(() => this.unicos(this.filas()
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
  textoMedida(v: number): string { return this.porCantidad() ? `${this.num(v)} ${this.unidad()}`.trim() : `B/. ${this.dinero(v)}`; }
  corto(v: number): string {
    const a = Math.abs(v);
    const s = a >= 1e6 ? `${this.num(v / 1e6)} M` : a >= 1e3 ? `${this.num(v / 1e3)} k` : this.num(v);
    return this.porCantidad() ? s : `B/. ${s}`;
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
    const hist = this.serieHistorica();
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
  private sectorDe(f: Fila): string {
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
    this.filtrosCol.set({});
  }

  async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set('');
    try {
      const q = new URLSearchParams({ desde: this.desde(), hasta: this.hasta() });
      if (this.fCapitulo()) q.set('capitulo', this.fCapitulo());
      const token = localStorage.getItem('agro_session_token');
      const r = await fetch(`${this.api}/reportes/produccion?${q}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.message || 'No se pudo cargar el reporte.');
      this.filas.set(d.filas || []);
      this.modo.set(d.modo || 'capitulo');
      if (d.capitulos?.length) this.capitulos.set(d.capitulos);
    } catch (e: any) {
      this.error.set(e.message || 'Error de conexión');
      this.filas.set([]);
    } finally {
      this.cargando.set(false);
    }
  }

  exportar(): void {
    const enc = ['Producto', 'Unidad', 'Tipo', 'Sector', 'Fincas', 'Producido', 'Promedio mensual', 'Tendencia %/mes', `Proyección ${this.horizonte()} meses`, 'Valor proyectado B/.'];
    const filas = this.tablaVisible().map(r => [r.producto, r.unidad, r.tipo, r.sector, r.fincas, r.cantidad.toFixed(2), r.promedio.toFixed(2), r.tendencia.toFixed(1), r.proyCantidad.toFixed(2), r.proyValor.toFixed(2)]);
    const csv = [enc, ...filas].map(f => f.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = `reporte-produccion-${this.hoy}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ---------- Informe ejecutivo en PDF ----------
  generandoPdf = signal(false);

  async imprimirPdf(): Promise<void> {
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
      await verInformeProduccion({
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
        demo: this.registrosDemo()
      });
    } catch (e: any) {
      avisar(e.message || 'No se pudo generar el PDF.', 'error');
    } finally {
      this.generandoPdf.set(false);
    }
  }

  // ---------- Datos de prueba ----------
  generandoDemo = signal(false);
  /** Registros de prueba dentro de lo que se está viendo. */
  registrosDemo = computed(() => this.filas().reduce((s, f) => s + (f.demo || 0), 0));

  async generarDemo(): Promise<void> {
    const ok = await confirmar(
      'Se crearán registros de producción de PRUEBA en tus propias fincas (18 meses, en cada producto activo) para ver el reporte y la proyección. No cambian la existencia y se pueden borrar con "Borrar datos de prueba".',
      { titulo: 'Generar datos de prueba', aceptar: 'Generar' }
    );
    if (!ok) return;
    await this.llamarDemo('POST');
  }
  async borrarDemo(): Promise<void> {
    const ok = await confirmar('Se borrarán todos los registros de prueba de tus fincas. Los registros reales no se tocan.', { titulo: 'Borrar datos de prueba', aceptar: 'Borrar', peligro: true });
    if (!ok) return;
    await this.llamarDemo('DELETE');
  }
  private async llamarDemo(metodo: 'POST' | 'DELETE'): Promise<void> {
    this.generandoDemo.set(true);
    try {
      const token = localStorage.getItem('agro_session_token');
      const r = await fetch(`${this.api}/reportes/produccion/demo`, {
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
