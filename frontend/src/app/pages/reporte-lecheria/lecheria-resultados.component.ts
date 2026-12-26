import { Component, OnInit, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { fechaCorta, hoyLocal } from '../../core/geo/potrero-estado';

/** Un producto de leche de una finca, con sus totales del período. */
type CampoCal = 'grasa' | 'solidos' | 'bacterias' | 'celulas' | 'temperatura';
interface FilaCalidad {
  id_venta: number; fecha: string; id: number; nombre_finca: string; comprador: string | null;
  calidad: Partial<Record<CampoCal, number>> | null; precio: number | null; bonificacion: number; precio_neto: number | null;
}

interface FilaLeche {
  id: number; finca_id: number; nombre_finca: string; propietario: string; provincia: string;
  producto: string; unidad: string; existencia: number; precio: number; activo: boolean;
  ordeno: number; manana: number; tarde: number; dias_ordeno: number;
  entregado: number; por_cobrar: number; por_cobrar_valor?: number | null;
  vendido: number; directo: number; bruto: number; descuentos: number; neto: number; no_pagado: number; sin_cobrar: number; ventas: number;
  animales: number; casa: number; perdida: number; otro: number;
  gasto: number; propio: number;
  /** Producción por vaca (L8): controles del período y vacas en ordeño o secas hoy. */
  controles?: number; vacas_control?: number; litros_vaca_control?: number | null; vacas_ordeno?: number | null; vacas_secas?: number | null;
}
interface VacaInforme {
  id_res: number; arete: string | null; nombre: string | null; nombre_finca: string; finca_id: number;
  controles: number; promedio: number; maximo: number; ultimo: number; ultima_fecha: string;
}

type Atajo = 'semana' | 'quincena' | 'mes' | 'anio' | '';

/** Destinos de la leche ordeñada, en orden fijo (paleta de los informes). */
const DESTINOS = [
  { clave: 'entregado', texto: 'Entregada a planta', icono: '🏭', color: '#257de0' },
  { clave: 'directo', texto: 'Venta directa', icono: '💰', color: '#00b894' },
  { clave: 'animales', texto: 'Terneros y animales', icono: '🐄', color: '#8b5cf6' },
  { clave: 'casa', texto: 'Para la casa', icono: '🏠', color: '#f2a600' },
  { clave: 'perdida', texto: 'Pérdida', icono: '⚠️', color: '#dc3c3d' },
  { clave: 'otro', texto: 'Otro uso', icono: '📦', color: '#9ca3af' }
] as const;

const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);

/**
 * Lechería › Producción y ventas: ordeño, entregas a la planta, ventas, salidas sin
 * venta (merma) y gastos de la leche en un período. El asociado ve sus fincas; el
 * capítulo y el superadmin, totales por finca (nunca un gasto suelto).
 */
@Component({
  selector: 'app-lecheria-resultados',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './lecheria-resultados.component.html',
  styleUrls: ['../reporte-produccion/reporte-produccion.component.scss', './lecheria-resultados.component.scss']
})
export class LecheriaResultadosComponent implements OnInit {
  private readonly api = environment.apiUrl;
  readonly destinos = DESTINOS;

  cargando = signal(true);
  error = signal('');
  modo = signal<'global' | 'capitulo' | 'propio'>('propio');
  capitulos = signal<{ id_capitulo: number; nombre_capitulo: string }[]>([]);
  private filas = signal<FilaLeche[]>([]);
  serie = signal<{ fecha: string; litros: number }[]>([]);
  gastosTipo = signal<{ tipo: string; nombre: string; icono: string; monto: number }[]>([]);

  // ---------- Filtros ----------
  desde = signal('');
  hasta = signal('');
  atajo = signal<Atajo>('mes');
  fCapitulo = signal('');
  fFinca = signal('');

  fincas = computed(() => {
    const m = new Map<number, string>();
    this.filas().forEach(f => m.set(f.finca_id, f.nombre_finca));
    return [...m.entries()].map(([id, nombre]) => ({ id, nombre })).sort((a, b) => a.nombre.localeCompare(b.nombre));
  });

