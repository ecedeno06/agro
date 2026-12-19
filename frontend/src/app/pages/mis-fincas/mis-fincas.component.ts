import { Component, signal, OnInit, computed, ViewChild, ElementRef, inject, HostListener } from '@angular/core';
import { IaBotonComponent } from '../../core/ia/ia-boton.component';
import { IaService } from '../../core/ia/ia.service';
import { FotoCampoComponent } from '../../core/fotos/foto-campo.component';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { NavigationService } from '../../core/services/navigation.service';

type Finca = {
  id_finca: number;
  id_propietario: number;
  nombre_propietario?: string;
  id_propietario_legal?: number | null;
  nombre_propietario_legal?: string;
  notas?: string;
  nombre_finca: string;
  tamano: number;
  tipo_terreno?: number;
  nombre_tipo_terreno?: string;
  tipo_suelo?: number;
  nombre_tipo_suelo?: string;
  fuente_hidro?: any;
  ubicacion_mapa?: any;
  estado?: string;
  tipo_geografia?: number;
  nombre_tipo_geografia?: string;
  distribcion_geografia?: number;
  area_terreno?: number;
  clima?: string;
  id_pais?: string;
  id_privincia?: string;
  id_distrito?: string;
  id_corregimiento?: string | null;
  mapa_logitud?: number;
  mapa_latitud?: number;
  tomo?: string;
  folio?: string;
  no_finca?: string;
  estado_legal?: number;
  nombre_estado_legal?: string;
  titulo_finca?: string;
  id_tipo_produccion?: number | null;
  nombre_tipo_produccion?: string;
  id_producto?: number | null;
  nombre_producto?: string;
};

import * as L from 'leaflet';

import { FincaFenomenosComponent  } from '../finca-fenomenos/finca-fenomenos.component';
import { FincaProduccionComponent } from '../finca-produccion/finca-produccion.component';
import { FincaPastosAguaComponent } from '../finca-pastos-agua/finca-pastos-agua.component';
import { environment } from '../../../environments/environment';
import { avisar, confirmar } from '../../core/avisos/avisos';
import { colorPotrero, leerPoligono as leerPoligonoGeo } from '../../core/geo/potreros-geo';
import { estadoPotrero } from '../../core/geo/potrero-estado';

@Component({
  selector: 'app-mis-fincas',
  standalone: true,
  imports: [CommonModule, FormsModule, FincaFenomenosComponent, FincaProduccionComponent, FincaPastosAguaComponent, FotoCampoComponent, IaBotonComponent],
  templateUrl: './mis-fincas.component.html',
  styleUrls: ['./mis-fincas.component.scss']
})
export class MisFincasComponent implements OnInit {
  @ViewChild('nombreInput') nombreInput?: ElementRef<HTMLInputElement>;

  readonly navService = inject(NavigationService);
  private readonly ia = inject(IaService);
  /** Recomendaciones de rotación y descanso con los potreros propios (los arma el servidor). */
  recomendarPotreros = () => this.ia.potreros();
  private readonly sanitizer = inject(DomSanitizer);
  private readonly apiBaseUrl = environment.apiUrl;

  readonly googleMapUrl = computed<SafeResourceUrl | null>(() => {
    const finca = this.selectedFinca();
    if (!finca || finca.mapa_latitud == null || finca.mapa_logitud == null) return null;
    const lat = Number(finca.mapa_latitud);
    const lng = Number(finca.mapa_logitud);
    if (isNaN(lat) || isNaN(lng)) return null;

    const url = `https://maps.google.com/maps?q=${lat},${lng}&z=15&output=embed`;
    return this.sanitizer.bypassSecurityTrustResourceUrl(url);
  });

  readonly googleMapsExternalUrl = computed<string>(() => {
    const finca = this.selectedFinca();
    if (!finca || finca.mapa_latitud == null || finca.mapa_logitud == null) return '#';
    return `https://www.google.com/maps/search/?api=1&query=${Number(finca.mapa_latitud)},${Number(finca.mapa_logitud)}`;
  });

  readonly whatsappShareUrl = computed<string>(() => {
    const finca = this.selectedFinca();
    if (!finca || finca.mapa_latitud == null || finca.mapa_logitud == null) return '#';
    const lat = Number(finca.mapa_latitud);
    const lng = Number(finca.mapa_logitud);
    const nombre = (finca.nombre_finca || 'Finca').trim();
    const tamano = finca.tamano ? `${finca.tamano} Hectáreas` : '';
    const estado = finca.estado ? `[${finca.estado}]` : '';

    const googleMapsUrl = `https://maps.google.com/?q=${lat},${lng}+(${encodeURIComponent(nombre)})`;

    let mensaje = `🌱 *Agro 1.0 - Ubicación de Finca*\n\n`;
    mensaje += `🏡 *Nombre de Finca:* ${nombre} ${estado}\n`;
    if (tamano) mensaje += `📐 *Superficie:* ${tamano}\n`;
    mensaje += `📍 *Coordenadas GPS:* ${lat}, ${lng}\n\n`;
    mensaje += `🗺️ *Ver Mapa:* ${googleMapsUrl}`;

    return `https://api.whatsapp.com/send?text=${encodeURIComponent(mensaje)}`;
  });

  busquedaLugar = signal('');

