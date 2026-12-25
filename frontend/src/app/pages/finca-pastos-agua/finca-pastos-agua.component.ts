import { AfterViewInit, Component, ElementRef, HostListener, Input, OnChanges, OnDestroy, SimpleChanges, ViewChild, computed, signal } from '@angular/core';
import { UaAyudaComponent } from '../../core/components/ua-ayuda.component';
import { FotoCampoComponent } from '../../core/fotos/foto-campo.component';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import * as L from 'leaflet';
import { environment } from '../../../environments/environment';
import { COLORES_POTRERO, PALETA_POTRERO, LatLng, colorPotrero, aGeoJSON, areaM2, leerPoligono, m2AHa, recortarPotrero } from '../../core/geo/potreros-geo';
import { avisar, confirmar } from '../../core/avisos/avisos';
import { EstadoPotrero, estadoPotrero, fechaCorta, hoyLocal } from '../../core/geo/potrero-estado';

interface PastoCatalogo { id: number; nombre: string; carga_ua_ha: number; dias_descanso: number; calidad: number; apto_leche: boolean; }
interface FilaPotrero {
  id_potrero: number | null;
  nombre: string;
  id_pasto: number | null;
  hectareas: number | null;
  /** Polígono dibujado [lat, lng]; vacío si el potrero no está dibujado. */
  puntos: LatLng[];
  /** Color de resalte en los mapas (#rrggbb). */
  color: string;
  /** Ocupación (solo potreros guardados): fecha de entrada abierta o de la última salida. */
  ocupado_desde: string | null;
  descanso_desde: string | null;
  reses_ocupacion: number | null;
  /** Estado (En producción, En alquiler, En descanso, En venta, Inutilizada) y miniatura de la foto. */
  estado: string;
  foto_mini: string | null;
  /** Identificador estable en pantalla (para trackBy). */
  clave: number;
}
interface FormOcupacion { clave: number; tipo: 'entrada' | 'salida'; fecha: string; reses: number | null; }
interface FilaHistorial { id: number; fecha_entrada: string; fecha_salida: string | null; reses: number | null; }
interface FilaFuente { tipo: string; nombre: string; permanente: boolean; latitud: number | null; longitud: number | null; }

/**
 * Potreros, fuentes hídricas y descanso de una finca (sub-pestaña de Mis Fincas).
 * Cada potrero tiene un tipo de pasto y se puede dibujar dentro de la finca.
 * Son los datos que usa la recomendación de "Mover hato".
 * Nota: se renderiza dentro del <form> de la finca, por eso no usa <form> propio
 * y bloquea Enter para no enviar el formulario padre.
 */
@Component({
  selector: 'app-finca-pastos-agua',
  standalone: true,
  imports: [CommonModule, FormsModule, FotoCampoComponent, UaAyudaComponent],
  templateUrl: './finca-pastos-agua.component.html',
  styleUrls: ['./finca-pastos-agua.component.scss']
})
export class FincaPastosAguaComponent implements OnChanges, AfterViewInit, OnDestroy {
  @Input() idFinca!: number;
  @Input() readOnly = false;
  @ViewChild('mapa') mapaRef?: ElementRef<HTMLDivElement>;
  @ViewChild('caja') cajaRef?: ElementRef<HTMLDivElement>;

  readonly tiposFuente = [
    { v: 'rio', t: 'Río' }, { v: 'quebrada', t: 'Quebrada' }, { v: 'pozo', t: 'Pozo' },
    { v: 'ojo_de_agua', t: 'Ojo de agua' }, { v: 'reservorio', t: 'Reservorio / represa' },
    { v: 'acueducto', t: 'Acueducto' }, { v: 'otro', t: 'Otro' }
  ];

  catalogo = signal<PastoCatalogo[]>([]);
  potreros = signal<FilaPotrero[]>([]);
  fuentes = signal<FilaFuente[]>([]);
  descansoDesde = signal('');
  resesActuales = signal(0);
  uaActuales = signal(0);
  tamano = signal<number | null>(null);
  /** Finca sin potreros: la finca es el potrero, con un solo tipo de pasto. */
  pastoFinca = signal<number | null>(null);
  haPastoFinca = signal<number | null>(null);
  puedeEditar = signal(false);
  poligonoFinca = signal<LatLng[]>([]);
  private centroFinca: LatLng | null = null;

  cargando = signal(false);
  guardando = signal(false);
  error = signal('');
  exito = signal('');
  cambios = signal(false);

