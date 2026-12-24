import { Component, ElementRef, OnDestroy, OnInit, ViewChild, computed, effect, signal } from '@angular/core';
import * as L from 'leaflet';
import { leerPoligono } from '../../core/geo/potreros-geo';
import { GRADIENTE_CALOR, agruparPorZoom, crearMapaCalor, dibujarFoco } from '../../core/geo/mapa-calor.util';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { avisar } from '../../core/avisos/avisos';
import { semanasCompletas } from '../../core/pdf/enfermedades-grafica-pdf';


type Modo = 'propio' | 'capitulo' | 'global';
interface EnfStat { id_enfermedad: number | null; nombre: string; notificable: boolean; casos: number; sospechas: number; confirmados: number; enfermos: number; muertes: number; tratamientos: number; tratados: number; fincas: number; especies: string[] }
interface Zona { provincia: string; distrito: string; enfermedad: string; notificable: boolean; casos: number; enfermos: number; muertes: number; fincas: number }
interface Semana { semana: string; casos: number; enfermos: number; muertes: number }
interface Producto { enfermedad: string; producto: string; veces: number; animales: number }
interface Brote { enfermedad: string; notificable: boolean; provincia: string; distrito: string; fincas: number }
interface Detalle { fecha: string; especie: string; tipo: 'caso' | 'muerte'; estado: string | null; animales: number; enfermedad: string; notificable: boolean; finca: string | null; id_finca?: number | null; lugar_tipo?: 'galera' | 'corral' | 'potrero'; lugar?: string | null; grupo?: string | null; provincia: string | null; distrito: string | null; asociado?: string | null }
interface Datos {
  modo: Modo; desde: string; hasta: string; vacio?: boolean; brote: { dias: number; fincas: number };
  totales: { casos: number; sospechas: number; confirmados: number; enfermos: number; muertes: number; tratamientos: number; fincas: number; notificables: number };
  enfermedades: EnfStat[]; zonas: Zona[]; semanas: Semana[]; productos: Producto[]; brotes: Brote[]; detalle?: Detalle[];
  focos?: Foco[]; focos_sin_ubicacion?: number; fincas_mapa?: Record<string, { lat: number | null; lng: number | null; area: any; tamano?: number | null }>;
}
interface EnfCatalogo { id_enfermedad: number; nombre: string }
/** Un punto del mapa de calor: una finca (asociado, superadmin) o una zona de unos 5 km sin nombres (capítulo). */
interface Foco {
  lat: number; lng: number; finca?: string; id_finca?: number; provincia: string | null; distrito: string | null;
  fincas: number; casos: number; enfermos: number; muertes: number; primero: string; ultimo: string;
  enfermedades: { nombre: string; notificable: boolean; enfermos: number; muertes: number }[];
}
type MedidaCalor = 'afectados' | 'enfermos' | 'muertes';
interface PuntoCalor extends Foco { clave: string; nombre: string; zona: string; valor: number; origen: boolean }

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
export class EnfermedadesEstadisticasComponent implements OnInit, OnDestroy {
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

  /** Ventana con el mapa de una sola finca (desde «Registros»). */
  readonly fincaMapa = signal<{ nombre: string; zona: string; sinUbicacion: boolean; lat: number; lng: number; asociado: string | null; tamano: number | null; registros: number; enfermos: number; muertes: number; enfermedades: string } | null>(null);
  private limites: L.LatLngBounds | null = null;
  readonly mapaGrande = signal(false);
  private mapa: L.Map | null = null;

  verFinca(r: Detalle): void {
    const m = r.id_finca ? this.datos()?.fincas_mapa?.[r.id_finca] : null;
    const area = leerPoligono(m?.area);
    let lat = m?.lat ?? null, lng = m?.lng ?? null;
    if ((lat == null || lng == null) && area.length) {
      lat = area.reduce((s, p) => s + p[0], 0) / area.length;
      lng = area.reduce((s, p) => s + p[1], 0) / area.length;
    }
    const zona = [r.distrito, r.provincia].filter(Boolean).join(', ');
    this.mapaGrande.set(false);
    const regs = (this.datos()?.detalle || []).filter(x => x.id_finca === r.id_finca);
    const info = {
      nombre: r.finca || 'Finca', zona, sinUbicacion: lat == null || lng == null, lat: lat ?? 0, lng: lng ?? 0,
      asociado: r.asociado || null, tamano: m?.tamano ?? null, registros: regs.length,
      enfermos: regs.filter(x => x.tipo === 'caso').reduce((s, x) => s + x.animales, 0),
      muertes: regs.filter(x => x.tipo === 'muerte').reduce((s, x) => s + x.animales, 0),
      enfermedades: [...new Set(regs.map(x => x.enfermedad + (x.notificable ? ' ⚠️' : '')))].join(', '),
    };
    this.fincaMapa.set(info);
    if (lat == null || lng == null) return;
    setTimeout(() => this.dibujarMapa(lat!, lng!, area, info), 0);
  }