  async buscarLugarEnMapa(): Promise<void> {
    const queryStr = this.busquedaLugar().trim();
    if (!queryStr) return;

    this.loading.set(true);
    this.mensajeError.set('');
    this.mensajeExito.set('');

    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(queryStr)}&limit=1`;
      const response = await fetch(url, {
        headers: {
          'Accept-Language': 'es'
        }
      });

      if (!response.ok) throw new Error('Error al buscar el lugar');

      const results = await response.json();
      if (!results || results.length === 0) {
        this.mensajeError.set(`No se encontraron resultados para "${queryStr}". Intente con un nombre o poblado más específico.`);
        return;
      }

      const item = results[0];
      const lat = Number(parseFloat(item.lat).toFixed(6));
      const lng = Number(parseFloat(item.lon).toFixed(6));

      const finca = this.selectedFinca();
      if (finca) {
        finca.mapa_latitud = lat;
        finca.mapa_logitud = lng;
        this.selectedFinca.set({ ...finca });
      }

      if (this.mapaLeaflet && this.markerLeaflet) {
        this.mapaLeaflet.setView([lat, lng], 16);
        this.markerLeaflet.setLatLng([lat, lng]);
        this.markerLeaflet.setPopupContent(`<b>${item.display_name}</b><br>Nuevas Coordenadas:<br>Lat: ${lat}, Lng: ${lng}`).openPopup();
      }

      this.mensajeExito.set(`📍 Lugar encontrado: "${item.display_name}". Se fijó el punto en (${lat}, ${lng}). Presiona "💾 Guardar Coordenadas" para confirmar.`);
    } catch (error: any) {
      this.mensajeError.set('Error al comunicarse con el servicio de búsqueda geográfica.');
    } finally {
      this.loading.set(false);
    }
  }

  private mapaLeaflet: any = null;
  private markerLeaflet: any = null;

  cambiarTabDetalle(tab: 'editar' | 'mapa'): void {
    this.activeDetailTab.set(tab);
    if (tab === 'mapa') {
      this.inicializarMapaLeaflet();
    }
  }

  inicializarMapaLeaflet(): void {
    setTimeout(() => {
      const finca = this.selectedFinca();
      const mapElement = document.getElementById('finca-interactive-map');
      if (!mapElement || typeof L === 'undefined') return;

      if (this.mapaLeaflet) {
        this.mapaLeaflet.remove();
        this.mapaLeaflet = null;
      }

      const lat = finca?.mapa_latitud != null ? Number(finca.mapa_latitud) : 7.945;
      const lng = finca?.mapa_logitud != null ? Number(finca.mapa_logitud) : -80.412;

      // Capa Satelital Híbrida (Google Satellite + Nombres de Calles)
      const mapaSatelitalGoogle = L.tileLayer('https://{s}.google.com/vt/lyrs=s,h&x={x}&y={y}&z={z}', {
        maxZoom: 20,
        subdomains: ['mt0', 'mt1', 'mt2', 'mt3'],
        attribution: 'Imágenes Satelitales &copy; Google Maps'
      });

      // Capa Satelital Alta Resolución (Esri World Imagery)
      const mapaSatelitalEsri = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
        maxZoom: 19,
        attribution: 'Satelital &copy; Esri &mdash; i-cubed, USDA, USGS'
      });

      // Capa Estándar de Calles (OpenStreetMap)
      const mapaCalles = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '© OpenStreetMap'
      });

      // Inicializar Mapa con Vista Satelital por Defecto
      this.mapaLeaflet = L.map('finca-interactive-map', {
        center: [lat, lng],
        zoom: 16,
        layers: [mapaSatelitalGoogle]
      });

      // Añadir selector interactivo de capas en la esquina superior derecha
      const baseMaps = {
        "🛰️ Vista Satelital (Google)": mapaSatelitalGoogle,
        "🌍 Vista Satelital (Esri)": mapaSatelitalEsri,
        "🗺️ Vista Mapa de Calles": mapaCalles
      };

      L.control.layers(baseMaps).addTo(this.mapaLeaflet);

      const markerIcon = L.icon({
        iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
        iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
        shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
        iconSize: [25, 41],
        iconAnchor: [12, 41],
        popupAnchor: [1, -34],
        shadowSize: [41, 41]
      });

      this.markerLeaflet = L.marker([lat, lng], {
        draggable: this.puedeEditarOFormulario(),
        icon: markerIcon
      }).addTo(this.mapaLeaflet);

      const nombre = finca?.nombre_finca || 'Finca';
      this.markerLeaflet.bindPopup(`<b>${nombre}</b><br>Haz clic en el mapa o arrastra el marcador para fijar una nueva posición.`).openPopup();

      this.markerLeaflet.on('dragend', (e: any) => {
        const coords = e.target.getLatLng();
        this.actualizarPosicionDesdeMapa(coords.lat, coords.lng);
      });

      // Polígono (área) guardado de la finca
      this.modoDibujo.set('ninguno');
      this.puntosPoligono.set(this.leerPoligono(finca?.ubicacion_mapa));
      this.renderPoligono();
      this.capaPotreros = L.layerGroup().addTo(this.mapaLeaflet);
      this.cargarPotrerosMapa(finca?.id_finca);
      if (this.capaPoligono && (finca?.mapa_latitud == null || finca?.mapa_logitud == null)) {
        this.mapaLeaflet.fitBounds(this.capaPoligono.getBounds(), { padding: [30, 30] });
      }

      if (this.puedeEditarOFormulario()) {
        this.mapaLeaflet.on('click', (e: any) => {
          // Mientras se dibuja, cada clic agrega un vértice del área
          if (this.modoDibujo() === 'dibujando') {
            this.agregarVertice(e.latlng.lat, e.latlng.lng);
            return;
          }
          if (this.modoDibujo() === 'editando') return;
          const newLat = e.latlng.lat;
          const newLng = e.latlng.lng;
          this.markerLeaflet.setLatLng([newLat, newLng]);
          this.actualizarPosicionDesdeMapa(newLat, newLng);
        });
      }

      setTimeout(() => {
        if (this.mapaLeaflet) this.mapaLeaflet.invalidateSize();
      }, 200);
    }, 150);
  }

  // =========================================================
  // POLÍGONO (ÁREA) DE LA FINCA
  // Se guarda en fincas.ubicacion_mapa como GeoJSON Polygon
  // ({ type: 'Polygon', coordinates: [[[lng, lat], ...]] }).
  // Internamente los puntos se manejan como [lat, lng].
  // =========================================================
  modoDibujo = signal<'ninguno' | 'dibujando' | 'editando'>('ninguno');
  puntosPoligono = signal<[number, number][]>([]);
  private capaPoligono: L.Polygon | null = null;
  private capaTrazo: L.Polyline | null = null;
  private verticesPoligono: L.Marker[] = [];
  /** Copia de los puntos antes de dibujar/editar, para poder cancelar. */
  private puntosRespaldo: [number, number][] = [];

  areaPoligonoM2 = computed(() => this.calcularAreaM2(this.puntosPoligono()));
  areaPoligonoHa = computed(() => Math.round(this.areaPoligonoM2() / 100) / 100);
  tienePoligono = computed(() => this.puntosPoligono().length >= 3 && this.modoDibujo() !== 'dibujando');

  /** Convierte lo guardado en BD (GeoJSON Polygon, Feature o string) a [lat, lng][]. */
  private leerPoligono(valor: any): [number, number][] {
    let geo = valor;
    if (!geo) return [];
    if (typeof geo === 'string') {
      try { geo = JSON.parse(geo); } catch { return []; }
    }
    if (geo?.type === 'Feature') geo = geo.geometry;
    const anillo = geo?.type === 'Polygon' && Array.isArray(geo.coordinates) ? geo.coordinates[0] : null;
    if (!Array.isArray(anillo)) return [];
    const puntos = anillo
      .filter((p: any) => Array.isArray(p) && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])))
      .map((p: any) => [Number(p[1]), Number(p[0])] as [number, number]);
    // Quitar el punto de cierre (igual al primero)
    if (puntos.length > 1) {
      const a = puntos[0], b = puntos[puntos.length - 1];
      if (a[0] === b[0] && a[1] === b[1]) puntos.pop();
    }
    return puntos.length >= 3 ? puntos : [];
  }

  private aGeoJSON(puntos: [number, number][]): any {
    if (puntos.length < 3) return null;
    const anillo = puntos.map(([lat, lng]) => [Number(lng.toFixed(7)), Number(lat.toFixed(7))]);
    anillo.push([...anillo[0]]);
    return { type: 'Polygon', coordinates: [anillo] };
  }

  /** Área geodésica en m² (misma fórmula que Leaflet.draw). */
  private calcularAreaM2(puntos: [number, number][]): number {
    if (puntos.length < 3) return 0;
    const R = 6378137;
    const rad = Math.PI / 180;
    let area = 0;
    for (let i = 0; i < puntos.length; i++) {
      const p1 = puntos[i];
      const p2 = puntos[(i + 1) % puntos.length];
      area += (p2[1] - p1[1]) * rad * (2 + Math.sin(p1[0] * rad) + Math.sin(p2[0] * rad));
    }
    return Math.abs((area * R * R) / 2);
  }

  /** Redibuja polígono / trazo / vértices según el modo actual. */
  private renderPoligono(): void {
    const mapa = this.mapaLeaflet as L.Map | null;
    this.capaPoligono?.remove();
    this.capaTrazo?.remove();
    this.verticesPoligono.forEach(v => v.remove());
    this.capaPoligono = null;
    this.capaTrazo = null;
    this.verticesPoligono = [];
    if (!mapa) return;

    const puntos = this.puntosPoligono();
    const modo = this.modoDibujo();
    const estilo: L.PolylineOptions = { color: '#14b8a6', weight: 3, fillColor: '#14b8a6', fillOpacity: 0.22 };

    if (puntos.length >= 3) {
      this.capaPoligono = L.polygon(puntos, modo === 'dibujando' ? { ...estilo, fillOpacity: 0.12, dashArray: '6 6' } : estilo).addTo(mapa);
      if (modo === 'ninguno') {
        this.capaPoligono.bindTooltip(`Área: ${this.areaPoligonoHa()} ha`, { sticky: true });
      }
    } else if (puntos.length === 2) {
      this.capaTrazo = L.polyline(puntos, { ...estilo, dashArray: '6 6' }).addTo(mapa);
    }

    if (modo === 'ninguno') return;

    puntos.forEach((p, i) => {
      const esPrimero = i === 0 && modo === 'dibujando' && puntos.length >= 3;
      const vertice = L.marker(p, {
        draggable: modo === 'editando',
        icon: L.divIcon({
          className: 'poly-vertex' + (esPrimero ? ' poly-vertex-first' : ''),
          iconSize: esPrimero ? [18, 18] : [14, 14]
        }),
        title: esPrimero ? 'Clic aquí para cerrar el área' : (modo === 'editando' ? 'Arrastra para mover · clic derecho para quitar' : '')
      }).addTo(mapa);

      if (esPrimero) {
        vertice.on('click', () => this.terminarDibujo());
      }
      if (modo === 'editando') {
        vertice.on('drag', (ev: any) => {
          const ll = ev.target.getLatLng();
          const copia = [...this.puntosPoligono()];
          copia[i] = [ll.lat, ll.lng];
          this.capaPoligono?.setLatLngs(copia);
        });
        vertice.on('dragend', (ev: any) => {
          const ll = ev.target.getLatLng();
          const copia = [...this.puntosPoligono()];
          copia[i] = [ll.lat, ll.lng];
          this.puntosPoligono.set(copia);
        });
        vertice.on('contextmenu', () => {
          const actuales = this.puntosPoligono();
          if (actuales.length <= 3) {
            this.mensajeError.set('El área necesita al menos 3 puntos.');
            return;
          }
          this.puntosPoligono.set(actuales.filter((_, idx) => idx !== i));
          this.renderPoligono();
        });
      }
      this.verticesPoligono.push(vertice);
    });
  }

  iniciarDibujo(): void {
    if (!this.mapaLeaflet || !this.puedeEditarOFormulario()) return;
    this.puntosRespaldo = [...this.puntosPoligono()];
    this.puntosPoligono.set([]);
    this.modoDibujo.set('dibujando');
    this.mapaLeaflet.doubleClickZoom.disable();
    this.markerLeaflet?.closePopup();
    this.mensajeError.set('');
    this.mensajeExito.set('✏️ Haz clic en el mapa para marcar cada esquina del área. Para cerrar, haz clic en el primer punto o presiona "Terminar".');
    this.renderPoligono();
  }

  private agregarVertice(lat: number, lng: number): void {
    this.puntosPoligono.set([...this.puntosPoligono(), [lat, lng]]);
    this.renderPoligono();
  }

  deshacerPunto(): void {
    const pts = this.puntosPoligono();
    if (pts.length === 0) return;
    this.puntosPoligono.set(pts.slice(0, -1));
    this.renderPoligono();
  }

  terminarDibujo(): void {
    if (this.puntosPoligono().length < 3) {
      this.mensajeError.set('Marca al menos 3 puntos para formar el área.');
      return;
    }
    this.modoDibujo.set('ninguno');
    this.mapaLeaflet?.doubleClickZoom.enable();
    this.aplicarPoligonoEnFinca();
    this.renderPoligono();
  }

  editarPoligono(): void {
    if (!this.tienePoligono()) return;
    this.puntosRespaldo = [...this.puntosPoligono()];
    this.modoDibujo.set('editando');
    this.mensajeError.set('');
    this.mensajeExito.set('✏️ Arrastra los puntos para ajustar el área. Clic derecho sobre un punto para quitarlo.');
    this.renderPoligono();
  }

  finalizarEdicion(): void {
    this.modoDibujo.set('ninguno');
    this.aplicarPoligonoEnFinca();
    this.renderPoligono();
  }

  cancelarDibujo(): void {
    this.puntosPoligono.set(this.puntosRespaldo);
    this.modoDibujo.set('ninguno');
    this.mapaLeaflet?.doubleClickZoom.enable();
    this.mensajeExito.set('');
    this.renderPoligono();
  }

  async borrarPoligono(): Promise<void> {
    if (!await confirmar('¿Quitar el área dibujada de esta finca?')) return;
    const finca = this.selectedFinca();
    this.puntosPoligono.set([]);
    this.modoDibujo.set('ninguno');
    if (finca) {
      finca.ubicacion_mapa = null;
      this.selectedFinca.set({ ...finca });
    }
    this.renderPoligono();
    this.mensajeExito.set('Área quitada. Presiona "💾 Guardar Ubicación y Área" para confirmar.');
  }

  /** Proyección del contorno de la finca a un SVG de 280x160; null si no hay área. */
  private proyeccionSilueta(finca: any): { pts: [number, number][]; a: (lat: number, lng: number) => [number, number] } | null {
    const pts = this.leerPoligono(finca?.ubicacion_mapa);
    if (pts.length < 3) return null;
    const latMedia = pts.reduce((s, p) => s + p[0], 0) / pts.length;
    const k = Math.cos(latMedia * Math.PI / 180);
    const xy = pts.map(([lat, lng]) => [lng * k, -lat]);
    const xs = xy.map(p => p[0]), ys = xy.map(p => p[1]);
    const minX = Math.min(...xs), minY = Math.min(...ys);
    const w = (Math.max(...xs) - minX) || 1e-9, h = (Math.max(...ys) - minY) || 1e-9;
    const esc = Math.min(260 / w, 140 / h);
    const offX = (280 - w * esc) / 2, offY = (160 - h * esc) / 2;
    const a = (lat: number, lng: number): [number, number] =>
      [offX + (lng * k - minX) * esc, offY + (-lat - minY) * esc];
    return { pts, a };
  }

  /** Puntos SVG (viewBox 280x160) del contorno de la finca, o '' si no hay área. */
  siluetaFinca(finca: any): string {
    const pr = this.proyeccionSilueta(finca);
    if (!pr) return '';
    return pr.pts.map(([lat, lng]) => pr.a(lat, lng).map(n => n.toFixed(1)).join(',')).join(' ');
  }

  /** Posición del punto de la finca dentro del SVG del contorno (si cae en el dibujo). */
  puntoEnSilueta(finca: any): [number, number] | null {
    const lat = Number(finca?.mapa_latitud), lng = Number(finca?.mapa_logitud);
    if (finca?.mapa_latitud == null || finca?.mapa_logitud == null || !isFinite(lat) || !isFinite(lng)) return null;
    const pr = this.proyeccionSilueta(finca);
    if (!pr) return null;
    const [x, y] = pr.a(lat, lng);
    return x >= 0 && x <= 280 && y >= 0 && y <= 160 ? [x, y] : null;
  }

  /** Corregimiento, distrito, provincia y país en una línea. */
  direccionFinca(finca: any): string {
    const pais = this.paises().find((p: any) => p.codigo_iso2 === finca?.id_pais)?.nombre;
    return [finca?.id_corregimiento, finca?.id_distrito, finca?.id_privincia, pais]
      .map(v => (v ?? '').toString().trim()).filter(Boolean).join(', ');
  }

  /** Cuántos de los 5 datos legales tiene la finca (número, título, tomo, folio, estado). */
  datosLegalesCompletos(finca: any): number {
    const t = (v: any) => (v ?? '').toString().trim() !== '';
    return [t(finca?.no_finca), t(finca?.titulo_finca), t(finca?.tomo), t(finca?.folio), finca?.estado_legal != null]
      .filter(Boolean).length;
  }

  /** Porcentaje útil (0-100) para la barra de Terreno y Geo. */
  porcentajeUtil(finca: any): number {
    const v = Number(finca?.distribcion_geografia);
    if (!isFinite(v)) return 0;
    return Math.round(Math.min(100, Math.max(0, v)));
  }

  /** Copia el área del polígono del mapa (m²) a «Área del terreno». */
  usarAreaMapaEnTerreno(finca: any): void {
    const m2 = Math.round(this.calcularAreaM2(this.leerPoligono(finca?.ubicacion_mapa)));
    if (!finca || !m2) return;
    finca.area_terreno = m2;
    this.mensajeError.set('');
    this.mensajeExito.set(`📐 Área del terreno ajustada a ${m2.toLocaleString('es')} m² según el mapa. Presione "💾 Guardar Cambios de la Finca" para guardarla.`);
  }

  /** Hectáreas del área dibujada en el mapa (0 si no hay área). */
  areaMapaHa(finca: any): number {
    let m2 = this.calcularAreaM2(this.leerPoligono(finca?.ubicacion_mapa));
    if (!m2 && finca?.area_terreno) m2 = Number(finca.area_terreno) || 0;
    return Math.round(m2 / 100) / 100;
  }

  /** Pone en «Tamaño» las hectáreas del área del mapa (se guarda con «Guardar Cambios»). */
  recalcularTamanoMapa(finca: any): void {
    const ha = this.areaMapaHa(finca);
    if (!finca || !ha) return;
    finca.tamano = ha;
    this.mensajeError.set('');
    this.mensajeExito.set(`📐 Tamaño ajustado a ${ha} ha según el mapa. Presione "💾 Guardar Cambios de la Finca" para guardarlo.`);
  }

  centrarEnPoligono(): void {
    if (this.capaPoligono && this.mapaLeaflet) {
      this.mapaLeaflet.fitBounds(this.capaPoligono.getBounds(), { padding: [30, 30] });
    }
  }

  /** Copia el polígono a la finca en edición (se guarda al presionar Guardar). */
  private aplicarPoligonoEnFinca(): void {
    const finca = this.selectedFinca();
    if (!finca) return;
    const puntos = this.puntosPoligono();
    finca.ubicacion_mapa = this.aGeoJSON(puntos);
    finca.area_terreno = Math.round(this.areaPoligonoM2());

    // Si la finca no tenía punto de ubicación, se usa el centro del área
    if ((finca.mapa_latitud == null || finca.mapa_logitud == null) && puntos.length >= 3) {
      const centro = L.polygon(puntos).getBounds().getCenter();
      finca.mapa_latitud = Number(centro.lat.toFixed(6));
      finca.mapa_logitud = Number(centro.lng.toFixed(6));
      this.markerLeaflet?.setLatLng(centro);
    }
    this.selectedFinca.set({ ...finca });
    this.mensajeError.set('');
    this.mensajeExito.set(`📐 Área de ${this.areaPoligonoHa()} ha (${Math.round(this.areaPoligonoM2()).toLocaleString('es')} m²). Presiona "💾 Guardar Ubicación y Área" para guardarla.`);
  }

  private actualizarPosicionDesdeMapa(lat: number, lng: number): void {
    const finca = this.selectedFinca();
    if (!finca) return;

    const latFixed = Number(lat.toFixed(6));
    const lngFixed = Number(lng.toFixed(6));

    finca.mapa_latitud = latFixed;
    finca.mapa_logitud = lngFixed;
    this.selectedFinca.set({ ...finca });

    if (this.markerLeaflet) {
      this.markerLeaflet.setPopupContent(`<b>${finca.nombre_finca || 'Finca'}</b><br>Nuevas Coordenadas:<br>Lat: ${latFixed}, Lng: ${lngFixed}`).openPopup();
    }

    this.mensajeExito.set(`📍 Nueva ubicación seleccionada: Lat ${latFixed}, Lng ${lngFixed}. Presiona "💾 Guardar Coordenadas" para confirmar.`);
  }

  obtenerUbicacionGPS(): void {
    if ('geolocation' in navigator) {
      this.loading.set(true);
      this.mensajeError.set('');
      this.mensajeExito.set('');

      navigator.geolocation.getCurrentPosition(
        (position) => {
          const finca = this.selectedFinca();
          if (finca) {
            const lat = Number(position.coords.latitude.toFixed(6));
            const lng = Number(position.coords.longitude.toFixed(6));
            finca.mapa_latitud = lat;
            finca.mapa_logitud = lng;
            this.selectedFinca.set({ ...finca });
            if (this.mapaLeaflet && this.markerLeaflet) {
              this.mapaLeaflet.setView([lat, lng], 15);
              this.markerLeaflet.setLatLng([lat, lng]);
            }
            this.mensajeExito.set(`Ubicación GPS capturada: (${lat}, ${lng}). Recuerda hacer clic en "💾 Guardar Coordenadas" para actualizar en la BD.`);
          }
          this.loading.set(false);
        },
        (error) => {
          this.mensajeError.set('No se pudo obtener la ubicación GPS desde su navegador.');
          this.loading.set(false);
        },
        { enableHighAccuracy: true }
      );
    } else {
      this.mensajeError.set('La geolocalización no está soportada por su navegador.');
    }
  }

  detectandoDivisionPolitica = signal(false);

  async detectarDivisionPolitica(): Promise<void> {
    const finca = this.selectedFinca();
    if (!finca || finca.mapa_latitud == null || finca.mapa_logitud == null) {
      this.mensajeError.set('Primero fija las coordenadas (Latitud/Longitud) para poder detectar la división política.');
      return;
    }

    this.detectandoDivisionPolitica.set(true);
    this.mensajeError.set('');
    this.mensajeExito.set('');

    try {
      const url = `${this.apiBaseUrl}/geocodificacion/reverse?lat=${finca.mapa_latitud}&lng=${finca.mapa_logitud}`;
      const response = await fetch(url, { headers: this.getAuthHeaders() });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || 'No se pudo detectar la división política para ese punto.');
      }

      const paisCoincidente = data.pais_codigo
        ? this.paises().find(p => p.codigo_iso2 === data.pais_codigo)
        : null;

      if (paisCoincidente) finca.id_pais = paisCoincidente.codigo_iso2;
      if (data.provincia) finca.id_privincia = data.provincia;
      if (data.distrito) finca.id_distrito = data.distrito;
      if (data.corregimiento) finca.id_corregimiento = data.corregimiento;
      this.selectedFinca.set({ ...finca });

      this.mensajeExito.set(data.corregimiento
        ? '📍 División política detectada. Revisa los campos y presiona "💾 Guardar Cambios" para confirmar.'
        : '📍 País, provincia y distrito detectados. El corregimiento no vino en el mapa: escríbalo y presione "💾 Guardar Cambios".');
    } catch (error: any) {
      this.mensajeError.set(error.message || 'No se pudo detectar la división política para ese punto.');
    } finally {
      this.detectandoDivisionPolitica.set(false);
    }
  }

  modoFormulario = signal<'crear' | 'editar' | null>(null);
  fincas = signal<Finca[]>([]);
  filterText = signal('');
  sortColumn = signal<string>('id_finca');
  sortDirection = signal<'asc' | 'desc'>('desc');

  toggleSort(columnKey: string): void {
    if (this.sortColumn() === columnKey) {
      this.sortDirection.set(this.sortDirection() === 'asc' ? 'desc' : 'asc');
    } else {
      this.sortColumn.set(columnKey);
      this.sortDirection.set('asc');
    }
  }

  filteredFincas = computed(() => {
    const term = this.filterText().toLowerCase().trim();
    const list = [...this.fincas()];
    const col = this.sortColumn();
    const dir = this.sortDirection();

    const estadoFiltro = this.filtroEstado();
    let result = estadoFiltro
      ? list.filter(f => this.normalizarTexto(f.estado || 'En producción') === estadoFiltro)
      : list;
    if (term) {
      result = result.filter(f =>
        (f.nombre_finca && f.nombre_finca.toLowerCase().includes(term)) ||
        (f.nombre_propietario && f.nombre_propietario.toLowerCase().includes(term)) ||
        (f.estado && f.estado.toLowerCase().includes(term)) ||
        (f.nombre_estado_legal && f.nombre_estado_legal.toLowerCase().includes(term)) ||
        (f.nombre_tipo_terreno && f.nombre_tipo_terreno.toLowerCase().includes(term)) ||
        (f.nombre_tipo_suelo && f.nombre_tipo_suelo.toLowerCase().includes(term)) ||
        (f.nombre_tipo_geografia && f.nombre_tipo_geografia.toLowerCase().includes(term)) ||
        (f.tamano != null && String(f.tamano).toLowerCase().includes(term)) ||
        (f.no_finca && f.no_finca.toLowerCase().includes(term)) ||
        (f.titulo_finca && f.titulo_finca.toLowerCase().includes(term)) ||
        (f.clima && f.clima.toLowerCase().includes(term))
      );
    }

    return result.sort((a: any, b: any) => {
      let valA = a[col];
      let valB = b[col];

      if (valA === undefined || valA === null) valA = '';
      if (valB === undefined || valB === null) valB = '';

      if (typeof valA === 'number' && typeof valB === 'number') {
        return dir === 'asc' ? valA - valB : valB - valA;
      }

      const strA = String(valA).toLowerCase();
      const strB = String(valB).toLowerCase();

      if (strA < strB) return dir === 'asc' ? -1 : 1;
      if (strA > strB) return dir === 'asc' ? 1 : -1;
      return 0;
    });
  });

  // ---------- Filtro por estado (píldoras) y KPIs ----------
  /** Clave normalizada del estado seleccionado en las píldoras ('' = Todos). */
  filtroEstado = signal('');

  normalizarTexto(v: string | null | undefined): string {
    return (v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  }

  /** Estados presentes en las fincas, para las píldoras de filtro. */
  estadosDisponibles = computed(() => {
    const mapa = new Map<string, string>();
    for (const f of this.fincas()) {
      const etiqueta = f.estado || 'En producción';
      const clave = this.normalizarTexto(etiqueta);
      if (!mapa.has(clave)) mapa.set(clave, this.capitalizar(etiqueta));
    }
    return [...mapa.entries()].map(([clave, etiqueta]) => ({ clave, etiqueta }));
  });

  private capitalizar(texto: string): string {
    return texto.split(' ').map(p => p ? p.charAt(0).toUpperCase() + p.slice(1) : p).join(' ');
  }

  kpiTotal = computed(() => this.fincas().length);
  kpiSuperficie = computed(() => {
    const total = this.fincas().reduce((s, f) => s + (Number(f.tamano) || 0), 0);
    return Math.round(total * 10) / 10;
  });
  kpiEnProduccion = computed(() =>
    this.fincas().filter(f => this.normalizarTexto(f.estado || 'En producción').includes('produccion')).length
  );
  kpiEnAtencion = computed(() =>
    this.fincas().filter(f => /litigio|disputa/.test(this.normalizarTexto(f.nombre_estado_legal))).length
  );

  claseEstado(estado: string | null | undefined): string {
    const e = this.normalizarTexto(estado || 'En producción');
    if (e.includes('produccion')) return 'b-emerald';
    if (e.includes('alquiler')) return 'b-sky';
    if (e.includes('descanso')) return 'b-amber';
    return 'b-slate';
  }

  claseEstadoLegal(nombre: string | null | undefined): string {
    const e = this.normalizarTexto(nombre);
    if (/litigio|disputa/.test(e)) return 'b-amber';
    if (e.includes('titulo')) return 'b-indigo';
    if (e.includes('posesori')) return 'b-purple';
    return 'b-slate';
  }

  etiquetaEstado(estado: string | null | undefined): string {
    return this.capitalizar(estado || 'En producción');
  }

  verEnMapa(finca: Finca): void {
    this.seleccionarFinca(finca);
    this.cambiarTabDetalle('mapa');
  }

  selectedFinca = signal<Finca | null>(null);
  activeDetailTab = signal<'editar' | 'mapa'>('editar');
  
  // Sub-tabs para dividir los campos del formulario de edición/detalle/creación
  activeFormSubTab = signal<'general' | 'geografia' | 'ubicacion' | 'fenomenos' | 'legal' | 'produccion' | 'pastos'>('general');

  loading = signal(false);
  mensajeError = signal('');
  mensajeExito = signal('');

  // Usuario actual cargado de sesión
  currentUser = signal<any | null>(null);

  // Determinar si el usuario es Admin o Superadmin
  esAdminOSuper = computed(() => {
    const user = this.currentUser();
    if (!user) return false;
    const superadminEmail = 'superadmin@agro.com';
    const roleValues = [
      user.rol,
      user.rolCodigo,
      user.codigo_rol,
      user.codigo
    ].map(r => String(r || '').trim().toLowerCase());

    return user.email === superadminEmail || roleValues.some(r => ['adm', 'admin', 'sec', 'secretaria', 'superadmin'].includes(r));
  });

  // Determinar si el usuario logueado tiene el rol de Asociado ('aso')
  esAsociado = computed(() => {
    const user = this.currentUser();
    if (!user) return false;

    const roleValues = [
      user.rol,
      user.rolCodigo,
      user.codigo_rol,
      user.codigo
    ].map(r => String(r || '').trim().toLowerCase());

    return roleValues.some(r => r === 'aso' || r === 'asociado');
  });

  // Verificar si su rol tiene asignado el permiso 'crear' en la matriz para /mis-fincas
  puedeCrearFinca = computed(() => {
    if (this.esAdminOSuper()) return true;
    if (!this.esAsociado()) return false;

    const permsMap = this.navService.permissions();
    const permsLoaded = Object.keys(permsMap).length > 0;
    if (!permsLoaded) return true;

    return this.navService.hasPermission('/mis-fincas', 'crear') || 
           this.navService.hasPermission('mis-fincas', 'crear') ||
           this.navService.hasPermission('/fincas', 'crear');
  });

  /** ¿La sesión es dueña de la finca? (para cambiar su foto desde la tabla) */
  esMiFinca(f: any): boolean {
    const u = this.currentUser();
    return !!u && (this.esAdminOSuper() || Number(f.id_propietario) === Number(u.idUsuario));
  }

  /** Dueño real de la finca (solo él decide si otros asociados la ven en el mapa). */
  esDuenoFinca(f: any): boolean {
    const u = this.currentUser();
    return !!u && (Number(f.id_propietario) === Number(u.idUsuario) || Number(f.id_propietario_legal) === Number(u.idUsuario));
  }

  readonly cambiandoVisible = signal<number | null>(null);

  /** Casilla «Visible en el mapa para otros asociados» (apagada por defecto; al encenderla se pide confirmar). */
  async cambiarVisibleMapa(f: any, visible: boolean, casilla: HTMLInputElement): Promise<void> {
    casilla.checked = !!f.visible_mapa; // no cambia hasta que el servidor lo confirme
    if (visible && !await confirmar(
      'Los asociados de su capítulo verán esta finca en el «Mapa de fincas»: su nombre, ubicación y contorno, tamaño, estado, ' +
      'producciones, el nombre del dueño y su WhatsApp (si lo marcó en su perfil).\n\n' +
      'No verán sus datos legales (tomo, folio, título), sus notas, su correo ni sus reses. Puede ocultarla cuando quiera.',
      { titulo: 'Mostrar finca en el mapa', aceptar: 'Sí, mostrarla' })) return;
    this.cambiandoVisible.set(f.id_finca);
    try {
      const res = await fetch(`${this.apiBaseUrl}/fincas/${f.id_finca}/visible-mapa`, {
        method: 'PATCH', headers: this.getAuthHeaders(), body: JSON.stringify({ visible })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.message || 'No se pudo cambiar.');
      this.fincas.update(lista => lista.map(x => (x.id_finca === f.id_finca ? { ...x, visible_mapa: data.visible_mapa } : x)));
      avisar(data.message, 'exito');
    } catch (e: any) {
      avisar(e.message || 'Error de conexión.', 'error');
    } finally {
      this.cambiandoVisible.set(null);
    }
  }

  fotoFincaCambiada(f: any, mini: string | null): void {
    this.fincas.update(lista => lista.map(x => (x.id_finca === f.id_finca ? { ...x, foto_mini: mini } : x)));
  }

  // Determinar si puede editar la finca seleccionada
  puedeEditarSeleccionada = computed(() => {
    const user = this.currentUser();
    const finca = this.selectedFinca();
    if (!user || !finca) return false;

    if (this.esAdminOSuper()) return true;
    if (!this.esAsociado()) return false;
    
    const esSuFinca = Number(finca.id_propietario) === Number(user.idUsuario);
    if (!esSuFinca) return false;

    const permsMap = this.navService.permissions();
    const permsLoaded = Object.keys(permsMap).length > 0;
    if (!permsLoaded) return true;

    return this.navService.hasPermission('/mis-fincas', 'editar') || 
           this.navService.hasPermission('mis-fincas', 'editar') ||
           this.navService.hasPermission('/fincas', 'editar');
  });

  // Determinar si el formulario actual está habilitado para interactuar (Creación o Edición permitida)
  puedeEditarOFormulario = computed(() => {
    if (this.modoFormulario() === 'crear') return true;
    if (this.modoFormulario() === 'editar') return this.puedeEditarSeleccionada();
    return false;
  });

  getEmptyFinca(): Finca {
    return {
      id_finca: 0,
      id_propietario: this.currentUser()?.idUsuario || 0,
      nombre_finca: '',
      tamano: null as any,
      clima: 'Tropical Seco',
      estado: 'En producción',
      tipo_terreno: undefined,
      tipo_suelo: undefined,
      tipo_geografia: undefined,
      area_terreno: undefined,
      distribcion_geografia: undefined,
      id_pais: 'PA',
      id_privincia: undefined,
      id_distrito: undefined,
      id_corregimiento: undefined,
      mapa_latitud: undefined,
      mapa_logitud: undefined,
      no_finca: '',
      titulo_finca: '',
      tomo: '',
      folio: '',
      estado_legal: undefined,
      notas: '',
      id_tipo_produccion: null,
      id_producto: null
    };
  }

  abrirFormularioCreacion(): void {
    this.destruirMapa();
    this.modoFormulario.set('crear');
    this.selectedFinca.set(this.getEmptyFinca());
    this.activeDetailTab.set('editar');
    this.activeFormSubTab.set('general');
    this.subCategorias.set([]);
    this.enfocarNombreInput();
    this.mensajeError.set('');
    this.mensajeExito.set('');
  }

  /** Cierra el panel lateral (drawer) de creación/edición. */
  cerrarPanel(): void {
    this.destruirMapa();
    this.modoFormulario.set(null);
    this.selectedFinca.set(null);
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.modoFormulario()) this.cerrarPanel();
  }

  private destruirMapa(): void {
    if (this.mapaLeaflet) {
      this.mapaLeaflet.remove();
      this.mapaLeaflet = null;
      this.markerLeaflet = null;
    }
    this.capaPoligono = null;
    this.capaTrazo = null;
    this.verticesPoligono = [];
    this.modoDibujo.set('ninguno');
  }

  tiposTerreno = signal<{ id: number; nombre: string; descripcion?: string }[]>([]);
  tiposSuelo = signal<{ id: number; nombre: string; descripcion?: string }[]>([]);
  tiposGeografia = signal<{ id: number; nombre: string; descripcion?: string }[]>([]);
  tiposEstadoLegal = signal<{ id: number; nombre: string; descripcion?: string }[]>([]);
  paises = signal<{ id: number; nombre: string; codigo_iso2: string; codigo_iso3: string }[]>([]);
  tiposProduccion = signal<{ id_tipo: number; nombre: string; descripcion?: string }[]>([]);
  subCategorias = signal<{ id: number; nombre: string; codigo?: string }[]>([]);
  loadingSubCategorias = signal(false);

  ngOnInit(): void {
    this.cargarUsuarioSesion();
    this.navService.loadNavigation();
    this.cargarFincas();
    this.cargarTiposTerreno();
    this.cargarTiposSuelo();
    this.cargarTiposGeografia();
    this.cargarTiposEstadoLegal();
    this.cargarPaises();
    this.cargarTiposProduccion();
  }

  // "Tipo de Producción" sale del catálogo real de Productos (categorías hijas de "Productos"),
  // no del catálogo independiente tipo_produccion (obsoleto). Usa el endpoint de referencia
  // (sin el permiso "ver" de Productos) para que cualquier rol que edite fincas pueda listarlas.
  async cargarTiposProduccion(): Promise<void> {
    try {
      const res = await fetch(`${this.apiBaseUrl}/categorias-producto/referencia`, {
        headers: this.getAuthHeaders()
      });
      if (res.ok) {
        const data: { id: number; nombre: string }[] = await res.json();
        const categorias = Array.isArray(data) ? data : [];
        this.tiposProduccion.set(categorias.map(c => ({ id_tipo: c.id, nombre: c.nombre })));
      }
    } catch (e) {
      console.error('Error al cargar tipos de producción:', e);
    }
  }

  // "Sub Categoria": el producto específico (catalogo_productos) dentro de la categoría
  // elegida como "Tipo de Producción". Se recarga cada vez que esa categoría cambia.
  async cargarSubCategorias(categoriaId: number | null): Promise<void> {
    if (!categoriaId) {
      this.subCategorias.set([]);
      return;
    }
    this.loadingSubCategorias.set(true);
    try {
      const res = await fetch(`${this.apiBaseUrl}/catalogo-productos/referencia?categoria_id=${categoriaId}`, {
        headers: this.getAuthHeaders()
      });
      if (res.ok) {
        const data = await res.json();
        this.subCategorias.set(Array.isArray(data) ? data : []);
      }
    } catch (e) {
      console.error('Error al cargar sub categorías:', e);
    } finally {
      this.loadingSubCategorias.set(false);
    }
  }

  async onTipoProduccionChange(id: number | null): Promise<void> {
    const finca = this.selectedFinca();
    if (!finca) return;
    finca.id_tipo_produccion = id;
    finca.id_producto = null;
    this.selectedFinca.set({ ...finca });
    await this.cargarSubCategorias(id);
  }

  async cargarTiposTerreno(): Promise<void> {
    try {
      const res = await fetch(`${this.apiBaseUrl}/tipo-terreno`, {
        headers: this.getAuthHeaders()
      });
      if (res.ok) {
        const data = await res.json();
        const list = Array.isArray(data) ? data.map(item => ({
          ...item,
          id: Number(item.id || item.id_tipo_terreno)
        })) : [];
        this.tiposTerreno.set(list);
      }
    } catch (e) {
      console.error('Error al cargar tipos de terreno:', e);
    }
  }

  async cargarTiposSuelo(): Promise<void> {
    try {
      const res = await fetch(`${this.apiBaseUrl}/tipo-suelos`, {
        headers: this.getAuthHeaders()
      });
      if (res.ok) {
        const data = await res.json();
        const list = Array.isArray(data) ? data.map(item => ({
          ...item,
          id: Number(item.id || item.id_tipo_suelo)
        })) : [];
        this.tiposSuelo.set(list);
      }
    } catch (e) {
      console.error('Error al cargar tipos de suelo:', e);
    }
  }

  async cargarTiposGeografia(): Promise<void> {
    try {
      const res = await fetch(`${this.apiBaseUrl}/tipo-geografia`, {
        headers: this.getAuthHeaders()
      });
      if (res.ok) {
        const data = await res.json();
        const list = Array.isArray(data) ? data.map(item => ({
          ...item,
          id: Number(item.id || item.id_tipo_geografia),
          nombre: item.nombre || item.descripcion || 'Sin nombre'
        })) : [];
        this.tiposGeografia.set(list);
      }
    } catch (e) {
      console.error('Error al cargar tipos de geografía:', e);
    }
  }

  async cargarTiposEstadoLegal(): Promise<void> {
    try {
      const res = await fetch(`${this.apiBaseUrl}/tipo-estado-legal`, {
        headers: this.getAuthHeaders()
      });
      if (res.ok) {
        const data = await res.json();
        const list = Array.isArray(data) ? data.map(item => ({
          ...item,
          id: Number(item.id || item.id_estado_legal),
          nombre: item.nombre || item.descripcion || 'Sin nombre'
        })) : [];
        this.tiposEstadoLegal.set(list);
      }
    } catch (e) {
      console.error('Error al cargar catálogo de estado legal:', e);
    }
  }

  async cargarPaises(): Promise<void> {
    try {
      const res = await fetch(`${this.apiBaseUrl}/paises`, {
        headers: this.getAuthHeaders()
      });
      if (res.ok) {
        const data = await res.json();
        this.paises.set(data);
      }
    } catch (e) {
      console.error('Error al cargar catálogo de países:', e);
    }
  }

  getTooltipNotas(finca: Finca): string {
    if (finca.notas && finca.notas.trim()) {
      return `📝 ${finca.notas.trim()}`;
    }
    return '';
  }

  private cargarUsuarioSesion(): void {
    const userStr = localStorage.getItem('agro_session_user');
    if (userStr) {
      try {
        this.currentUser.set(JSON.parse(userStr));
      } catch (e) {
        console.error('Error al parsear usuario de sesión:', e);
      }
    }
  }

  // =========================================================
  // POTREROS EN EL MAPA (solo lectura) Y MAPA MAXIMIZADO
  // =========================================================
  @ViewChild('cajaMapa') cajaMapaRef?: ElementRef<HTMLDivElement>;
  potrerosMapa = signal<{ nombre: string; hectareas: number; color: string; estado: string; puntos?: [number, number][] }[]>([]);

  /** Potreros dibujados dentro del contorno de la pestaña General (SVG 280x160). */
  potrerosSilueta = computed(() => {
    const pr = this.proyeccionSilueta(this.selectedFinca());
    if (!pr) return [];
    return this.potrerosMapa()
      .filter(p => (p.puntos?.length ?? 0) >= 3)
      .map(p => {
        const xy = p.puntos!.map(([lat, lng]) => pr.a(lat, lng));
        const cx = xy.reduce((s, q) => s + q[0], 0) / xy.length;
        const cy = xy.reduce((s, q) => s + q[1], 0) / xy.length;
        return {
          nombre: p.nombre, hectareas: p.hectareas, color: p.color, estado: p.estado,
          points: xy.map(q => q.map(n => n.toFixed(1)).join(',')).join(' '),
          cx, cy,
        };
      });
  });
  mapaMaximizado = signal(false);
  private capaPotreros: L.LayerGroup | null = null;

  /** Dibuja los potreros de la finca, cada uno con su color, dentro del área. */
  private async cargarPotrerosMapa(idFinca?: number | null): Promise<void> {
    this.potrerosMapa.set([]);
    if (!idFinca) return;
    try {
      const res = await fetch(`${this.apiBaseUrl}/manejo-hato/fincas/${idFinca}`, { headers: this.getAuthHeaders(), cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok || !Array.isArray(data?.potreros) || this.selectedFinca()?.id_finca !== idFinca) return;
      const capa = this.capaPotreros;
      capa?.clearLayers();
      const leyenda: { nombre: string; hectareas: number; color: string; estado: string; puntos?: [number, number][] }[] = [];
      data.potreros.forEach((p: any, i: number) => {
        const color = colorPotrero(p.color, i);
        const hectareas = Number(p.hectareas) || 0;
        const estado = estadoPotrero(p, Number(p.dias_descanso) || 0, data.potreros.length).corto;
        const puntos = leerPoligonoGeo(p.poligono);
        leyenda.push({ nombre: p.nombre, hectareas, color, estado, puntos });
        if (capa && puntos.length >= 3) {
          // No interactivo: los clics siguen moviendo el marcador o dibujando el área
          L.polygon(puntos, { color, weight: 3, fillColor: color, fillOpacity: 0.35, interactive: false })
            .bindTooltip(`${p.nombre} · ${hectareas} ha${estado ? " · " + estado : ""}`, { permanent: true, direction: 'center', className: 'mf-etiqueta-potrero' })
            .addTo(capa);
        }
      });
      this.potrerosMapa.set(leyenda);
    } catch { /* sin potreros */ }
  }

  /** Pantalla completa del navegador; si no existe (iPhone), se extiende con CSS. */
  async alternarMapaMaximizado(): Promise<void> {
    const caja = this.cajaMapaRef?.nativeElement;
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => {});
      return;
    }
    if (!this.mapaMaximizado() && caja?.requestFullscreen) {
      try {
        await caja.requestFullscreen();
        return;
      } catch { /* respaldo CSS */ }
    }
    this.fijarMapaMaximizado(!this.mapaMaximizado());
  }

  private fijarMapaMaximizado(valor: boolean): void {
    this.mapaMaximizado.set(valor);
    document.body.classList.toggle('pa-mapa-abierto', valor && !document.fullscreenElement);
    setTimeout(() => this.mapaLeaflet?.invalidateSize(), 80);
  }

  @HostListener('document:fullscreenchange')
  alCambiarPantallaCompletaMapa(): void {
    const caja = this.cajaMapaRef?.nativeElement;
    if (!caja) return;
    this.fijarMapaMaximizado(document.fullscreenElement === caja);
  }

  @HostListener('document:keydown.escape')
  alEscapeMapa(): void {
    if (this.mapaMaximizado() && !document.fullscreenElement) this.fijarMapaMaximizado(false);
  }

  private getAuthHeaders(): Record<string, string> {
    const token = localStorage.getItem('agro_session_token');
    return {
      'Content-Type': 'application/json',
      ...(token ? { 'Authorization': `Bearer ${token}` } : {})
    };
  }

  private normalizarFinca(finca: any): Finca {
    if (!finca) return finca;
    return {
      ...finca,
      id_finca: Number(finca.id_finca),
      id_propietario: Number(finca.id_propietario),
      tamano: finca.tamano != null ? Number(finca.tamano) : 0,
      tipo_terreno: (finca.tipo_terreno != null && finca.tipo_terreno !== '') ? Number(finca.tipo_terreno) : undefined,
      tipo_suelo: (finca.tipo_suelo != null && finca.tipo_suelo !== '') ? Number(finca.tipo_suelo) : undefined,
      tipo_geografia: (finca.tipo_geografia != null && finca.tipo_geografia !== '') ? Number(finca.tipo_geografia) : undefined,
      area_terreno: (finca.area_terreno != null && finca.area_terreno !== '') ? Number(finca.area_terreno) : undefined,
      id_privincia: finca.id_privincia || undefined,
      id_distrito: finca.id_distrito || undefined,
      id_corregimiento: (finca.id_corregimiento != null && String(finca.id_corregimiento).trim() !== '') ? String(finca.id_corregimiento).trim() : undefined,
      mapa_latitud: (finca.mapa_latitud != null && finca.mapa_latitud !== '') ? Number(finca.mapa_latitud) : undefined,
      mapa_logitud: (finca.mapa_logitud != null && finca.mapa_logitud !== '') ? Number(finca.mapa_logitud) : undefined,
      estado_legal: (finca.estado_legal != null && finca.estado_legal !== '') ? Number(finca.estado_legal) : undefined,
      id_propietario_legal: (finca.id_propietario_legal != null && finca.id_propietario_legal !== '') ? Number(finca.id_propietario_legal) : null,
      notas: finca.notas || '',
      id_tipo_produccion: (finca.id_tipo_produccion != null && finca.id_tipo_produccion !== '') ? Number(finca.id_tipo_produccion) : null,
      id_producto: (finca.id_producto != null && finca.id_producto !== '') ? Number(finca.id_producto) : null
    };
  }

  async cargarFincas(): Promise<void> {
    this.loading.set(true);
    this.mensajeError.set('');
    try {
      const response = await fetch(`${this.apiBaseUrl}/fincas`, {
        headers: this.getAuthHeaders()
      });

      if (!response.ok) {
        throw new Error('Error al cargar la lista de fincas');
      }

      const data = await response.json();
      const fincasNormalizadas = Array.isArray(data) ? data.map(f => this.normalizarFinca(f)) : [];
      this.fincas.set(fincasNormalizadas);
    } catch (error: any) {
      this.mensajeError.set(error.message || 'Error de conexión');
    } finally {
      this.loading.set(false);
    }
  }

  seleccionarFinca(finca: Finca): void {
    this.modoFormulario.set('editar');
    const fincaNormalizada = this.normalizarFinca(finca);
    this.destruirMapa();
    this.selectedFinca.set(fincaNormalizada);
    this.activeDetailTab.set('editar');
    this.activeFormSubTab.set('general');
    this.mensajeExito.set('');
    this.mensajeError.set('');
    this.cargarSubCategorias(fincaNormalizada.id_tipo_produccion ?? null);
    this.cargarPotrerosMapa(fincaNormalizada.id_finca);

    this.enfocarNombreInput();
  }

  enfocarNombreInput(): void {
    setTimeout(() => {
      if (this.nombreInput?.nativeElement && !this.nombreInput.nativeElement.disabled && this.activeFormSubTab() === 'general') {
        this.nombreInput.nativeElement.focus();
        this.nombreInput.nativeElement.select();
      }
    }, 100);
  }

  async guardarCambios(): Promise<void> {
    const finca = this.selectedFinca();
    if (!finca || !this.puedeEditarOFormulario() || this.loading()) return;

    if (!finca.nombre_finca || !finca.nombre_finca.trim() || finca.tamano === null || finca.tamano === undefined || Number(finca.tamano) <= 0) {
      this.mensajeError.set('El nombre de la finca y un tamaño (en hectáreas) mayor a 0 son obligatorios.');
      return;
    }

    this.loading.set(true);
    this.mensajeError.set('');
    this.mensajeExito.set('');

    const esCreacion = this.modoFormulario() === 'crear' || !finca.id_finca;
    const url = esCreacion ? `${this.apiBaseUrl}/fincas` : `${this.apiBaseUrl}/fincas/${finca.id_finca}`;
    const method = esCreacion ? 'POST' : 'PUT';

    const payload = {
      nombre_finca: finca.nombre_finca.trim(),
      tamano: Number(finca.tamano),
      tipo_terreno: ((finca.tipo_terreno as any) != null && (finca.tipo_terreno as any) !== '') ? Number(finca.tipo_terreno) : null,
      tipo_suelo: ((finca.tipo_suelo as any) != null && (finca.tipo_suelo as any) !== '') ? Number(finca.tipo_suelo) : null,
      fuente_hidro: finca.fuente_hidro || null,
      ubicacion_mapa: finca.ubicacion_mapa || null,
      estado: finca.estado || 'En producción',
      tipo_geografia: ((finca.tipo_geografia as any) != null && (finca.tipo_geografia as any) !== '') ? Number(finca.tipo_geografia) : null,
      distribcion_geografia: ((finca.distribcion_geografia as any) != null && (finca.distribcion_geografia as any) !== '') ? Number(finca.distribcion_geografia) : null,
      area_terreno: ((finca.area_terreno as any) != null && (finca.area_terreno as any) !== '') ? Number(finca.area_terreno) : null,
      clima: (finca.clima || '').trim(),
      id_pais: (finca.id_pais || 'PA').trim(),
      id_privincia: (finca.id_privincia || '').trim() || null,
      id_distrito: (finca.id_distrito || '').trim() || null,
      id_corregimiento: (finca.id_corregimiento != null && String(finca.id_corregimiento).trim() !== '') ? String(finca.id_corregimiento).trim() : null,
      mapa_logitud: ((finca.mapa_logitud as any) != null && (finca.mapa_logitud as any) !== '') ? Number(finca.mapa_logitud) : null,
      mapa_latitud: ((finca.mapa_latitud as any) != null && (finca.mapa_latitud as any) !== '') ? Number(finca.mapa_latitud) : null,
      tomo: (finca.tomo || '').trim(),
      folio: (finca.folio || '').trim(),
      no_finca: (finca.no_finca || '').trim(),
      estado_legal: ((finca.estado_legal as any) != null && (finca.estado_legal as any) !== '') ? Number(finca.estado_legal) : null,
      titulo_finca: (finca.titulo_finca || '').trim(),
      id_propietario_legal: ((finca.id_propietario_legal as any) != null && (finca.id_propietario_legal as any) !== '') ? Number(finca.id_propietario_legal) : null,
      notas: (finca.notas || '').trim(),
      id_tipo_produccion: ((finca.id_tipo_produccion as any) != null && (finca.id_tipo_produccion as any) !== '') ? Number(finca.id_tipo_produccion) : null,
      id_producto: ((finca.id_producto as any) != null && (finca.id_producto as any) !== '') ? Number(finca.id_producto) : null
    };

    try {
      const response = await fetch(url, {
        method,
        headers: this.getAuthHeaders(),
        body: JSON.stringify(payload)
      });

      const resData = await response.json();
      if (!response.ok) {
        throw new Error(resData.message || (esCreacion ? 'Error al registrar la finca' : 'Error al guardar cambios de la finca'));
      }

      this.mensajeExito.set(esCreacion ? 'Finca registrada exitosamente.' : 'Finca actualizada exitosamente en el servidor.');
      
      await this.cargarFincas();
      const fincaFinal = resData.finca || finca;
      this.modoFormulario.set('editar');
      this.selectedFinca.set(this.normalizarFinca(fincaFinal));
    } catch (error: any) {
      this.mensajeError.set(error.message || 'Error al guardar los datos de la finca');
    } finally {
      this.loading.set(false);
    }
  }
}