  /** Potrero seleccionado (resaltado en el mapa). */
  seleccionado = signal<number | null>(null);
  /** Potrero que se está dibujando y sus puntos provisionales. */
  dibujando = signal<number | null>(null);
  trazo = signal<LatLng[]>([]);
  /** Fuente de agua que se está ubicando en el mapa (índice). */
  ubicandoFuente = signal<number | null>(null);
  /** Mapa a pantalla completa. */
  maximizado = signal(false);
  /** Potrero con la paleta de colores abierta. */
  paletaAbierta = signal<number | null>(null);
  readonly paleta = PALETA_POTRERO;
  /** Formulario de entrada/salida de ganado abierto en una fila. */
  formOcupacion = signal<FormOcupacion | null>(null);
  registrando = signal(false);
  /** Historial de ocupación abierto en una fila. */
  historial = signal<{ clave: number; filas: FilaHistorial[]; cargando: boolean } | null>(null);
  readonly fechaCorta = fechaCorta;

  /**
   * Descanso de la finca calculado de los potreros (si alguno tiene registros):
   * con un potrero ocupado no está en descanso; si no, desde la última salida.
   */
  descansoAutomatico = computed<{ activo: boolean; desde: string | null; ocupados: number }>(() => {
    const conRegistro = this.potreros().filter(p => p.ocupado_desde || p.descanso_desde);
    if (!conRegistro.length) return { activo: false, desde: null, ocupados: 0 };
    const ocupados = conRegistro.filter(p => p.ocupado_desde).length;
    const desde = ocupados ? null : conRegistro.map(p => p.descanso_desde!).sort().pop() || null;
    return { activo: true, desde, ocupados };
  });

  bloqueado = computed(() => this.readOnly || !this.puedeEditar() || this.guardando());

  totalHectareas = computed(() => this.potreros().reduce((s, p) => s + (Number(p.hectareas) || 0), 0));
  hectareasFinca = computed(() => {
    const poli = this.poligonoFinca();
    return Math.max(this.tamano() || 0, poli.length >= 3 ? m2AHa(areaM2(poli)) : 0) || null;
  });
  /** Áreas de pasto: los potreros o, sin potreros, la finca completa. */
  areasPasto = computed<{ id_pasto: number | null; hectareas: number }[]>(() => {
    if (this.potreros().length) return this.potreros().map(p => ({ id_pasto: p.id_pasto, hectareas: Number(p.hectareas) || 0 }));
    return this.pastoFinca() ? [{ id_pasto: this.pastoFinca(), hectareas: Number(this.haPastoFinca()) || this.hectareasFinca() || 0 }] : [];
  });
  haPasto = computed(() => this.areasPasto().reduce((s, a) => s + a.hectareas, 0));
  /** Capacidad en UA (invierno) y verano (×0.7). */
  capacidad = computed(() => this.areasPasto().reduce((s, p) => {
    const c = this.catalogo().find(x => x.id === p.id_pasto);
    return s + (c ? c.carga_ua_ha * p.hectareas : 0);
  }, 0));
  diasRequeridos = computed(() => {
    const ha = this.haPasto();
    if (!ha) return 0;
    return Math.round(this.areasPasto().reduce((s, p) => {
      const c = this.catalogo().find(x => x.id === p.id_pasto);
      return s + (c ? c.dias_descanso * p.hectareas : 0);
    }, 0) / ha);
  });

  cambiarPastoFinca(campo: 'pasto' | 'ha', valor: any): void {
    if (campo === 'pasto') this.pastoFinca.set(valor == null ? null : Number(valor));
    else this.haPastoFinca.set(valor === '' || valor == null ? null : Number(valor));
    this.cambios.set(true);
  }
  diasDescanso = computed(() => {
    const d = this.descansoDesde();
    if (!d || this.resesActuales() > 0) return null;
    return Math.floor((Date.now() - Date.parse(d + 'T00:00:00')) / 86400000);
  });
  hoy = new Date().toISOString().slice(0, 10);

  private siguienteClave = 1;
  private mapa: L.Map | null = null;
  private capas: L.LayerGroup | null = null;
  private vistaLista = false;
  private ajustado = false;

  ngOnChanges(ch: SimpleChanges): void {
    if (ch['idFinca'] && this.idFinca) {
      this.ajustado = false;
      this.cargarCatalogo();
      this.cargar();
    }
  }

  ngAfterViewInit(): void {
    this.vistaLista = true;
    this.iniciarMapa();
  }

