import { Component, OnInit, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { avisar } from '../../core/avisos/avisos';
import { diasCompletos, diasDe, type DiaPdf } from '../../core/pdf/enfermedades-grafica-pdf';

const SERIES_SEMANA = [
  { clave: 'casos' as const, titulo: 'Casos anotados', unidad: ['caso', 'casos'], tono: 'sky' },
  { clave: 'enfermos' as const, titulo: 'Animales enfermos', unidad: ['animal', 'animales'], tono: 'amber' },
  { clave: 'muertes' as const, titulo: 'Animales muertos', unidad: ['animal', 'animales'], tono: 'rose' },
];

type Modo = 'propio' | 'capitulo' | 'global';
interface EnfStat { id_enfermedad: number | null; nombre: string; notificable: boolean; casos: number; sospechas: number; confirmados: number; enfermos: number; muertes: number; tratamientos: number; tratados: number; fincas: number; especies: string[] }
interface Zona { provincia: string; distrito: string; enfermedad: string; notificable: boolean; casos: number; enfermos: number; muertes: number; fincas: number }
interface Semana { semana: string; casos: number; enfermos: number; muertes: number }
interface Producto { enfermedad: string; producto: string; veces: number; animales: number }
interface Brote { enfermedad: string; notificable: boolean; provincia: string; distrito: string; fincas: number }
interface Detalle { fecha: string; especie: string; tipo: 'caso' | 'muerte'; estado: string | null; animales: number; enfermedad: string; notificable: boolean; finca: string | null; lugar_tipo?: 'galera' | 'corral' | 'potrero'; lugar?: string | null; grupo?: string | null; provincia: string | null; distrito: string | null; asociado?: string | null }
interface Datos {
  modo: Modo; desde: string; hasta: string; vacio?: boolean; brote: { dias: number; fincas: number };
  totales: { casos: number; sospechas: number; confirmados: number; enfermos: number; muertes: number; tratamientos: number; fincas: number; notificables: number };
  enfermedades: EnfStat[]; zonas: Zona[]; semanas: Semana[]; dias?: DiaPdf[]; productos: Producto[]; brotes: Brote[]; detalle?: Detalle[];
}
interface EnfCatalogo { id_enfermedad: number; nombre: string }

/**
 * Reportes › Enfermedades. Lo que ve cada uno depende de su nivel:
 * asociado = lo suyo; administración = su capítulo sin nombres; superadmin = todo y el informe para proveedores.
 */
@Component({
  selector: 'app-enfermedades-estadisticas',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './enfermedades-estadisticas.component.html',
  styleUrls: ['../capitulos/capitulos.component.scss', './enfermedades-estadisticas.component.scss']
})
export class EnfermedadesEstadisticasComponent implements OnInit {
  private readonly api = `${environment.apiUrl}/enfermedades`;
  readonly especies = [{ v: '', t: 'Todas las especies' }, { v: 'ave', t: '🐔 Aves' }, { v: 'cerdo', t: '🐖 Cerdos' }, { v: 'res', t: '🐄 Reses' }];
  readonly periodos = [{ v: 30, t: 'Últimos 30 días' }, { v: 90, t: 'Últimos 3 meses' }, { v: 180, t: 'Últimos 6 meses' }, { v: 365, t: 'Último año' }, { v: 0, t: 'Otras fechas…' }];
  readonly iconoEsp: Record<string, string> = { ave: '🐔', cerdo: '🐖', res: '🐄' };

  datos = signal<Datos | null>(null);
  cargando = signal(false);
  generando = signal(false);
  readonly generandoPdf = signal(false);
  readonly generandoEntidad = signal(false);
  /** Ventana para escribir a quién va el informe para la entidad antes de descargarlo. */
  readonly pidiendoPara = signal(false);
  static readonly PARA_DEFECTO = 'Ministerio de Desarrollo Agropecuario (MIDA) · Dirección Nacional de Salud Animal';
  readonly paraDefecto = EnfermedadesEstadisticasComponent.PARA_DEFECTO;
  para = '';
  catalogo = signal<EnfCatalogo[]>([]);
  periodo = 90;
  desde = ''; hasta = '';
  especie = '';
  idEnf: number | null = null;
  /** Superadmin: capítulos elegidos (vacío = todos). */
  readonly capitulos = signal<{ id: number; nombre: string }[]>([]);
  /** Capítulos marcados (como el filtro de Excel). Todos marcados = sin filtro. */
  readonly capSel = signal<number[]>([]);
  readonly capTodos = computed(() => this.capSel().length === this.capitulos().length);
  readonly capTexto = computed(() => {
    const sel = this.capSel(), todos = this.capitulos();
    if (this.capTodos()) return 'Todos los capítulos';
    if (!sel.length) return 'Ningún capítulo';
    const nombres = todos.filter(c => sel.includes(c.id)).map(c => c.nombre);
    return nombres.length <= 2 ? nombres.join(', ') : `${nombres.length} capítulos`;
  });

  readonly modoTexto = computed(() => {
    const m = this.datos()?.modo;
    return m === 'propio' ? 'Solo sus fincas y animales.'
      : m === 'capitulo' ? 'Su capítulo por zona y semana. No se muestran nombres de asociados ni de fincas.'
      : m === 'global' ? (!this.capTodos() ? `${this.capTexto()}, con el detalle para dar seguimiento.` : 'Todos los capítulos, con el detalle para dar seguimiento.') : '';
  });
  /** Una sola gráfica diaria: casos, enfermos y muertos juntos en cada día, misma escala. */
  readonly grafica = computed(() => {
    const d = this.datos();
    if (!d || d.vacio) return null;
    const dias = diasCompletos(diasDe(d), d.desde, d.hasta);
    const n = dias.length;
    const max = Math.max(1, ...dias.map(x => Math.max(x.casos, x.enfermos, x.muertes)));
    const series = SERIES_SEMANA.map(se => ({ ...se, total: dias.reduce((t, x) => t + (Number(x[se.clave]) || 0), 0) }));
    // Cifras sin pisarse (la gráfica mide ~1000 px; cada columnita de cifras ~22 px): queda el día más afectado.
    const salto = Math.max(1, Math.ceil(22 / (1000 / Math.max(n, 1))));
    const conCifra = new Set<number>();
    let ultima = -Infinity;
    const peso = (x: DiaPdf) => x.casos + x.enfermos + x.muertes;
    dias.forEach((x, i) => {
      if (!peso(x)) return;
      if (i - ultima >= salto) { conCifra.add(i); ultima = i; }
      else if (peso(x) > peso(dias[ultima])) { conCifra.delete(ultima); conCifra.add(i); ultima = i; }
    });
    const marcas = new Set(n <= 1 ? [0] : Array.from({ length: 7 }, (_, k) => Math.round((k * (n - 1)) / 6)));
    return {
      series,
      tope: max,
      dias: dias.map((x, i) => ({
        dia: x.dia, peso: peso(x), cifra: conCifra.has(i), rotulo: marcas.has(i),
        barras: series.map(se => ({ tono: se.tono, v: Number(x[se.clave]) || 0, alto: Math.round(((Number(x[se.clave]) || 0) / max) * 100) })),
      })),
    };
  });
  readonly maxSemana = computed(() => Math.max(1, ...(this.datos()?.semanas || []).map(s => s.casos + s.muertes)));
  readonly maxEnf = computed(() => Math.max(1, ...(this.datos()?.enfermedades || []).map(e => e.casos + e.muertes)));

  ngOnInit(): void {
    this.fechasDePeriodo();
    this.cargarCatalogo();
    this.cargar();
  }

  private headers(): Record<string, string> {
    const token = localStorage.getItem('agro_session_token');
    return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  }
  private hoy(): string { return new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10); }
  fechasDePeriodo(): void {
    if (!this.periodo) return;
    this.hasta = this.hoy();
    this.desde = new Date(Date.parse(this.hasta) - (this.periodo - 1) * 86400000).toISOString().slice(0, 10);
  }
  cambiarPeriodo(): void { this.fechasDePeriodo(); this.cargar(); }

  private async cargarCatalogo(): Promise<void> {
    try {
      const r = await fetch(this.api, { headers: this.headers(), cache: 'no-store' });
      const d = await r.json().catch(() => null);
      if (r.ok && Array.isArray(d)) this.catalogo.set(d.map((e: any) => ({ id_enfermedad: e.id_enfermedad, nombre: e.nombre })).sort((a: EnfCatalogo, b: EnfCatalogo) => a.nombre.localeCompare(b.nombre)));
    } catch { /* el filtro queda solo con «Todas» */ }
  }

  /** Superadmin: lista de capítulos para el filtro. */
  private async cargarCapitulos(): Promise<void> {
    try {
      const r = await fetch(`${environment.apiUrl}/capitulos`, { headers: this.headers(), cache: 'no-store' });
      const d = await r.json().catch(() => null);
      if (r.ok && Array.isArray(d)) this.capitulos.set(d.map((c: any) => ({ id: Number(c.id_capitulo), nombre: c.nombre_capitulo || `Capítulo ${c.id_capitulo}` }))
        .sort((a: { nombre: string }, b: { nombre: string }) => a.nombre.localeCompare(b.nombre)));
      this.capSel.set(this.capitulos().map(c => c.id));
    } catch { /* el filtro no aparece */ }
  }

  /** Marca o desmarca un capítulo; null = «Todos los capítulos» (marca o desmarca todos). */
  marcarCapitulo(id: number | null, ev: Event): void {
    const marcado = (ev.target as HTMLInputElement).checked;
    if (id == null) this.capSel.set(marcado ? this.capitulos().map(c => c.id) : []);
    else {
      const sel = new Set(this.capSel());
      if (marcado) sel.add(id); else sel.delete(id);
      this.capSel.set(this.capitulos().map(c => c.id).filter(x => sel.has(x)));
    }
    if (this.capSel().length) this.cargar();
  }

  private url(modo?: string): string {
    const q = new URLSearchParams({ desde: this.desde, hasta: this.hasta });
    if (this.especie) q.set('especie', this.especie);
    if (this.idEnf) q.set('id_enfermedad', String(this.idEnf));
    if (this.capitulos().length && !this.capTodos() && this.capSel().length) q.set('capitulo', this.capSel().join(','));
    if (modo) q.set('modo', modo);
    return `${this.api}/estadisticas?${q}`;
  }

  async cargar(): Promise<void> {
    if (!this.desde || !this.hasta || this.desde > this.hasta) { avisar('Revise las fechas: «Desde» no puede ser después de «Hasta».', 'error'); return; }
    if (this.capitulos().length && !this.capSel().length) return; // ningún capítulo marcado
    this.cargando.set(true);
    try {
      const r = await fetch(this.url(), { headers: this.headers(), cache: 'no-store' });
      const d = await r.json().catch(() => null);
      if (!r.ok) throw new Error(d?.message || 'No se pudieron cargar las estadísticas.');
      this.datos.set(d);
      if (d?.modo === 'global' && !this.capitulos().length) this.cargarCapitulos();
    } catch (e: any) {
      avisar(e.message || 'Error de conexión.', 'error');
    } finally { this.cargando.set(false); }
  }

  /** PDF de lo que muestra la pantalla, con los filtros elegidos (cada perfil ve su alcance). */
  async informePdf(): Promise<void> {
    const d = this.datos();
    if (!d || d.vacio) return;
    this.generandoPdf.set(true);
    try {
      const { verInformeEnfermedades } = await import('../../core/pdf/enfermedades-reporte-pdf');
      await verInformeEnfermedades({
        alcance: this.modoTexto(),
        desde: d.desde, hasta: d.hasta,
        filtros: [
          { etiqueta: 'Período', valor: `${this.fecha(d.desde)} al ${this.fecha(d.hasta)}` },
          { etiqueta: 'Especie', valor: this.especies.find(e => e.v === (this.especie || ''))?.t.replace(/^\S+ /, '') || 'Todas' },
          { etiqueta: 'Enfermedad', valor: this.catalogo().find(e => e.id_enfermedad === this.idEnf)?.nombre || 'Todas' },
          ...(d.modo === 'global' ? [{ etiqueta: 'Capítulos', valor: this.capTexto() }] : []),
        ],
        totales: d.totales, brotes: d.brotes, brote: d.brote, enfermedades: d.enfermedades, semanas: d.semanas, dias: d.dias,
        zonas: d.zonas, productos: d.productos, detalle: d.detalle,
      });
    } catch (e: any) {
      avisar(e.message || 'No se pudo preparar el PDF.', 'error');
    } finally { this.generandoPdf.set(false); }
  }

  /**
   * Informe ejecutivo para la entidad que vigila las enfermedades (MIDA, Salud Animal): superadmin y administración del capítulo.
   * Totales anónimos; solo las de notificación obligatoria llevan finca, responsable y ubicación.
   */
  abrirInformeEntidad(): void {
    this.para = localStorage.getItem('ee-informe-para') || EnfermedadesEstadisticasComponent.PARA_DEFECTO;
    this.pidiendoPara.set(true);
  }

  async informeEntidad(): Promise<void> {
    const para = this.para.trim() || EnfermedadesEstadisticasComponent.PARA_DEFECTO;
    localStorage.setItem('ee-informe-para', para);
    this.pidiendoPara.set(false);
    this.generandoEntidad.set(true);
    try {
      const r = await fetch(this.url('entidad'), { headers: this.headers(), cache: 'no-store' });
      const d = await r.json().catch(() => null);
      if (!r.ok) throw new Error(d?.message || 'No se pudo preparar el informe.');
      if (d?.vacio) throw new Error('No tiene un capítulo activo para preparar el informe.');
      const { verInformeEntidad } = await import('../../core/pdf/enfermedades-entidad-pdf');
      const nombreCap = (c: string) => (/^cap[ií]tulo/i.test(c) ? c : 'Capítulo ' + c);
      const alcance = d.capitulos?.length ? d.capitulos.map(nombreCap).join(', ') : d.capitulo ? nombreCap(d.capitulo) : (this.datos()?.modo === 'global' ? 'Todos los capítulos' : 'Su capítulo');
      await verInformeEntidad({
        alcance,
        destinatario: para,
        desde: d.desde, hasta: d.hasta,
        filtros: [
          { etiqueta: 'Período', valor: `${this.fecha(d.desde)} al ${this.fecha(d.hasta)}` },
          { etiqueta: 'Especie', valor: this.especies.find(e => e.v === (d.especie || ''))?.t.replace(/^\S+ /, '') || 'Todas' },
          { etiqueta: 'Enfermedad', valor: this.catalogo().find(e => e.id_enfermedad === d.id_enfermedad)?.nombre || 'Todas' },
          { etiqueta: 'Alcance', valor: alcance },
        ],
        totales: d.totales, previo: d.previo, especies: d.especies, brotes: d.brotes, brote: d.brote,
        enfermedades: d.enfermedades, semanas: d.semanas, dias: d.dias, zonas: d.zonas, notificables_detalle: d.notificables_detalle,
      });
    } catch (e: any) {
      avisar(e.message || 'No se pudo preparar el informe.', 'error');
    } finally { this.generandoEntidad.set(false); }
  }

  /** Superadmin: PDF anónimo por provincia y mes para los proveedores de medicamentos. */
  async informeProveedores(): Promise<void> {
    this.generando.set(true);
    try {
      const r = await fetch(this.url('proveedores'), { headers: this.headers(), cache: 'no-store' });
      const d = await r.json().catch(() => null);
      if (!r.ok) throw new Error(d?.message || 'No se pudo preparar el informe.');
      const { verInformeProveedores } = await import('../../core/pdf/enfermedades-proveedores-pdf');
      const fecha = (s: string) => s.split('-').reverse().join('/');
      await verInformeProveedores({
        filtros: [
          { etiqueta: 'Período', valor: `${fecha(d.desde)} al ${fecha(d.hasta)}` },
          { etiqueta: 'Especie', valor: this.especies.find(e => e.v === (d.especie || ''))?.t.replace(/^\S+ /, '') || 'Todas' },
          { etiqueta: 'Enfermedad', valor: this.catalogo().find(e => e.id_enfermedad === d.id_enfermedad)?.nombre || 'Todas' },
        ],
        totales: d.totales, enfermedades: d.enfermedades, regionMes: d.region_mes, productos: d.productos,
      });
    } catch (e: any) {
      avisar(e.message || 'No se pudo preparar el informe.', 'error');
    } finally { this.generando.set(false); }
  }

  // ---- Ayudas de vista ----
  fecha(s: string): string { return s.split('-').reverse().join('/'); }
  semanaTxt(s: string): string { return s.slice(8, 10) + '/' + s.slice(5, 7); }
  pct(v: number, max: number): number { return Math.max(2, Math.round((v / max) * 100)); }
  /** «🏠 Galera Norte» / «🐖 Corral 1» / «🌿 Potrero X»; sin nombre, dice que no tiene. */
  lugarTxt(r: Detalle): string {
    const ico: Record<string, string> = { galera: '🏠', corral: '🐖', potrero: '🌿' };
    const sin: Record<string, string> = { galera: 'Sin galera', corral: 'Sin corral', potrero: 'Sin potrero' };
    const t = r.lugar_tipo || '';
    return r.lugar ? (ico[t] || '') + ' ' + r.lugar : (sin[t] || '—');
  }
  /** «Lote Maria» / «Res 001 · Paquita», sin repetir «Lote» si el nombre ya lo trae. */
  grupoTxt(r: Detalle): string {
    const p = r.especie === 'res' ? 'Res' : 'Lote', g = r.grupo || '';
    return g.toLowerCase().startsWith(p.toLowerCase()) ? g : p + ' ' + g;
  }
  especiesTxt(e: string[]): string { return e.map(x => this.iconoEsp[x] || x).join(' '); }
  /** Alto de una barra semanal (de 0 a 100). */
  alto(v: number): number { return Math.round((v / this.maxSemana()) * 100); }
}