  // ---------- Calidad de la leche (L5) ----------
  calidad = signal<FilaCalidad[]>([]);
  camposCal = signal<{ clave: CampoCal; nombre: string; unidad: string }[]>([]);
  refsCal = signal<{ campo: CampoCal; tipo: 'min' | 'max'; valor: number }[]>([]);
  /** Pagos con calidad de las leches a la vista (respeta el filtro de finca). */
  calidadLista = computed(() => { const ids = new Set(this.lista().map(f => f.id)); return this.calidad().filter(q => ids.has(q.id)); });
  /** Promedio de cada dato entre los pagos que lo traen. */
  calidadProm = computed(() => {
    const l = this.calidadLista();
    const out: Partial<Record<CampoCal, number | null>> = {};
    for (const c of this.camposCal()) {
      const v = l.map(q => q.calidad?.[c.clave]).filter((x): x is number => typeof x === 'number');
      out[c.clave] = v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
    }
    return out;
  });
  fueraCal(campo: CampoCal, v: number | null | undefined): boolean {
    if (v === null || v === undefined) return false;
    const r = this.refsCal().find(x => x.campo === campo);
    return !!r && (r.tipo === 'min' ? v < r.valor : v > r.valor);
  }
  datoCal(campo: CampoCal, v: number | null | undefined): string {
    if (v === null || v === undefined) return '—';
    if (campo === 'bacterias' || campo === 'celulas') return Math.round(v / 1000).toLocaleString('es-PA') + ' mil';
    if (campo === 'temperatura') return v.toLocaleString('es-PA', { maximumFractionDigits: 1 }) + ' °C';
    return v.toLocaleString('es-PA', { maximumFractionDigits: 2 }) + ' %';
  }
  refTexto(campo: CampoCal): string {
    const r = this.refsCal().find(x => x.campo === campo);
    return r ? (r.tipo === 'min' ? 'mín. ' : 'máx. ') + this.datoCal(campo, r.valor) : '';
  }

  lista = computed(() => this.filas().filter(f => !this.fFinca() || String(f.finca_id) === this.fFinca()));

  // ---------- Producción por vaca (L8) ----------
  vacas = signal<VacaInforme[]>([]);
  vacasLista = computed(() => this.vacas().filter(v => !this.fFinca() || String(v.finca_id) === this.fFinca()));
  porVaca = computed(() => {
    const l = this.lista();
    // Las vacas son de la finca: si la finca tiene varias leches, se cuentan una sola vez
    const porFinca = new Map<number, FilaLeche>();
    for (const f of l) if (!porFinca.has(f.finca_id)) porFinca.set(f.finca_id, f);
    const ordeno = [...porFinca.values()].reduce((a, f) => a + (f.vacas_ordeno || 0), 0);
    const secas = [...porFinca.values()].reduce((a, f) => a + (f.vacas_secas || 0), 0);
    const conControl = l.filter(f => f.vacas_control && f.litros_vaca_control != null);
    const pesos = conControl.reduce((a, f) => a + (f.vacas_control || 0), 0);
    const litrosControl = pesos ? conControl.reduce((a, f) => a + (f.litros_vaca_control || 0) * (f.vacas_control || 0), 0) / pesos : null;
    const vacasControl = l.reduce((a, f) => a + (f.vacas_control || 0), 0);
    const controles = l.reduce((a, f) => a + (f.controles || 0), 0);
    const porDia = this.tot().porDia;
    return { ordeno, secas, litrosControl, vacasControl, controles, litrosVacaDia: ordeno && porDia ? porDia / ordeno : null };
  });
  /** Promedio de las vacas del período, para marcar la que rinde menos del 70 %. */
  promedioVacas = computed(() => { const l = this.vacasLista(); return l.length ? l.reduce((a, v) => a + v.promedio, 0) / l.length : 0; });
  nombreVaca(v: VacaInforme): string { return [v.arete, v.nombre].filter(Boolean).join(' · ') || 'Res #' + v.id_res; }
  rindePoco(v: VacaInforme): boolean { return this.vacasLista().length >= 3 && v.promedio < this.promedioVacas() * 0.7; }