  /**
   * Maximiza el mapa con la pantalla completa del navegador; si no está
   * disponible (p. ej. iPhone), lo extiende sobre la ventana con CSS.
   */
  async alternarMaximizado(): Promise<void> {
    const caja = this.cajaRef?.nativeElement;
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => {});
      return;
    }
    if (!this.maximizado() && caja?.requestFullscreen) {
      try {
        await caja.requestFullscreen();
        return; // el estado se sincroniza en fullscreenchange
      } catch { /* sigue con el respaldo CSS */ }
    }
    this.fijarMaximizado(!this.maximizado());
  }

  private fijarMaximizado(valor: boolean): void {
    this.maximizado.set(valor);
    document.body.classList.toggle('pa-mapa-abierto', valor && !document.fullscreenElement);
    setTimeout(() => this.mapa?.invalidateSize(), 80);
  }

  @HostListener('document:fullscreenchange')
  alCambiarPantallaCompleta(): void {
    const caja = this.cajaRef?.nativeElement;
    this.fijarMaximizado(!!caja && document.fullscreenElement === caja);
  }

  @HostListener('document:keydown.escape')
  alEscape(): void {
    if (this.maximizado() && !document.fullscreenElement) this.fijarMaximizado(false);
  }

  ngOnDestroy(): void {
    document.body.classList.remove('pa-mapa-abierto');
    if (document.fullscreenElement === this.cajaRef?.nativeElement) document.exitFullscreen().catch(() => {});
    this.mapa?.remove();
    this.mapa = null;
  }

  private headers(): Record<string, string> {
    const token = localStorage.getItem('agro_session_token');
    return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  }

  private async cargarCatalogo(): Promise<void> {
    if (this.catalogo().length) return;
    try {
      const res = await fetch(`${environment.apiUrl}/pastos?activos=1`, { headers: this.headers(), cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (res.ok && Array.isArray(data)) this.catalogo.set(data.map((p: any) => ({ ...p, id: Number(p.id), carga_ua_ha: Number(p.carga_ua_ha) })));
    } catch { /* sin catálogo */ }
  }

  async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set('');
    try {
      const res = await fetch(`${environment.apiUrl}/manejo-hato/fincas/${this.idFinca}`, { headers: this.headers(), cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudieron cargar los potreros de la finca.');
      this.aplicar(data);
    } catch (e: any) {
      this.error.set(e.message || 'Error de conexión.');
    } finally {
      this.cargando.set(false);
    }
  }

  // Estado y foto de la finca (se guardan al momento, sin el botón Guardar)
  estados = signal<string[]>(['En producción', 'En alquiler', 'En descanso', 'En venta', 'Inutilizada']);
  estadoFinca = signal('En producción');
  fotoFinca = signal<string | null>(null);
  guardandoEstado = signal(false);

  async cambiarEstadoFinca(estado: string): Promise<void> {
    const anterior = this.estadoFinca();
    this.estadoFinca.set(estado);
    this.guardandoEstado.set(true);
    try {
      const res = await fetch(`${environment.apiUrl}/manejo-hato/fincas/${this.idFinca}/estado`, {
        method: 'PUT', headers: this.headers(), body: JSON.stringify({ estado })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo cambiar el estado.');
      avisar(data.message, 'exito');
    } catch (e: any) {
      this.estadoFinca.set(anterior);
      avisar(e.message, 'error');
    } finally {
      this.guardandoEstado.set(false);
    }
  }

  fotoPotreroCambiada(p: FilaPotrero, mini: string | null): void {
    this.potreros.set(this.potreros().map(x => (x.clave === p.clave ? { ...x, foto_mini: mini } : x)));
  }

  private aplicar(data: any): void {
    this.potreros.set((data.potreros || []).map((p: any, i: number) => ({
      id_potrero: Number(p.id_potrero), nombre: p.nombre || '', id_pasto: Number(p.id_pasto),
      hectareas: Number(p.hectareas), puntos: leerPoligono(p.poligono), color: colorPotrero(p.color, i),
      ocupado_desde: p.ocupado_desde || null, descanso_desde: p.descanso_desde || null,
      reses_ocupacion: p.reses_ocupacion != null ? Number(p.reses_ocupacion) : null,
      estado: p.estado || 'En producción', foto_mini: p.foto_mini || null,
      clave: this.siguienteClave++
    })));
    this.estadoFinca.set(data.estado || 'En producción');
    this.fotoFinca.set(data.foto_mini || null);
    if (Array.isArray(data.estados)) this.estados.set(data.estados);
    const pastos = data.potreros?.length ? [] : (data.pastos || []);
    this.pastoFinca.set(pastos.length ? Number(pastos[0].id_pasto) : null);
    this.haPastoFinca.set(pastos.length ? pastos.reduce((s: number, p: any) => s + Number(p.hectareas || 0), 0) : null);
    this.formOcupacion.set(null);
    this.historial.set(null);
    this.fuentes.set((data.fuentes || []).map((f: any) => ({
      tipo: f.tipo, nombre: f.nombre || '', permanente: f.permanente !== false,
      latitud: f.latitud != null ? Number(f.latitud) : null, longitud: f.longitud != null ? Number(f.longitud) : null
    })));
    this.descansoDesde.set(data.descanso_desde || '');
    this.resesActuales.set(Number(data.reses_actuales || 0));
    this.uaActuales.set(Number(data.ua_actuales || 0));
    this.tamano.set(data.tamano != null ? Number(data.tamano) : null);
    this.poligonoFinca.set(leerPoligono(data.poligono_finca));
    this.centroFinca = data.mapa_latitud != null && data.mapa_longitud != null
      ? [Number(data.mapa_latitud), Number(data.mapa_longitud)] : null;
    if (data.puede_editar !== undefined) this.puedeEditar.set(!!data.puede_editar);
    this.cambios.set(false);
    this.dibujando.set(null);
    this.trazo.set([]);
    this.iniciarMapa();
  }

  // ---------------------------------------------------------------------------
  // Mapa
  // ---------------------------------------------------------------------------

  private iniciarMapa(): void {
    if (!this.vistaLista || !this.mapaRef) return;
    if (!this.mapa) {
      const satelite = L.tileLayer('https://{s}.google.com/vt/lyrs=s,h&x={x}&y={y}&z={z}', {
        maxZoom: 20, subdomains: ['mt0', 'mt1', 'mt2', 'mt3'], attribution: 'Imágenes &copy; Google Maps'
      });
      const calles = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' });
      this.mapa = L.map(this.mapaRef.nativeElement, { center: [7.945, -80.412], zoom: 15, layers: [satelite] });
      L.control.layers({ '🛰️ Satélite': satelite, '🗺️ Calles': calles }).addTo(this.mapa);
      this.capas = L.layerGroup().addTo(this.mapa);
      this.mapa.on('click', (e: L.LeafletMouseEvent) => this.clicMapa(e));
      this.mapa.doubleClickZoom.disable();
      setTimeout(() => this.mapa?.invalidateSize(), 150);
    }
    this.dibujar();
    if (!this.ajustado) this.ajustarVista();
  }

  private ajustarVista(): void {
    if (!this.mapa) return;
    const todos: LatLng[] = [...this.poligonoFinca(), ...this.potreros().flatMap(p => p.puntos)];
    if (todos.length >= 2) {
      this.mapa.fitBounds(L.latLngBounds(todos), { padding: [20, 20] });
      this.ajustado = true;
    } else if (this.centroFinca) {
      this.mapa.setView(this.centroFinca, 16);
      this.ajustado = true;
    }
  }

  colorDe(p: FilaPotrero): string {
    return p.color;
  }

  /** Redibuja la finca, los potreros y el trazo en curso. */
  private dibujar(): void {
    if (!this.mapa || !this.capas) return;
    this.capas.clearLayers();
    const finca = this.poligonoFinca();
    if (finca.length >= 3) {
      L.polygon(finca, { color: '#ffffff', weight: 2, dashArray: '6 6', fillOpacity: 0.05, interactive: false }).addTo(this.capas);
    }
    const editando = this.dibujando();
    for (const p of this.potreros()) {
      if (p.puntos.length < 3 || p.clave === editando) continue;
      const color = this.colorDe(p);
      const sel = this.seleccionado() === p.clave;
      const capa = L.polygon(p.puntos, { color, weight: sel ? 4 : 3, fillColor: color, fillOpacity: sel ? 0.45 : 0.3 })
        .bindTooltip(`${p.nombre || 'Potrero'} · ${p.hectareas ?? 0} ha${this.estado(p).corto ? ' · ' + this.estado(p).corto : ''}`, { permanent: true, direction: 'center', className: 'pa-etiqueta' })
        .addTo(this.capas);
      capa.on('click', (e: L.LeafletMouseEvent) => {
        if (this.dibujando() != null || this.ubicandoFuente() != null) return; // el clic lo maneja el mapa
        L.DomEvent.stopPropagation(e);
        this.seleccionar(p);
      });
    }
    // Fuentes de agua ubicadas
    this.fuentes().forEach((fu, i) => {
      if (fu.latitud == null || fu.longitud == null) return;
      const nombre = this.tiposFuente.find(t => t.v === fu.tipo)?.t || 'Agua';
      L.marker([fu.latitud, fu.longitud], {
        icon: L.divIcon({ className: 'mf-icono-agua' + (fu.permanente ? '' : ' temporal'), html: '💧', iconSize: [26, 26], iconAnchor: [13, 13] }),
        interactive: this.ubicandoFuente() == null
      })
        .bindTooltip(`${nombre}${fu.nombre ? ': ' + fu.nombre : ''}`, { direction: 'top', offset: [0, -12] })
        .addTo(this.capas!);
    });

    const t = this.trazo();
    if (editando != null && t.length) {
      const ct = this.potreros().find(p => p.clave === editando)?.color || '#facc15';
      const forma = t.length >= 3
        ? L.polygon(t, { color: ct, weight: 3, dashArray: '5 5', fillColor: ct, fillOpacity: 0.2, interactive: false })
        : L.polyline(t, { color: ct, weight: 3, dashArray: '5 5', interactive: false });
      forma.addTo(this.capas);
      // Cada punto se arrastra para moverlo; doble clic lo quita
      t.forEach((pt, i) => {
        const v = L.marker(pt, {
          draggable: true, keyboard: false, title: 'Arrastre para mover · doble clic para quitar',
          icon: L.divIcon({ className: 'pa-vertice', html: '', iconSize: [14, 14], iconAnchor: [7, 7] })
        }).addTo(this.capas!);
        v.on('drag', (e: any) => {
          const ll = e.target.getLatLng();
          const copia = [...this.trazo()];
          copia[i] = [ll.lat, ll.lng];
          (forma as L.Polyline).setLatLngs(copia);
        });
        v.on('dragend', (e: any) => {
          const ll = e.target.getLatLng();
          this.trazo.set(this.trazo().map((q, j) => (j === i ? [ll.lat, ll.lng] as LatLng : q)));
          this.dibujar();
        });
        v.on('dblclick', (e: L.LeafletMouseEvent) => {
          L.DomEvent.stop(e);
          this.trazo.set(this.trazo().filter((_, j) => j !== i));
          this.dibujar();
        });
        v.on('click', (e: L.LeafletMouseEvent) => L.DomEvent.stopPropagation(e));
      });
    }
  }

  private clicMapa(e: L.LeafletMouseEvent): void {
    const iFuente = this.ubicandoFuente();
    if (iFuente != null) {
      const lat = Number(e.latlng.lat.toFixed(6));
      const lng = Number(e.latlng.lng.toFixed(6));
      this.fuentes.set(this.fuentes().map((x, j) => (j === iFuente ? { ...x, latitud: lat, longitud: lng } : x)));
      this.ubicandoFuente.set(null);
      this.cambios.set(true);
      this.dibujar();
      return;
    }
    if (this.dibujando() == null) return;
    const t = this.trazo();
    const p: LatLng = [e.latlng.lat, e.latlng.lng];
    if (t.length >= 3 && this.editandoPuntos()) {
      const i = this.ladoMasCercano(t, p);
      this.trazo.set([...t.slice(0, i), p, ...t.slice(i)]);
    } else {
      this.trazo.set([...t, p]);
    }
    this.dibujar();
  }

  seleccionar(p: FilaPotrero): void {
    this.seleccionado.set(this.seleccionado() === p.clave ? null : p.clave);
    if (this.seleccionado() != null && p.puntos.length >= 3 && this.mapa) {
      this.mapa.fitBounds(L.latLngBounds(p.puntos), { padding: [40, 40], maxZoom: 18 });
    }
    this.dibujar();
  }

  /** true: se editan los puntos del dibujo existente (no se empieza de cero). */
  editandoPuntos = signal(false);

  /** Índice donde insertar p: después del vértice del lado (i, i+1) más cercano. */
  private ladoMasCercano(t: LatLng[], p: LatLng): number {
    let mejor = t.length, dMin = Infinity;
    for (let i = 0; i < t.length; i++) {
      const a = t[i], b = t[(i + 1) % t.length];
      const dx = b[1] - a[1], dy = b[0] - a[0];
      const largo = dx * dx + dy * dy;
      const u = largo ? Math.max(0, Math.min(1, ((p[1] - a[1]) * dx + (p[0] - a[0]) * dy) / largo)) : 0;
      const d = (a[1] + u * dx - p[1]) ** 2 + (a[0] + u * dy - p[0]) ** 2;
      if (d < dMin) { dMin = d; mejor = i + 1; }
    }
    return mejor;
  }

  /** Editar los puntos del potrero ya dibujado: arrastrar, agregar (clic) o quitar (doble clic). */
  editarPuntos(p: FilaPotrero): void {
    this.empezarDibujo(p);
    this.editandoPuntos.set(true);
    this.trazo.set([...p.puntos]);
    if (this.mapa && p.puntos.length >= 3) this.mapa.fitBounds(L.latLngBounds(p.puntos), { padding: [40, 40], maxZoom: 18 });
    this.dibujar();
  }

  empezarDibujo(p: FilaPotrero): void {
    if (this.bloqueado()) return;
    this.editandoPuntos.set(false);
    this.dibujando.set(p.clave);
    this.seleccionado.set(p.clave);
    this.trazo.set([]);
    this.mapaRef?.nativeElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
    this.dibujar();
  }

  deshacerPunto(): void {
    this.trazo.set(this.trazo().slice(0, -1));
    this.dibujar();
  }

  cancelarDibujo(): void {
    this.editandoPuntos.set(false);
    this.dibujando.set(null);
    this.trazo.set([]);
    this.dibujar();
  }

  async terminarDibujo(): Promise<void> {
    const clave = this.dibujando();
    const t = this.trazo();
    if (clave == null) return;
    if (t.length < 3) {
      avisar('Marque al menos 3 puntos en el mapa para cerrar el potrero.', 'error');
      return;
    }
    const otros = this.potreros().filter(p => p.clave !== clave && p.puntos.length >= 3).map(p => p.puntos);
    const r = await recortarPotrero(t, this.poligonoFinca(), otros);
    if (!r) {
      avisar('El dibujo quedó fuera de la finca o encima de otros potreros. Dibújelo de nuevo.', 'error');
      return;
    }
    const ha = m2AHa(areaM2(r.puntos)) || 0.01;
    this.potreros.set(this.potreros().map(p => (p.clave === clave ? { ...p, puntos: r.puntos, hectareas: ha } : p)));
    this.editandoPuntos.set(false);
    this.dibujando.set(null);
    this.trazo.set([]);
    this.cambios.set(true);
    this.dibujar();
    if (r.piezas > 1) avisar(`El dibujo quedó partido en ${r.piezas} pedazos; se conservó el más grande (${ha} ha).`, 'info', 6000);
    else if (r.recortado) avisar(`Se recortó lo que salía de la finca o pisaba otro potrero. Quedó en ${ha} ha.`, 'info', 5000);
  }

  async quitarDibujo(p: FilaPotrero): Promise<void> {
    if (!(await confirmar(`¿Quitar el dibujo del potrero "${p.nombre || 'sin nombre'}"? Se conservan sus hectáreas.`, { aceptar: 'Quitar dibujo' }))) return;
    this.potreros.set(this.potreros().map(x => (x.clave === p.clave ? { ...x, puntos: [] } : x)));
    this.cambios.set(true);
    this.dibujar();
  }

  // ---------------------------------------------------------------------------
  // Potreros y fuentes
  // ---------------------------------------------------------------------------

  nombrePasto(id: number | null): PastoCatalogo | undefined {
    return this.catalogo().find(x => x.id === id);
  }

  agregarPotrero(): void {
    const n = this.potreros().length + 1;
    let nombre = `Potrero ${n}`;
    const usados = new Set(this.potreros().map(p => p.nombre.trim().toLowerCase()));
    for (let i = n; usados.has(nombre.toLowerCase()); i++) nombre = `Potrero ${i + 1}`;
    const usadosColor = new Set(this.potreros().map(p => p.color));
    const color = COLORES_POTRERO.find(c => !usadosColor.has(c)) || COLORES_POTRERO[this.potreros().length % COLORES_POTRERO.length];
    this.potreros.set([...this.potreros(), { id_potrero: null, nombre, id_pasto: null, hectareas: null, puntos: [], color,
      ocupado_desde: null, descanso_desde: null, reses_ocupacion: null, estado: 'En producción', foto_mini: null, clave: this.siguienteClave++ }]);
    this.cambios.set(true);
  }

  async quitarPotrero(p: FilaPotrero): Promise<void> {
    if (p.id_potrero && !(await confirmar(`¿Eliminar el potrero "${p.nombre}"? Se borra al guardar.`))) return;
    if (this.dibujando() === p.clave) this.cancelarDibujo();
    this.potreros.set(this.potreros().filter(x => x.clave !== p.clave));
    this.cambios.set(true);
    this.dibujar();
  }

  // ---------------------------------------------------------------------------
  // Ocupación y descanso por potrero
  // ---------------------------------------------------------------------------

  estado(p: FilaPotrero): EstadoPotrero {
    return estadoPotrero(p, this.nombrePasto(p.id_pasto)?.dias_descanso ?? 0, this.potreros().length);
  }

  abrirOcupacion(p: FilaPotrero, tipo: 'entrada' | 'salida'): void {
    this.historial.set(null);
    this.formOcupacion.set({ clave: p.clave, tipo, fecha: hoyLocal(), reses: tipo === 'entrada' ? p.reses_ocupacion : null });
  }

  editarFormOcupacion(campo: 'fecha' | 'reses', valor: any): void {
    const fo = this.formOcupacion();
    if (fo) this.formOcupacion.set({ ...fo, [campo]: valor });
  }

  /** Actualiza el estado de ocupación de una fila con lo que devuelve el servidor. */
  private aplicarOcupacion(clave: number, pot: any): void {
    this.potreros.set(this.potreros().map(x => (x.clave === clave ? {
      ...x,
      ocupado_desde: pot?.ocupado_desde || null,
      descanso_desde: pot?.descanso_desde || null,
      reses_ocupacion: pot?.reses_ocupacion != null ? Number(pot.reses_ocupacion) : null
    } : x)));
    const auto = this.descansoAutomatico();
    if (auto.activo) this.descansoDesde.set(auto.desde || '');
    this.dibujar();
  }

  async registrarOcupacion(p: FilaPotrero): Promise<void> {
    const fo = this.formOcupacion();
    if (!fo || !p.id_potrero) return;
    this.registrando.set(true);
    try {
      const body: any = { fecha: fo.fecha || hoyLocal() };
      if (fo.tipo === 'entrada' && Number(fo.reses) > 0) body.reses = Math.round(Number(fo.reses));
      const res = await fetch(`${environment.apiUrl}/manejo-hato/potreros/${p.id_potrero}/${fo.tipo}`, {
        method: 'POST', headers: this.headers(), body: JSON.stringify(body)
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo registrar.');
      this.aplicarOcupacion(p.clave, data.potrero);
      this.formOcupacion.set(null);
      avisar(data?.message || 'Registrado.', 'exito');
    } catch (e: any) {
      avisar(e.message || 'Error de conexión.', 'error');
    } finally {
      this.registrando.set(false);
    }
  }

  async verHistorial(p: FilaPotrero): Promise<void> {
    if (this.historial()?.clave === p.clave) { this.historial.set(null); return; }
    if (!p.id_potrero) return;
    this.formOcupacion.set(null);
    this.historial.set({ clave: p.clave, filas: [], cargando: true });
    try {
      const res = await fetch(`${environment.apiUrl}/manejo-hato/potreros/${p.id_potrero}/ocupaciones`, { headers: this.headers(), cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo cargar el historial.');
      if (this.historial()?.clave === p.clave) this.historial.set({ clave: p.clave, filas: data || [], cargando: false });
    } catch (e: any) {
      this.historial.set(null);
      avisar(e.message || 'Error de conexión.', 'error');
    }
  }

  /** Días entre dos fechas del historial (o hasta hoy si sigue abierta). */
  diasRegistro(desde: string, hasta: string | null): number {
    const h = hasta || hoyLocal();
    return Math.max(0, Math.round((Date.parse(h + 'T00:00:00Z') - Date.parse(desde + 'T00:00:00Z')) / 86400000));
  }

  async deshacerUltimo(p: FilaPotrero): Promise<void> {
    if (!p.id_potrero) return;
    const quita = p.ocupado_desde ? 'la última entrada de ganado' : 'la última salida (el potrero vuelve a quedar ocupado)';
    if (!(await confirmar(`¿Deshacer ${quita} del potrero "${p.nombre}"?`, { titulo: 'Deshacer registro', aceptar: 'Deshacer' }))) return;
    try {
      const res = await fetch(`${environment.apiUrl}/manejo-hato/potreros/${p.id_potrero}/ultimo`, { method: 'DELETE', headers: this.headers() });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo deshacer.');
      this.aplicarOcupacion(p.clave, data.potrero);
      this.historial.set(null);
      avisar(data?.message || 'Listo.', 'exito');
    } catch (e: any) {
      avisar(e.message || 'Error de conexión.', 'error');
    }
  }

  alternarPaleta(p: FilaPotrero): void {
    this.paletaAbierta.set(this.paletaAbierta() === p.clave ? null : p.clave);
  }

  elegirColor(p: FilaPotrero, color: string): void {
    if (!/^#[0-9a-fA-F]{6}$/.test(color || '')) return;
    this.potreros.set(this.potreros().map(x => (x.clave === p.clave ? { ...x, color: color.toLowerCase() } : x)));
    this.cambios.set(true);
    this.dibujar();
  }

  editarPotrero(p: FilaPotrero, campo: 'nombre' | 'id_pasto' | 'hectareas' | 'estado', valor: any): void {
    this.potreros.set(this.potreros().map(x => (x.clave === p.clave ? { ...x, [campo]: valor } : x)));
    this.cambios.set(true);
    if (campo === 'nombre') this.dibujar();
  }

  readonly porClave = (_: number, p: FilaPotrero): number => p.clave;

  ubicarFuente(i: number): void {
    if (this.bloqueado() || this.dibujando() != null) return;
    this.ubicandoFuente.set(i);
    this.mapaRef?.nativeElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
    this.dibujar();
  }

  cancelarUbicacion(): void {
    this.ubicandoFuente.set(null);
    this.dibujar();
  }

  quitarUbicacionFuente(i: number): void {
    this.fuentes.set(this.fuentes().map((x, j) => (j === i ? { ...x, latitud: null, longitud: null } : x)));
    this.cambios.set(true);
    this.dibujar();
  }

  agregarFuente(): void {
    this.fuentes.set([...this.fuentes(), { tipo: 'quebrada', nombre: '', permanente: true, latitud: null, longitud: null }]);
    this.cambios.set(true);
  }
  quitarFuente(i: number): void {
    if (this.ubicandoFuente() != null) this.ubicandoFuente.set(null);
    this.fuentes.set(this.fuentes().filter((_, j) => j !== i));
    this.cambios.set(true);
    this.dibujar();
  }
  /** Mantiene la misma fila en el DOM al editar (si no, el campo pierde el foco con cada tecla). */
  readonly porPosicion = (i: number): number => i;

  editarFuente(i: number, campo: keyof FilaFuente, valor: any): void {
    this.fuentes.set(this.fuentes().map((f, j) => (j === i ? { ...f, [campo]: valor } : f)));
    this.cambios.set(true);
  }

  cambiarDescanso(v: string): void {
    this.descansoDesde.set(v || '');
    this.cambios.set(true);
  }

  calidadTexto(c?: number): string {
    return c === 3 ? 'Alta' : c === 2 ? 'Media' : c === 1 ? 'Baja' : '—';
  }

  async guardar(): Promise<void> {
    this.ubicandoFuente.set(null);
    if (this.dibujando() != null) {
      this.error.set('Termine o cancele el dibujo del potrero antes de guardar.');
      return;
    }
    if (this.potreros().some(p => !p.nombre.trim() || !p.id_pasto || !(Number(p.hectareas) > 0))) {
      this.error.set('Cada potrero necesita nombre, tipo de pasto y hectáreas (> 0).');
      return;
    }
    const sinPotreros = !this.potreros().length && this.pastoFinca() != null;
    const haFinca = Number(this.haPastoFinca()) || this.hectareasFinca() || 0;
    if (sinPotreros && !(haFinca > 0)) {
      this.error.set('Indique las hectáreas de pasto de la finca.');
      return;
    }
    const limite = this.hectareasFinca();
    if (limite && this.totalHectareas() > limite * 1.02) {
      this.error.set(`Los potreros suman ${this.totalHectareas().toFixed(2)} ha y la finca mide ${limite} ha.`);
      return;
    }
    this.guardando.set(true);
    this.error.set('');
    this.exito.set('');
    try {
      const potreros = this.potreros().map(p => ({
        id_potrero: p.id_potrero, nombre: p.nombre.trim(), id_pasto: p.id_pasto,
        hectareas: Number(p.hectareas), poligono: p.puntos.length >= 3 ? aGeoJSON(p.puntos) : null, color: p.color,
        estado: p.estado
      }));
      const res = await fetch(`${environment.apiUrl}/manejo-hato/fincas/${this.idFinca}`, {
        method: 'PUT',
        headers: this.headers(),
        body: JSON.stringify({ potreros, pasto_finca: sinPotreros ? { id_pasto: this.pastoFinca(), hectareas: haFinca } : null, fuentes: this.fuentes(), descanso_desde: this.descansoAutomatico().activo ? null : this.descansoDesde() || null })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo guardar.');
      this.aplicar(data);
      this.exito.set(data?.message || 'Guardado.');
    } catch (e: any) {
      this.error.set(e.message || 'Error de conexión.');
    } finally {
      this.guardando.set(false);
    }
  }
}