  private dibujarMapa(lat: number, lng: number, area: [number, number][], f: { nombre: string; tamano: number | null; asociado: string | null }): void {
    this.mapa?.remove();
    const satelite = L.tileLayer('https://{s}.google.com/vt/lyrs=s,h&x={x}&y={y}&z={z}', { maxZoom: 20, subdomains: ['mt0', 'mt1', 'mt2', 'mt3'], attribution: '&copy; Google Maps' });
    const calles = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap' });
    this.mapa = L.map('ee-mapa-finca', { center: [lat, lng], zoom: 15, layers: [satelite] });
    L.control.layers({ 'Satélite': satelite, 'Calles': calles }, {}, { position: 'topright' }).addTo(this.mapa);
    L.marker([lat, lng], { icon: L.divIcon({ className: 'ee-pin', html: '📍', iconSize: [30, 30], iconAnchor: [15, 28] }) })
      .addTo(this.mapa).bindTooltip(this.etiquetaFinca(f), { permanent: true, direction: 'top', offset: [0, -26], className: 'ee-etiqueta' });
    if (area.length >= 3) {
      const pol = L.polygon(area, { color: '#facc15', weight: 3, fillOpacity: 0.15 }).addTo(this.mapa);
      this.limites = pol.getBounds();
    } else this.limites = L.latLngBounds([lat, lng], [lat, lng]);
    this.centrarMapa();
  }

