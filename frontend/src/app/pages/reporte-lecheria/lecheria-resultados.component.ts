import { Component, OnInit, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { fechaCorta, hoyLocal } from '../../core/geo/potrero-estado';

/** Un producto de leche de una finca, con sus totales del período. */
interface FilaLeche {
  id: number; finca_id: number; nombre_finca: string; propietario: string; provincia: string;
  producto: string; unidad: string; existencia: number; precio: number; activo: boolean;
  ordeno: number; manana: number; tarde: number; dias_ordeno: number;
  entregado: number; por_cobrar: number;
  vendido: number; directo: number; bruto: number; descuentos: number; neto: number; no_pagado: number; ventas: number;
  animales: number; casa: number; perdida: number; otro: number;
  gasto: number; propio: number;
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

  lista = computed(() => this.filas().filter(f => !this.fFinca() || String(f.finca_id) === this.fFinca()));

  /** Totales de lo que se ve. */
  tot = computed(() => {
    const l = this.lista();
    const s = (k: keyof FilaLeche) => l.reduce((a, f) => a + (Number(f[k]) || 0), 0);
    const t = {
      ordeno: s('ordeno'), manana: s('manana'), tarde: s('tarde'),
      entregado: s('entregado'), por_cobrar: s('por_cobrar'),
      vendido: s('vendido'), directo: s('directo'), bruto: s('bruto'), descuentos: s('descuentos'), neto: s('neto'), no_pagado: s('no_pagado'),
      animales: s('animales'), casa: s('casa'), perdida: s('perdida'), otro: s('otro'),
      gasto: s('gasto'), propio: s('propio'), existencia: s('existencia'),
      porCobrarValor: l.reduce((a, f) => a + f.por_cobrar * (f.precio || 0), 0)
    };
    const dias = this.diasPeriodo();
    const merma = t.perdida + t.no_pagado;
    return {
      ...t, merma,
      mermaPct: t.ordeno > 0 ? (merma / t.ordeno) * 100 : 0,
      porDia: dias > 0 ? t.ordeno / dias : 0,
      precioLitro: t.vendido > 0 ? t.neto / t.vendido : 0,
      costoLitro: t.ordeno > 0 ? t.gasto / t.ordeno : 0,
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
      if (this.fFinca() && !this.fincas().some(f => String(f.id) === this.fFinca())) this.fFinca.set('');
    } catch (e: any) {
      this.error.set(e.message);
      this.filas.set([]); this.serie.set([]); this.gastosTipo.set([]);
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

  exportar(): void {
    const propio = this.modo() === 'propio';
    const enc = ['Finca', ...(propio ? [] : ['Propietario']), 'Provincia', 'Producto', 'Ordeño (l)', 'Mañana (l)', 'Tarde (l)', 'Entregado a planta (l)',
      'Por cobrar (l)', 'Venta directa (l)', 'Litros pagados', 'Ventas bruto', 'Descuentos', 'Neto', 'No pagado por la planta (l)',
      'Terneros y animales (l)', 'Casa (l)', 'Pérdida (l)', 'Otro (l)', 'Gastos', 'Trabajo propio', 'Resultado', 'Existencia (l)'];
    const n2 = (n: number) => (Math.round((Number(n) || 0) * 100) / 100).toString();
    const filas = this.lista().map(f => [f.nombre_finca, ...(propio ? [] : [f.propietario]), f.provincia, f.producto,
      n2(f.ordeno), n2(f.manana), n2(f.tarde), n2(f.entregado), n2(f.por_cobrar), n2(f.directo), n2(f.vendido), n2(f.bruto), n2(f.descuentos), n2(f.neto),
      n2(f.no_pagado), n2(f.animales), n2(f.casa), n2(f.perdida), n2(f.otro), n2(f.gasto), n2(f.propio), n2(this.resultado(f)), n2(f.existencia)]);
    const csv = [enc, ...filas].map(l => l.map(c => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = `lecheria-resultados-${this.desde()}-a-${this.hasta()}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