  /** Período corto para títulos: «1–24 dic», «28 nov–5 dic» o «1 dic 2025–24 dic 2026». */
  periodoCorto = computed(() => {
    const d = this.desde(), h = this.hasta();
    if (!d || !h) return '';
    const M = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
    const [ya, ma, da] = d.split('-').map(Number), [yb, mb, db] = h.split('-').map(Number);
    if (ya !== yb) return `${da} ${M[ma - 1]} ${ya}–${db} ${M[mb - 1]} ${yb}`;
    return ma === mb ? `${da}–${db} ${M[mb - 1]}` : `${da} ${M[ma - 1]}–${db} ${M[mb - 1]}`;
  });

  /** Totales de lo que se ve. */
  tot = computed(() => {
    const l = this.lista();
    const s = (k: keyof FilaLeche) => l.reduce((a, f) => a + (Number(f[k]) || 0), 0);
    const t = {
      ordeno: s('ordeno'), manana: s('manana'), tarde: s('tarde'),
      entregado: s('entregado'), por_cobrar: s('por_cobrar'),
      vendido: s('vendido'), directo: s('directo'), bruto: s('bruto'), descuentos: s('descuentos'), neto: s('neto'), no_pagado: s('no_pagado'), sin_cobrar: s('sin_cobrar'),
      animales: s('animales'), casa: s('casa'), perdida: s('perdida'), otro: s('otro'),
      gasto: s('gasto'), propio: s('propio'), existencia: s('existencia'),
      porCobrarValor: l.reduce((a, f) => a + (f.por_cobrar_valor ?? f.por_cobrar * (f.precio || 0)), 0)
    };
    const dias = this.diasPeriodo();
    const merma = t.perdida + t.no_pagado;
    return {
      ...t, merma,
      mermaPct: t.ordeno > 0 ? (merma / t.ordeno) * 100 : 0,
      porDia: dias > 0 ? t.ordeno / dias : 0,
      precioLitro: t.vendido > 0 ? t.neto / t.vendido : 0,
      costoLitro: t.ordeno > 0 ? t.gasto / t.ordeno : 0,
      cobrado: Math.max(0, t.neto - t.sin_cobrar),
      /** Por cobrar en dinero: pagos a crédito con saldo + litros entregados sin liquidar (aprox., al precio de la leche). */
      porCobrarDinero: t.sin_cobrar + t.porCobrarValor,
      resultado: t.neto - t.gasto,
      margen: t.neto > 0 ? ((t.neto - t.gasto) / t.neto) * 100 : null
    };
  });

  /** ¿A dónde fue la leche? Cada destino con sus litros y su parte del total que salió. */
  reparto = computed(() => {
    const t = this.tot();
    const filas = DESTINOS.map(d => ({ ...d, litros: (t as any)[d.clave] as number }));
    const total = filas.reduce((a, d) => a + d.litros, 0);
    return { total, filas: filas.map(d => ({ ...d, pct: total > 0 ? (d.litros / total) * 100 : 0 })) };
  });

  /** Ordeño por día del período (los días sin ordeño quedan en cero). */
  barras = computed(() => {
    const m = new Map(this.serie().map(x => [x.fecha, x.litros]));
    const dias: { fecha: string; litros: number }[] = [];
    if (!this.desde() || !this.hasta()) return { dias, max: 0 };
    const fin = Date.parse(this.hasta() + 'T00:00:00Z');
    for (let t = Date.parse(this.desde() + 'T00:00:00Z'); t <= fin && dias.length < 400; t += 86400000) {
      const f = new Date(t).toISOString().slice(0, 10);
      dias.push({ fecha: f, litros: m.get(f) || 0 });
    }
    return { dias, max: Math.max(0, ...dias.map(d => d.litros)) };
  });

  maxGasto = computed(() => Math.max(0, ...this.gastosTipo().map(g => g.monto)));

  ngOnInit(): void {
    this.elegirAtajo('mes');
  }

  private diasPeriodo(): number {
    if (!this.desde() || !this.hasta()) return 0;
    return Math.round((Date.parse(this.hasta()) - Date.parse(this.desde())) / 86400000) + 1;
  }