  private etiquetaFinca(f: { nombre: string; tamano: number | null; asociado: string | null }): string {
    const esc = (s: string) => s.replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as any)[ch]);
    const linea2 = [f.tamano ? f.tamano.toLocaleString('es-PA', { maximumFractionDigits: 2 }) + ' ha' : '', f.asociado || ''].filter(Boolean).map(esc).join(' · ');
    return '<b>' + esc(f.nombre) + '</b>' + (linea2 ? '<br><span>' + linea2 + '</span>' : '');
  }

  centrarMapa(): void {
    if (!this.mapa || !this.limites) return;
    this.mapa.fitBounds(this.limites, { padding: [50, 50], maxZoom: 17 });
  }

  comoLlegar(): void {
    const f = this.fincaMapa(); if (!f) return;
    window.open('https://www.google.com/maps/dir/?api=1&destination=' + f.lat + ',' + f.lng + '&travelmode=driving', '_blank', 'noopener');
  }

  abrirWaze(): void {
    const f = this.fincaMapa(); if (!f) return;
    window.open('https://waze.com/ul?ll=' + f.lat + ',' + f.lng + '&navigate=yes', '_blank', 'noopener');
  }

  /** WhatsApp con el enlace de Waze (y el de Google Maps) para llegar a la finca. */
  enviarWhatsApp(): void {
    const f = this.fincaMapa(); if (!f) return;
    const ll = f.lat.toFixed(6) + ',' + f.lng.toFixed(6);
    const texto = '🏡 ' + f.nombre + (f.zona ? ' (' + f.zona + ')' : '') + '\n🚗 Waze: https://waze.com/ul?ll=' + ll + '&navigate=yes\n📍 Google Maps: https://www.google.com/maps?q=' + ll;
    window.open('https://wa.me/?text=' + encodeURIComponent(texto), '_blank', 'noopener');
  }

  async compartirFinca(): Promise<void> {
    const f = this.fincaMapa(); if (!f) return;
    const texto = '🏡 ' + f.nombre + (f.zona ? ' (' + f.zona + ')' : '') + '\n📍 Google Maps: https://www.google.com/maps?q=' + f.lat + ',' + f.lng + '\n🚗 Waze: https://waze.com/ul?ll=' + f.lat + ',' + f.lng + '&navigate=yes';
    if ((navigator as any).share) { try { await (navigator as any).share({ title: f.nombre, text: texto }); return; } catch (e: any) { if (e?.name === 'AbortError') return; } }
    window.open('https://wa.me/?text=' + encodeURIComponent(texto), '_blank', 'noopener');
  }

  async copiarUbicacion(): Promise<void> {
    const f = this.fincaMapa(); if (!f) return;
    try { await navigator.clipboard.writeText(f.lat.toFixed(6) + ', ' + f.lng.toFixed(6)); avisar('Coordenadas copiadas.', 'exito'); }
    catch { avisar('No se pudieron copiar las coordenadas.', 'error'); }
  }

  cerrarMapa(): void { this.mapa?.remove(); this.mapa = null; this.limites = null; this.fincaMapa.set(null); }

  maximizarMapa(): void {
    this.mapaGrande.update(v => !v);
    setTimeout(() => { this.mapa?.invalidateSize(); this.centrarMapa(); }, 220);
  }

  // =================== MAPA DE CALOR (enfermos y muertos por zona) ===================
  readonly gradiente = GRADIENTE_CALOR;
  readonly medidas: { v: MedidaCalor; t: string }[] = [{ v: 'afectados', t: 'Enfermos + muertos' }, { v: 'enfermos', t: 'Solo enfermos' }, { v: 'muertes', t: 'Solo muertos' }];
  readonly medida = signal<MedidaCalor>('afectados');
  readonly focoElegido = signal<string | null>(null);
  readonly calorGrande = signal(false);
  private mapaCalor: L.Map | null = null;
  private capaCalor: L.LayerGroup | null = null;
  private huellaCalor = '';

  @ViewChild('mapaCalor') set contenedorCalor(el: ElementRef<HTMLDivElement> | undefined) {
    if (el && !this.mapaCalor) {
      const r = crearMapaCalor(el.nativeElement);
      this.mapaCalor = r.mapa;
      this.capaCalor = r.capa;
      this.mapaCalor.on('zoomend', () => this.dibujarCalor());
      this.huellaCalor = '';
      setTimeout(() => { this.encuadrarCalor(); this.dibujarCalor(); }, 250);
    } else if (!el && this.mapaCalor) {
      this.mapaCalor.remove();
      this.mapaCalor = null;
      this.capaCalor = null;
    }
  }

  /** Puntos con la medida elegida; «origen» = el que tiene el registro más antiguo (si no todos empezaron el mismo día). */
  readonly puntosCalor = computed<PuntoCalor[]>(() => {
    const focos = this.datos()?.focos || [];
    const m = this.medida();
    const pts = focos.map((f, i) => {
      const valor = m === 'enfermos' ? f.enfermos : m === 'muertes' ? f.muertes : f.enfermos + f.muertes;
      const zona = [f.distrito, f.provincia].filter(Boolean).join(', ');
      return { ...f, clave: String(f.id_finca ?? i), nombre: f.finca || (zona ? 'Zona de ' + zona : 'Zona sin nombre'), zona, valor, origen: false };
    }).filter(p => p.valor > 0);
    const fechas = new Set(pts.map(p => p.primero));
    if (fechas.size > 1) {
      const primera = [...fechas].sort()[0];
      const cand = pts.filter(p => p.primero === primera).sort((a, b) => b.valor - a.valor)[0];
      if (cand) cand.origen = true;
    }
    return pts;
  });
  readonly rankingCalor = computed(() => [...this.puntosCalor()].sort((a, b) => b.valor - a.valor || a.primero.localeCompare(b.primero)));
  readonly maxCalor = computed(() => Math.max(1, ...this.puntosCalor().map(p => p.valor)));
  readonly origenCalor = computed(() => this.puntosCalor().find(p => p.origen) || null);

  private readonly efectoCalor = effect(() => {
    const pts = this.puntosCalor();
    this.focoElegido();
    const huella = pts.map(p => p.clave).sort().join(',');
    setTimeout(() => {
      if (huella !== this.huellaCalor) { this.huellaCalor = huella; this.encuadrarCalor(); }
      this.dibujarCalor();
    });
  });

  private textoMedida(v: number): string {
    const m = this.medida();
    return `${v} ${m === 'enfermos' ? 'enfermos' : m === 'muertes' ? 'muertos' : 'afectados'}`;
  }

  private dibujarCalor(): void {
    if (!this.mapaCalor || !this.capaCalor) return;
    this.capaCalor.clearLayers();
    const max = this.maxCalor();
    const esc = (s: string) => s.replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as any)[ch]);
    for (const g of agruparPorZoom(this.mapaCalor, this.puntosCalor())) {
      const ms = g.miembros;
      const enf = ms.reduce((t, p) => t + p.enfermos, 0), mue = ms.reduce((t, p) => t + p.muertes, 0);
      const primero = ms.map(p => p.primero).sort()[0], ultimo = ms.map(p => p.ultimo).sort().reverse()[0];
      const origen = ms.some(p => p.origen);
      const titulo = ms.length === 1 ? ms[0].nombre : `${ms.length} ${ms[0].finca ? 'fincas' : 'zonas'}`;
      const etiqueta = `<span class="tc-titulo">${origen ? '🧭 ' : ''}${esc(titulo)}</span><span class="tc-valor">${esc(this.textoMedida(g.valor))}</span>`;
      const porEnf = new Map<string, { n: number; notif: boolean }>();
      for (const p of ms) for (const e of p.enfermedades) {
        const x = porEnf.get(e.nombre) || { n: 0, notif: e.notificable };
        x.n += e.enfermos + e.muertes; porEnf.set(e.nombre, x);
      }
      const detalle = `<b>${origen ? '🧭 ' : ''}${esc(titulo)}</b>`
        + (ms.length === 1 && ms[0].finca && ms[0].zona ? `<br>${esc(ms[0].zona)}` : '')
        + (ms.some(p => !p.finca) ? `<br>${ms.reduce((t, p) => t + p.fincas, 0)} finca(s)` : '')
        + `<br>🤒 Enfermos: <b>${enf}</b> · ✝️ Muertos: <b>${mue}</b>`
        + `<br>📅 ${esc(this.fecha(primero))}${ultimo !== primero ? ' al ' + esc(this.fecha(ultimo)) : ''}`
        + [...porEnf.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 5).map(([n, x]) => `<br>🦠 ${esc(n)}${x.notif ? ' ⚠️' : ''}: ${x.n}`).join('')
        + (origen ? '<br><i>Registro más antiguo del período: posible origen.</i>' : '');
      const elegido = ms.some(p => p.clave === this.focoElegido());
      dibujarFoco(this.capaCalor, [g.lat, g.lng], g.valor / max, etiqueta, detalle, elegido, () => this.focoElegido.set(ms[0].clave));
    }
  }

  private encuadrarCalor(): void {
    const pts = this.puntosCalor();
    if (!this.mapaCalor || !pts.length) return;
    this.mapaCalor.fitBounds(L.latLngBounds(pts.map(p => [p.lat, p.lng] as L.LatLngTuple)), { padding: [60, 60], maxZoom: 13 });
  }

  verTodoCalor(): void { this.focoElegido.set(null); this.encuadrarCalor(); }

  irAFoco(p: PuntoCalor): void {
    this.focoElegido.set(p.clave);
    this.mapaCalor?.setView([p.lat, p.lng], Math.max(this.mapaCalor.getZoom(), 12));
  }

  alternarCalorGrande(): void {
    this.calorGrande.update(v => !v);
    setTimeout(() => this.mapaCalor?.invalidateSize(), 220);
  }

  ngOnDestroy(): void { this.mapa?.remove(); this.mapaCalor?.remove(); }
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
  /** Gráfica semanal apilada: enfermos (abajo) y muertos (encima); el alto total son los animales afectados. */
  readonly grafica = computed(() => {
    const d = this.datos();
    if (!d || d.vacio) return null;
    const sem = semanasCompletas(d.semanas || [], d.desde, d.hasta);
    if (!sem.some(s => s.enfermos || s.muertes)) return null;
    const max = Math.max(1, ...sem.map(s => s.enfermos + s.muertes));
    const paso = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].find(p => p >= max / 5) || 1000;
    const tope = Math.ceil(max / paso) * paso;
    const ejes: number[] = [];
    for (let v = tope; v >= 0; v -= paso) ejes.push(v);
    const n = sem.length;
    const cada = Math.max(1, Math.ceil(n / 8));
    return {
      ejes, tope,
      enfermos: sem.reduce((t, s) => t + s.enfermos, 0),
      muertes: sem.reduce((t, s) => t + s.muertes, 0),
      semanas: sem.map((s, i) => ({ ...s, total: s.enfermos + s.muertes, altoE: (s.enfermos / tope) * 100, altoM: (s.muertes / tope) * 100, rotulo: i % cada === 0 })),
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
        totales: d.totales, brotes: d.brotes, brote: d.brote, enfermedades: d.enfermedades, semanas: d.semanas,
        zonas: d.zonas, productos: d.productos, detalle: d.detalle,
        focos: d.focos, focosSinUbicacion: d.focos_sin_ubicacion,
      });
    } catch (e: any) {
      avisar(e.message || 'No se pudo preparar el PDF.', 'error');
    } finally { this.generandoPdf.set(false); }
  }

  /**
   * Informe ejecutivo para la entidad que vigila las enfermedades (MIDA, Salud Animal): superadmin, administración del capítulo
   * y el asociado (solo sus propios animales).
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
      const alcance = d.productor ? `Productor ${d.productor}` : d.capitulos?.length ? d.capitulos.map(nombreCap).join(', ') : d.capitulo ? nombreCap(d.capitulo) : (this.datos()?.modo === 'global' ? 'Todos los capítulos' : 'Su capítulo');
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
        enfermedades: d.enfermedades, semanas: d.semanas, zonas: d.zonas, notificables_detalle: d.notificables_detalle,
        focos: d.focos, focosSinUbicacion: d.focos_sin_ubicacion,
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