  elegirAtajo(a: Exclude<Atajo, ''>): void {
    const hoy = new Date();
    const y = hoy.getFullYear(), m = hoy.getMonth(), d = hoy.getDate();
    let ini: Date;
    if (a === 'semana') {
      ini = new Date(y, m, d - ((hoy.getDay() + 6) % 7)); // lunes
    } else if (a === 'quincena') {
      ini = new Date(y, m, d <= 15 ? 1 : 16);
    } else if (a === 'mes') {
      ini = new Date(y, m, 1);
    } else {
      ini = new Date(y, 0, 1);
    }
    this.atajo.set(a);
    this.desde.set(iso(ini));
    this.hasta.set(hoyLocal());
    this.cargar();
  }

  cambiarFecha(campo: 'desde' | 'hasta', v: string): void {
    (campo === 'desde' ? this.desde : this.hasta).set(v);
    this.atajo.set('');
    if (this.desde() && this.hasta() && this.desde() <= this.hasta()) this.cargar();
  }

  cambiarCapitulo(v: string): void {
    this.fCapitulo.set(v);
    this.fFinca.set('');
    this.cargar();
  }

  async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set('');
    try {
      const q = new URLSearchParams({ desde: this.desde(), hasta: this.hasta() });
      if (this.fCapitulo()) q.set('capitulo', this.fCapitulo());
      const token = localStorage.getItem('agro_session_token');
      const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
      const r = await fetch(`${this.api}/reportes/lecheria/resultados?${q}`, { headers });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.message || 'No se pudieron cargar los resultados de la leche.');
      this.modo.set(d.modo || 'propio');
      if (d.capitulos?.length) this.capitulos.set(d.capitulos);
      this.filas.set(d.filas || []);
      this.serie.set(d.serie || []);
      this.gastosTipo.set(d.gastos_tipo || []);
      this.calidad.set(d.calidad || []); this.camposCal.set(d.campos_calidad || []); this.refsCal.set(d.referencias_calidad || []);
      this.vacas.set(d.vacas || []);
      if (this.fFinca() && !this.fincas().some(f => String(f.id) === this.fFinca())) this.fFinca.set('');
    } catch (e: any) {
      this.error.set(e.message);
      this.filas.set([]); this.serie.set([]); this.gastosTipo.set([]); this.calidad.set([]); this.vacas.set([]);
    } finally {
      this.cargando.set(false);
    }
  }

  // ---------- Formato ----------
  num(n: number, d = 0): string {
    return (Number(n) || 0).toLocaleString('es-PA', { minimumFractionDigits: d, maximumFractionDigits: d });
  }
  litros(n: number): string {
    return `${this.num(n, n % 1 ? 1 : 0)} l`;
  }
  dinero(n: number): string {
    const v = Number(n) || 0;
    return `${v < 0 ? '−' : ''}B/. ${Math.abs(v).toLocaleString('es-PA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  fecha(f: string): string {
    return fechaCorta(f);
  }
  /** Ganancia de un renglón: neto − gastos. */
  resultado(f: FilaLeche): number {
    return f.neto - f.gasto;
  }
  costoLitro(f: FilaLeche): number | null {
    return f.ordeno > 0 && f.gasto > 0 ? f.gasto / f.ordeno : null;
  }
  merma(f: FilaLeche): number {
    return f.perdida + f.no_pagado;
  }

  generandoPdf = signal(false);

  /** Texto del alcance: mis fincas, el capítulo o todos. */
  private alcance(): string {
    if (this.modo() === 'propio') return 'Mis fincas';
    if (this.modo() === 'capitulo') return 'Fincas del capítulo';
    const c = this.capitulos().find(x => String(x.id_capitulo) === this.fCapitulo());
    return c ? `Capítulo ${c.nombre_capitulo}` : 'Todos los capítulos';
  }

  /** Informe en PDF con lo que se ve en pantalla (mismos filtros). */
  async informePdf(): Promise<void> {
    if (this.generandoPdf()) return;
    this.generandoPdf.set(true);
    try {
      const t = this.tot();
      const propio = this.modo() === 'propio';
      const periodo = `${this.fecha(this.desde())} a ${this.fecha(this.hasta())}`;
      const finca = this.fincas().find(f => String(f.id) === this.fFinca());
      const nombres: Record<string, string> = { semana: 'Esta semana', quincena: 'Esta quincena', mes: 'Este mes', anio: 'Este año' };
      const n = this.lista().length;
      const resumen = [
        `Se ordeñaron ${this.litros(t.ordeno)} en ${n} producto(s) de leche: ${this.litros(t.porDia)} por día en promedio (mañana ${this.litros(t.manana)}, tarde ${this.litros(t.tarde)}).`,
        t.vendido > 0
          ? `Se cobraron ${this.dinero(t.neto)} netos por ${this.litros(t.vendido)} (${this.dinero(t.precioLitro)} por litro)${t.descuentos ? `, después de ${this.dinero(t.descuentos)} en descuentos` : ''}.`
          : 'No hubo ventas ni pagos de la planta en el período.',
        t.gasto > 0
          ? `Los gastos sumaron ${this.dinero(t.gasto)}: ${this.dinero(t.costoLitro)} por litro ordeñado${t.propio ? `. El trabajo propio (${this.dinero(t.propio)}) va aparte` : ''}.`
          : 'No se anotaron gastos de la leche en el período.',
        `Resultado: ${this.dinero(t.resultado)}${t.margen !== null ? ` (margen ${this.num(t.margen, 1)} %)` : ''}.`,
        t.merma > 0
          ? `Merma: ${this.litros(t.merma)}, el ${this.num(t.mermaPct, 1)} % del ordeño (pérdida ${this.litros(t.perdida)}, no pagado por la planta ${this.litros(t.no_pagado)}).`
          : 'No hubo merma en el período.',
        ...(t.sin_cobrar > 0 ? [`De las ventas, ${this.dinero(t.sin_cobrar)} se vendieron a crédito y todavía no se han cobrado.`] : []),
        ...(t.por_cobrar > 0 ? [`Quedan ${this.litros(t.por_cobrar)} entregados a la planta sin liquidar${t.porCobrarValor ? ` (aprox. ${this.dinero(t.porCobrarValor)})` : ''}.`] : [])
      ];
      const rojo = '#c00000', verde = '#0a7d1f';
      const columnas = [
        { texto: 'Finca' }, ...(propio ? [] : [{ texto: 'Propietario' }]), { texto: 'Producto' },
        { texto: 'Ordeñado', num: true }, { texto: 'A planta', num: true }, { texto: 'Sin liquidar', num: true }, { texto: 'Venta directa', num: true },
        { texto: 'Neto', num: true }, { texto: 'Merma', num: true }, { texto: `Gastos (${this.periodoCorto()})`, num: true }, { texto: 'Costo/l', num: true }, { texto: 'Resultado', num: true }
      ];
      const guion = (v: number, f: (x: number) => string) => (v ? f(v) : '—');
      const filas = this.lista().map(f => {
        const r = this.resultado(f), m = this.merma(f), cl = this.costoLitro(f);
        const celdas = [f.nombre_finca, ...(propio ? [] : [f.propietario]), f.producto,
          this.litros(f.ordeno), guion(f.entregado, x => this.litros(x)), guion(f.por_cobrar, x => this.litros(x)), guion(f.directo, x => this.litros(x)),
          guion(f.neto, x => this.dinero(x)), guion(m, x => this.litros(x)), guion(f.gasto, x => this.dinero(x)),
          cl !== null ? this.dinero(cl) : '—', f.neto || f.gasto ? this.dinero(r) : '—'];
        const colores = celdas.map((_, j) => (j === celdas.length - 1 ? (r > 0 ? verde : r < 0 ? rojo : null) : j === celdas.length - 4 && m > 0 ? rojo : null));
        return { celdas, colores };
      });
      const totales = ['Total', ...(propio ? [] : ['']), '',
        this.litros(t.ordeno), this.litros(t.entregado), this.litros(t.por_cobrar), this.litros(t.directo),
        this.dinero(t.neto), this.litros(t.merma), this.dinero(t.gasto), t.costoLitro ? this.dinero(t.costoLitro) : '—', this.dinero(t.resultado)];
      const maxG = this.maxGasto();
      const { verInformeLecheria } = await import('../../core/pdf/reporte-lecheria-pdf');
      await verInformeLecheria({
        alcance: this.alcance(), propio, periodo,
        nombreArchivo: `Informe-de-lecheria-${this.desde()}-a-${this.hasta()}.pdf`,
        filtros: [
          { etiqueta: 'Período', valor: `${periodo}${this.atajo() ? ` (${nombres[this.atajo()]})` : ''}` },
          { etiqueta: 'Alcance', valor: this.alcance() },
          { etiqueta: 'Finca', valor: finca?.nombre || 'Todas' }
        ],
        resumen,
        kpis: [
          { etiqueta: 'Ordeñado', valor: this.litros(t.ordeno), sub: `${this.litros(t.porDia)} por día`, color: '#0f766e' },
          { etiqueta: 'Ventas (neto)', valor: this.dinero(t.neto), sub: `${this.litros(t.vendido)} pagados${t.precioLitro ? ` · ${this.dinero(t.precioLitro)}/l` : ''}${t.sin_cobrar > 0 ? ` · cobrado ${this.dinero(t.cobrado)}` : ''}` },
          { etiqueta: `Gastos (${this.periodoCorto()})`, valor: this.dinero(t.gasto), sub: t.costoLitro ? `${this.dinero(t.costoLitro)} por litro · con fecha en el período` : 'sin gastos con fecha en el período' },
          { etiqueta: 'Merma', valor: this.litros(t.merma), sub: `${this.num(t.mermaPct, 1)} % del ordeño`, color: t.merma > 0 ? rojo : undefined },
          { etiqueta: 'Resultado', valor: this.dinero(t.resultado), sub: t.margen !== null ? `margen ${this.num(t.margen, 1)} %` : 'neto − gastos', color: t.resultado > 0 ? verde : t.resultado < 0 ? rojo : undefined },
          { etiqueta: 'Por cobrar', valor: this.dinero(t.porCobrarDinero), sub: [t.sin_cobrar > 0 ? `crédito ${this.dinero(t.sin_cobrar)}` : '', t.por_cobrar > 0 ? `${this.litros(t.por_cobrar)} sin liquidar` : ''].filter(Boolean).join(' · ') || 'nada pendiente', color: t.porCobrarDinero > 0 || t.por_cobrar > 0 ? '#b45309' : undefined }
        ],
        dias: this.barras().dias.map(d => ({ etiqueta: this.fecha(d.fecha), litros: d.litros })),
        maxDia: this.barras().max,
        destinos: this.reparto().filas.map(d => ({ texto: d.texto, color: d.color, litros: this.litros(d.litros), pct: d.pct })),
        existencia: this.litros(t.existencia),
        gastos: this.gastosTipo().map(g => ({ etiqueta: g.nombre, pct: maxG ? (g.monto / maxG) * 100 : 0, texto: this.dinero(g.monto) })),
        totalGastos: this.dinero(t.gasto),
        columnas, filas, totales,
        calidad: this.calidadLista().length ? {
          columnas: ['Fecha', 'Finca', ...(propio ? ['Comprador'] : []), ...this.camposCal().map(c => `${c.nombre} (${this.refTexto(c.clave)})`), 'Precio neto/l', 'Bonificación'],
          filas: this.calidadLista().map(q => {
            const datos = this.camposCal().map(c => q.calidad?.[c.clave]);
            const celdas = [this.fecha(q.fecha), q.nombre_finca, ...(propio ? [q.comprador || ''] : []), ...this.camposCal().map((c, k) => this.datoCal(c.clave, datos[k])),
              q.precio_neto ? this.dinero(q.precio_neto) : '—', q.bonificacion ? this.dinero(q.bonificacion) : '—'];
            const pre = propio ? 3 : 2;
            return { celdas, colores: celdas.map((_, j) => j >= pre && j < pre + datos.length && this.fueraCal(this.camposCal()[j - pre].clave, datos[j - pre]) ? rojo : null) };
          }),
          promedio: ['Promedio', '', ...(propio ? [''] : []), ...this.camposCal().map(c => this.datoCal(c.clave, this.calidadProm()[c.clave])), '', '']
        } : null,
        vacas: this.porVaca().ordeno || this.porVaca().vacasControl ? {
          resumen: [
            `Vacas hoy: ${this.porVaca().ordeno} en ordeño y ${this.porVaca().secas} seca(s).`,
            ...(this.porVaca().litrosVacaDia ? [`Ordeño por vaca en ordeño: ${this.litros(this.porVaca().litrosVacaDia!)} al día (con las vacas en ordeño de hoy).`] : []),
            ...(this.porVaca().litrosControl != null ? [`Controles lecheros: ${this.porVaca().controles} en el período, ${this.porVaca().vacasControl} vaca(s), ${this.litros(this.porVaca().litrosControl!)} por vaca al día en promedio.`]
              : ['No hay controles lecheros por vaca en el período.'])
          ],
          columnas: ['Vaca', 'Finca', 'Controles', 'Promedio/día', 'Máximo', 'Último', 'Fecha'],
          filas: propio ? this.vacasLista().map(v => {
            const celdas = [this.nombreVaca(v), v.nombre_finca, String(v.controles), this.litros(v.promedio), this.litros(v.maximo), this.litros(v.ultimo), this.fecha(v.ultima_fecha)];
            return { celdas, colores: celdas.map((_, j) => (j === 3 && this.rindePoco(v) ? rojo : null)) };
          }) : []
        } : null,
        notas: [
          'Ventas: los pagos de la planta y las ventas directas con fecha en el período, ya con descuentos.',
          'Merma: la leche anotada como pérdida más los litros entregados que la planta no pagó.',
          ...(this.calidadLista().length ? ['Calidad: los datos del recibo de la planta anotados en cada pago; en rojo, fuera de la referencia.'] : []),
          ...(this.vacasLista().length ? ['Producción por vaca: los controles lecheros del período; en rojo, la vaca con menos del 70 % del promedio de sus vacas.'] : []),
          'Gastos: los gastos de la leche con fecha en el período (no por ciclo), sin el trabajo propio. Resultado: neto − gastos.',
          ...(propio ? [] : ['Se muestran solo totales por finca; nunca el detalle de un gasto.'])
        ]
      });
    } catch (e: any) {
      this.error.set(e?.message || 'No se pudo generar el PDF.');
    } finally {
      this.generandoPdf.set(false);
    }
  }

  exportar(): void {
    const propio = this.modo() === 'propio';
    const enc = ['Finca', ...(propio ? [] : ['Propietario']), 'Provincia', 'Producto', 'Ordeño (l)', 'Mañana (l)', 'Tarde (l)', 'Entregado a planta (l)',
      'Sin liquidar (l)', 'Venta directa (l)', 'Litros pagados', 'Ventas bruto', 'Descuentos', 'Neto', 'Crédito sin cobrar', 'No pagado por la planta (l)',
      'Terneros y animales (l)', 'Casa (l)', 'Pérdida (l)', 'Otro (l)', 'Gastos', 'Trabajo propio', 'Resultado', 'Existencia (l)'];
    const n2 = (n: number) => (Math.round((Number(n) || 0) * 100) / 100).toString();
    const filas = this.lista().map(f => [f.nombre_finca, ...(propio ? [] : [f.propietario]), f.provincia, f.producto,
      n2(f.ordeno), n2(f.manana), n2(f.tarde), n2(f.entregado), n2(f.por_cobrar), n2(f.directo), n2(f.vendido), n2(f.bruto), n2(f.descuentos), n2(f.neto), n2(f.sin_cobrar),
      n2(f.no_pagado), n2(f.animales), n2(f.casa), n2(f.perdida), n2(f.otro), n2(f.gasto), n2(f.propio), n2(this.resultado(f)), n2(f.existencia)]);
    const csv = [enc, ...filas].map(l => l.map(c => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = `lecheria-resultados-${this.desde()}-a-${this.hasta()}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
