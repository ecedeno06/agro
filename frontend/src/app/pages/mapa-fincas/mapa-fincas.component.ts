import { AfterViewInit, Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild, effect, signal, computed, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import * as L from 'leaflet';
import { environment } from '../../../environments/environment';
import { colorPotrero, leerPoligono as leerPoligonoGeo } from '../../core/geo/potreros-geo';
import { estadoPotrero } from '../../core/geo/potrero-estado';
import { avisar } from '../../core/avisos/avisos';
import { ActivatedRoute } from '@angular/router';

type PotreroCapa = {
  id_potrero: number; id_finca: number; nombre: string; pasto: string; hectareas: number;
  color: string; puntos: [number, number][]; estado: string; dias_descanso: number;
  tipoEstado: 'ocupado' | 'descanso' | 'listo' | 'sin';
};
type FuenteCapa = {
  id: number; id_finca: number; tipo: string; nombre: string | null; permanente: boolean;
  latitud: number | null; longitud: number | null;
};

const TIPOS_FUENTE: Record<string, string> = {
  rio: 'Río', quebrada: 'Quebrada', pozo: 'Pozo', ojo_de_agua: 'Ojo de agua',
  reservorio: 'Reservorio / represa', acueducto: 'Acueducto', otro: 'Otro'
};
const esc = (t: any): string => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
/** Ícono de WhatsApp (SVG en línea, color heredado). */
const ICONO_WA = '<svg width="16" height="16" viewBox="0 0 24 24" fill="#25d366" style="vertical-align:-3px" aria-hidden="true"><path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38a9.9 9.9 0 0 0 4.74 1.21h.01c5.46 0 9.91-4.45 9.91-9.91A9.85 9.85 0 0 0 12.04 2Zm5.8 14.13c-.24.68-1.42 1.3-1.95 1.34-.5.05-.97.23-3.27-.68-2.76-1.09-4.5-3.91-4.64-4.09-.13-.18-1.1-1.47-1.1-2.8 0-1.33.7-1.99.95-2.26.24-.27.53-.34.71-.34h.51c.16 0 .38-.06.6.46.23.54.77 1.87.84 2 .07.14.11.3.02.48-.09.18-.14.29-.27.45-.14.16-.29.35-.41.47-.14.14-.28.28-.12.55.16.27.7 1.16 1.51 1.88 1.04.93 1.91 1.21 2.18 1.35.27.14.43.11.59-.07.16-.18.68-.79.86-1.07.18-.27.36-.23.6-.14.25.09 1.57.74 1.84.88.27.14.45.2.52.32.07.11.07.66-.17 1.33Z"/></svg>';

/** Zoom a partir del cual se muestran los nombres de los potreros. */
const ZOOM_ETIQUETAS = 15;

type FincaMapa = {
  id_finca: number;
  nombre_finca: string;
  nombre_propietario?: string;
  /** Celular del dueño, solo si lo marcó como WhatsApp en su perfil. */
  whatsapp_propietario?: string | null;
  tamano: number;
  estado?: string;
  id_tipo_produccion?: number | null;
  nombre_tipo_produccion?: string;
  id_producto?: number | null;
  nombre_producto?: string;
  nombre_pais?: string;
  id_privincia?: string | null;
  mapa_latitud?: number | null;
  mapa_logitud?: number | null;
  /** Área de la finca: anillo del polígono como [lat, lng][] (vacío si no tiene). */
  poligono?: [number, number][];
};

type ColLista = 'finca' | 'asociado' | 'provincia' | 'ha' | 'produccion' | 'pastos' | 'potreros' | 'agua' | 'distancia';

type Criterio = 'ninguno' | 'asociado' | 'tipo_produccion' | 'subproducto' | 'pais' | 'provincia' | 'estado' | 'tamano'
  | 'pasto' | 'agua' | 'descanso' | 'produccion';

@Component({
  selector: 'app-mapa-fincas',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './mapa-fincas.component.html',
  styleUrls: ['./mapa-fincas.component.scss']
})
export class MapaFincasComponent implements OnInit, AfterViewInit, OnDestroy {
  @ViewChild('cajaMapa') cajaMapaRef?: ElementRef<HTMLDivElement>;
  /** Mapa a pantalla completa. */
  maximizado = signal(false);
  /** Ubicación del usuario (para distancias y "cómo llegar"). */
  miUbicacion = signal<{ lat: number; lng: number; precision: number } | null>(null);
  ubicando = signal(false);
  private marcadorYo: L.LayerGroup | null = null;
  private capaTrafico: L.TileLayer | null = null;
  private refrescoTrafico: ReturnType<typeof setInterval> | null = null;

  private readonly apiBaseUrl = environment.apiUrl;
  private map: L.Map | null = null;
  private markers: L.Marker[] = [];
  private markersPorFinca = new Map<number, L.Marker>();
  private poligonos: L.Polygon[] = [];
  private poligonosPorFinca = new Map<number, L.Polygon>();
  private vistaInicializada = false;
  /** Capas activables: potreros y fuentes de agua. */
  private capaPotreros = L.layerGroup();
  private capaFuentes = L.layerGroup();
  private poligonosPotrero: L.Polygon[] = [];
  /** Mostrar u ocultar todas las etiquetas (pastillas y nombres de potreros). */
  etiquetasVisibles = signal(true);
  private potrerosPorFinca = new Map<number, PotreroCapa[]>();
  private fuentesPorFinca = new Map<number, FuenteCapa[]>();

  fincas = signal<FincaMapa[]>([]);
  loading = signal(false);
  errorMsg = signal('');

  criterio = signal<Criterio>('ninguno');
  valorAsociado = signal('');
  valorTipoProduccion = signal('');
  valorSubproducto = signal('');
  valorPais = signal('');
  valorProvincia = signal('');
  valorEstado = signal('');
  tamanoMin = signal<number | null>(null);
  tamanoMax = signal<number | null>(null);
  valorPasto = signal('');
  valorAgua = signal('');
  valorDescanso = signal('');
  valorProduccion = signal('');
  /** Cambia cuando llegan potreros y fuentes (para recalcular los filtros). */
  capasVersion = signal(0);

  readonly opcionesAgua = [
    { v: 'si', t: 'Con fuente de agua' },
    { v: 'permanente', t: 'Con agua permanente' },
    { v: 'solo_invierno', t: 'Solo agua de invierno' },
    { v: 'no', t: 'Sin fuente de agua' }
  ];
  readonly opcionesDescanso = [
    { v: 'ocupado', t: '🐄 Con ganado (algún potrero ocupado)' },
    { v: 'descanso', t: '⏳ Con potreros en descanso' },
    { v: 'listo', t: '✅ Con potreros listos para recibir ganado' },
    { v: 'sin_registro', t: 'Potreros sin registro de ganado' },
    { v: 'sin_potreros', t: 'Sin potreros' }
  ];

  asociadosDisponibles = computed(() => {
    const nombres = this.fincas()
      .map(f => f.nombre_propietario)
      .filter((n): n is string => !!n && n.trim().length > 0);
    return Array.from(new Set(nombres)).sort((a, b) => a.localeCompare(b));
  });

  tiposProduccionDisponibles = computed(() => {
    const todos: string[] = [];
    this.fincas().forEach(f => {
      if (f.nombre_tipo_produccion) {
        f.nombre_tipo_produccion.split(',').forEach(item => {
          const s = item.replace(/\s*\([\d\.]+\s*Ha\)/gi, '').trim();
          if (s) todos.push(s);
        });
      }
    });
    return Array.from(new Set(todos)).sort((a, b) => a.localeCompare(b));
  });

  subproductosDisponibles = computed(() => {
    const todos: string[] = [];
    this.fincas().forEach(f => {
      if (f.nombre_producto) {
        f.nombre_producto.split(',').forEach(item => {
          const s = item.replace(/\s*\([\d\.]+\s*Ha\)/gi, '').trim();
          if (s) todos.push(s);
        });
      }
    });
    return Array.from(new Set(todos)).sort((a, b) => a.localeCompare(b));
  });

  paisesDisponibles = computed(() => {
    const nombres = this.fincas()
      .map(f => f.nombre_pais)
      .filter((n): n is string => !!n && n.trim().length > 0);
    return Array.from(new Set(nombres)).sort((a, b) => a.localeCompare(b));
  });

  provinciasDisponibles = computed(() => {
    const nombres = this.fincas()
      .map(f => f.id_privincia)
      .filter((n): n is string => !!n && n.trim().length > 0);
    return Array.from(new Set(nombres)).sort((a, b) => a.localeCompare(b));
  });

  estadosDisponibles = computed(() => {
    const nombres = this.fincas()
      .map(f => f.estado)
      .filter((n): n is string => !!n && n.trim().length > 0);
    return Array.from(new Set(nombres)).sort((a, b) => a.localeCompare(b));
  });

  pastosDisponibles = computed(() => {
    this.capasVersion();
    const nombres = new Set<string>();
    this.potrerosPorFinca.forEach(lista => lista.forEach(p => p.pasto && nombres.add(p.pasto)));
    return Array.from(nombres).sort((a, b) => a.localeCompare(b));
  });

  /** Tipos de producción (sin las hectáreas) de una finca. */
  private produccionesDe(f: FincaMapa): string[] {
    return (f.nombre_tipo_produccion || '').split(',').map(s => s.replace(/\s*\([\d.]+\s*Ha\)/gi, '').trim()).filter(Boolean);
  }

  private cumpleDescanso(f: FincaMapa, valor: string): boolean {
    const potreros = this.potrerosPorFinca.get(f.id_finca) || [];
    if (valor === 'sin_potreros') return potreros.length === 0;
    if (valor === 'sin_registro') return potreros.length > 0 && potreros.every(p => p.tipoEstado === 'sin');
    return potreros.some(p => p.tipoEstado === valor);
  }

  private cumpleAgua(f: FincaMapa, valor: string): boolean {
    const fuentes = this.fuentesPorFinca.get(f.id_finca) || [];
    if (valor === 'si') return fuentes.length > 0;
    if (valor === 'permanente') return fuentes.some(x => x.permanente);
    if (valor === 'solo_invierno') return fuentes.length > 0 && fuentes.every(x => !x.permanente);
    return fuentes.length === 0;
  }

  /** Fincas según el criterio del selector (antes de las pastillas de resumen). */
  fincasPorCriterio = computed(() => {
    const list = this.fincas();
    const criterio = this.criterio();
    this.capasVersion();

    if (criterio === 'pasto') {
      const valor = this.valorPasto();
      if (!valor) return list;
      return list.filter(f => (this.potrerosPorFinca.get(f.id_finca) || []).some(p => p.pasto === valor));
    }

    if (criterio === 'agua') {
      const valor = this.valorAgua();
      return valor ? list.filter(f => this.cumpleAgua(f, valor)) : list;
    }

    if (criterio === 'descanso') {
      const valor = this.valorDescanso();
      return valor ? list.filter(f => this.cumpleDescanso(f, valor)) : list;
    }

    if (criterio === 'produccion') {
      const valor = this.valorProduccion();
      if (!valor) return list;
      if (valor === '__con') return list.filter(f => this.produccionesDe(f).length > 0);
      if (valor === '__sin') return list.filter(f => this.produccionesDe(f).length === 0);
      return list.filter(f => this.produccionesDe(f).includes(valor));
    }

    if (criterio === 'asociado') {
      const valor = this.valorAsociado();
      if (!valor) return list;
      return list.filter(f => f.nombre_propietario === valor);
    }

    if (criterio === 'tipo_produccion') {
      const valor = this.valorTipoProduccion();
      if (!valor) return list;
      return list.filter(f => {
        if (!f.nombre_tipo_produccion) return false;
        const partes = f.nombre_tipo_produccion
          .split(',')
          .map(s => s.replace(/\s*\([\d\.]+\s*Ha\)/gi, '').trim());
        return partes.includes(valor);
      });
    }

    if (criterio === 'subproducto') {
      const valor = this.valorSubproducto();
      if (!valor) return list;
      return list.filter(f => {
        if (!f.nombre_producto) return false;
        const partes = f.nombre_producto
          .split(', ')
          .map(s => s.replace(/\s*\([\d\.]+\s*Ha\)/gi, '').trim());
        return partes.includes(valor);
      });
    }

    if (criterio === 'pais') {
      const valor = this.valorPais();
      if (!valor) return list;
      return list.filter(f => f.nombre_pais === valor);
    }

    if (criterio === 'provincia') {
      const valor = this.valorProvincia();
      if (!valor) return list;
      return list.filter(f => f.id_privincia === valor);
    }

    if (criterio === 'estado') {
      const valor = this.valorEstado();
      if (!valor) return list;
      return list.filter(f => f.estado === valor);
    }

    if (criterio === 'tamano') {
      const min = this.tamanoMin();
      const max = this.tamanoMax();
      return list.filter(f => {
        const t = Number(f.tamano);
        if (min != null && t < min) return false;
        if (max != null && t > max) return false;
        return true;
      });
    }

    return list;
  });

  /** Pastilla de resumen elegida (filtro rápido sobre el criterio). */
  pastilla = signal<string>('');

  private cumplePastilla(f: FincaMapa, clave: string): boolean {
    if (clave.startsWith('pasto:')) {
      const pasto = clave.slice(6);
      return (this.potrerosPorFinca.get(f.id_finca) || []).some(p => p.pasto === pasto);
    }
    switch (clave) {
      case 'ocupado': case 'descanso': case 'listo': case 'sin_potreros': return this.cumpleDescanso(f, clave);
      case 'agua': return this.cumpleAgua(f, 'si');
      case 'sin_agua': return this.cumpleAgua(f, 'no');
      case 'produccion': return this.produccionesDe(f).length > 0;
      default: return true;
    }
  }

  /** Pastillas de resumen con su conteo (estilo ISE); al tocarlas filtran. */
  pastillas = computed(() => {
    this.capasVersion();
    const base = this.fincasPorCriterio();
    const contar = (clave: string) => base.filter(f => this.cumplePastilla(f, clave)).length;
    const lista = [
      { clave: '', texto: 'Todas', total: base.length, clase: 'mp-todas' },
      { clave: 'ocupado', texto: '🐄 Con ganado', total: contar('ocupado'), clase: 'mp-ocupado' },
      { clave: 'descanso', texto: '⏳ En descanso', total: contar('descanso'), clase: 'mp-descanso' },
      { clave: 'listo', texto: '✅ Potreros listos', total: contar('listo'), clase: 'mp-listo' },
      { clave: 'agua', texto: '💧 Con agua', total: contar('agua'), clase: 'mp-agua' },
      { clave: 'sin_agua', texto: 'Sin agua', total: contar('sin_agua'), clase: 'mp-gris' },
      { clave: 'sin_potreros', texto: 'Sin potreros', total: contar('sin_potreros'), clase: 'mp-gris' },
      { clave: 'produccion', texto: '🌾 Con producción', total: contar('produccion'), clase: 'mp-produccion' },
      ...this.pastosDisponibles().map(p => ({ clave: 'pasto:' + p, texto: '🌿 ' + p, total: contar('pasto:' + p), clase: 'mp-pasto' }))
    ];
    return lista.filter(p => p.clave === '' || p.total > 0 || p.clave === this.pastilla());
  });

  elegirPastilla(clave: string): void {
    this.pastilla.set(this.pastilla() === clave ? '' : clave);
  }

  fincasFiltradas = computed(() => {
    const clave = this.pastilla();
    const base = this.fincasPorCriterio();
    this.capasVersion();
    return clave ? base.filter(f => this.cumplePastilla(f, clave)) : base;
  });

  /** Fincas del filtro que no se pueden mostrar por no tener ubicación. */
  fincasSinUbicacion = computed(() =>
    this.fincasFiltradas().filter(f => f.mapa_latitud == null || f.mapa_logitud == null)
  );

  nombresSinUbicacion = computed(() => this.fincasSinUbicacion().map(f => f.nombre_finca).join(', '));

  // ---------------------------------------------------------------------------
  // Lista (estilo ISE): búsqueda, filtros por columna y orden
  // ---------------------------------------------------------------------------
  private readonly columnasBase: { clave: ColLista; texto: string; num?: boolean }[] = [
    { clave: 'finca', texto: 'Finca' },
    { clave: 'asociado', texto: 'Asociado' },
    { clave: 'provincia', texto: 'Provincia' },
    { clave: 'ha', texto: 'Ha', num: true },
    { clave: 'produccion', texto: 'Producción' },
    { clave: 'pastos', texto: 'Pastos' },
    { clave: 'potreros', texto: 'Potreros / estado' },
    { clave: 'agua', texto: 'Agua' }
  ];
  /** Con la ubicación del usuario se agrega la columna de distancia. */
  // computed: devuelve el mismo arreglo mientras no cambie la ubicación (un getter creaba
  // uno nuevo en cada ciclo, *ngFor recreaba los filtros y la página entraba en un bucle)
  private readonly colDistancia = { clave: 'distancia' as ColLista, texto: 'Distancia', num: true };
  columnasLista = computed(() => (this.miUbicacion() ? [...this.columnasBase, this.colDistancia] : this.columnasBase));
  get columnas(): { clave: ColLista; texto: string; num?: boolean }[] {
    return this.columnasLista();
  }
  busqueda = signal('');
  filtrosCol = signal<Partial<Record<ColLista, string>>>({});
  orden = signal<{ col: ColLista; dir: 1 | -1 } | null>(null);
  fincaElegida = signal<number | null>(null);

  private readonly textoEstadoBusqueda: Record<string, string> = {
    ocupado: 'con ganado ocupado', descanso: 'en descanso', listo: 'listo', sin: 'sin registro'
  };

  /** Filas de la lista con los textos de cada columna. */
  private filas = computed(() => {
    this.capasVersion();
    this.miUbicacion();
    return this.fincasFiltradas().map(f => {
      const potreros = this.potrerosPorFinca.get(f.id_finca) || [];
      const fuentes = this.fuentesPorFinca.get(f.id_finca) || [];
      const fila = {
        f,
        f_potreros: potreros,
        finca: f.nombre_finca || '',
        asociado: f.nombre_propietario || '',
        provincia: f.id_privincia || '',
        ha: Number(f.tamano) || 0,
        produccion: this.produccionesDe(f).join(', '),
        pastos: [...new Set(potreros.map(p => p.pasto))].join(', '),
        potreros: potreros.map(p => `${p.nombre} ${p.estado} ${this.textoEstadoBusqueda[p.tipoEstado] || ''}`).join(' '),
        agua: fuentes.map(x => (TIPOS_FUENTE[x.tipo] || x.tipo) + (x.nombre ? ' ' + x.nombre : '') + (x.permanente ? '' : ' (invierno)')).join(', '),
        distancia: this.distanciaKm(f) ?? Number.POSITIVE_INFINITY
      };
      return fila;
    });
  });

  lista = computed(() => {
    const texto = this.normalizar(this.busqueda());
    const filtros = Object.entries(this.filtrosCol()).filter(([, v]) => v && v.trim()) as [ColLista, string][];
    let filas = this.filas().filter(r => {
      if (texto) {
        const todo = this.normalizar(this.columnas.map(c => String(r[c.clave] ?? '')).join(' '));
        if (!texto.split(/\s+/).every(t => todo.includes(t))) return false;
      }
      return filtros.every(([col, v]) => this.normalizar(String(r[col] ?? '')).includes(this.normalizar(v)));
    });
    const o = this.orden();
    if (o) {
      filas = [...filas].sort((a, b) => {
        const va = a[o.col], vb = b[o.col];
        const cmp = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb), 'es');
        return cmp * o.dir;
      });
    }
    return filas;
  });

  private normalizar(t: string): string {
    return (t || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').trim();
  }

  readonly porClaveCol = (_: number, c: { clave: ColLista }) => c.clave;

  filtrarCol(col: ColLista, valor: string): void {
    this.filtrosCol.set({ ...this.filtrosCol(), [col]: valor });
  }

  ordenarPor(col: ColLista): void {
    const o = this.orden();
    if (!o || o.col !== col) this.orden.set({ col, dir: 1 });
    else if (o.dir === 1) this.orden.set({ col, dir: -1 });
    else this.orden.set(null);
  }

  iconoOrden(col: ColLista): string {
    const o = this.orden();
    return o?.col === col ? (o.dir === 1 ? '▲' : '▼') : '';
  }

  hayFiltrosLista = computed(() => !!this.busqueda().trim() || Object.values(this.filtrosCol()).some(v => v && v.trim()));

  limpiarFiltrosLista(): void {
    this.busqueda.set('');
    this.filtrosCol.set({});
  }

  /** Texto de la pastilla elegida (para el chip sobre la lista). */
  pastillaTexto = computed(() => {
    const clave = this.pastilla();
    if (!clave) return '';
    return this.pastillas().find(p => p.clave === clave)?.texto || '';
  });

  /** Resumen por tipo de pasto de las fincas del criterio. */
  resumenPastos = computed(() => {
    this.capasVersion();
    const mapa = new Map<string, { pasto: string; potreros: number; hectareas: number; fincas: Set<number> }>();
    for (const f of this.fincasPorCriterio()) {
      for (const p of this.potrerosPorFinca.get(f.id_finca) || []) {
        const r = mapa.get(p.pasto) || { pasto: p.pasto, potreros: 0, hectareas: 0, fincas: new Set<number>() };
        r.potreros++;
        r.hectareas += p.hectareas;
        r.fincas.add(f.id_finca);
        mapa.set(p.pasto, r);
      }
    }
    return [...mapa.values()]
      .map(r => ({ pasto: r.pasto, potreros: r.potreros, hectareas: r.hectareas, fincas: r.fincas.size }))
      .sort((a, b) => b.hectareas - a.hectareas);
  });

  fincasConUbicacion = computed(() =>
    this.lista().map(r => r.f).filter(f => f.mapa_latitud != null && f.mapa_logitud != null)
  );

  criterioLabel = computed(() => {
    switch (this.criterio()) {
      case 'asociado': return 'Asociado';
      case 'tipo_produccion': return 'Tipo de Producción';
      case 'subproducto': return 'Subproducto';
      case 'pais': return 'País';
      case 'provincia': return 'Provincia';
      case 'estado': return 'Estado';
      case 'tamano': return 'Tamaño (Hectáreas)';
      case 'pasto': return 'Tipo de pasto';
      case 'agua': return 'Fuente de agua';
      case 'descanso': return 'Potreros / descanso';
      case 'produccion': return 'Producción';
      default: return 'Sin filtro';
    }
  });

  valorParaFinca(f: FincaMapa): string {
    switch (this.criterio()) {
      case 'asociado': return f.nombre_propietario || '-';
      case 'tipo_produccion': return f.nombre_tipo_produccion || '-';
      case 'subproducto': return f.nombre_producto || '-';
      case 'pais': return f.nombre_pais || '-';
      case 'provincia': return f.id_privincia || '-';
      case 'estado': return f.estado || '-';
      case 'tamano': return `${f.tamano} Ha`;
      case 'pasto': return [...new Set((this.potrerosPorFinca.get(f.id_finca) || []).map(p => p.pasto))].join(', ') || '-';
      case 'agua': {
        const fu = this.fuentesPorFinca.get(f.id_finca) || [];
        return fu.length ? fu.map(x => (TIPOS_FUENTE[x.tipo] || x.tipo) + (x.permanente ? '' : ' (invierno)')).join(', ') : 'Sin fuente';
      }
      case 'descanso': {
        const ps = this.potrerosPorFinca.get(f.id_finca) || [];
        return ps.length ? ps.map(p => `${p.nombre} ${p.estado || '(sin registro)'}`).join(', ') : 'Sin potreros';
      }
      case 'produccion': return this.produccionesDe(f).join(', ') || 'Sin producción';
      default: return '-';
    }
  }

  constructor() {
    effect(() => {
      const puntos = this.fincasConUbicacion();
      if (this.vistaInicializada) {
        this.dibujarMarcadores(puntos);
      }
    });
  }

  /** Finca pedida en el enlace (?finca=id), p. ej. desde Enfermedades. */
  private fincaPedida = Number(inject(ActivatedRoute).snapshot.queryParamMap.get('finca')) || null;

  ngOnInit(): void {
    this.cargarFincas().then(() => this.abrirFincaPedida());
    this.cargarCapas();
  }

  /** Potreros (con su pasto y estado) y fuentes de agua de las fincas a su alcance. */
  private async cargarCapas(): Promise<void> {
    try {
      const res = await fetch(`${this.apiBaseUrl}/manejo-hato/capas-mapa`, { headers: this.getAuthHeaders(), cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      this.potrerosPorFinca.clear();
      this.fuentesPorFinca.clear();
      const conteo = new Map<number, number>();
      (data?.potreros || []).forEach((p: any) => conteo.set(Number(p.id_finca), (conteo.get(Number(p.id_finca)) || 0) + 1));
      (data?.potreros || []).forEach((p: any) => {
        const idFinca = Number(p.id_finca);
        const lista = this.potrerosPorFinca.get(idFinca) || [];
        lista.push({
          id_potrero: Number(p.id_potrero), id_finca: idFinca, nombre: p.nombre, pasto: p.pasto,
          hectareas: Number(p.hectareas) || 0, color: colorPotrero(p.color, lista.length),
          puntos: leerPoligonoGeo(p.poligono), dias_descanso: Number(p.dias_descanso) || 0,
          ...(() => {
            const e = estadoPotrero(p, Number(p.dias_descanso) || 0, conteo.get(idFinca) || 1);
            return { estado: e.corto, tipoEstado: e.tipo };
          })()
        });
        this.potrerosPorFinca.set(idFinca, lista);
      });
      (data?.fuentes || []).forEach((x: any) => {
        const idFinca = Number(x.id_finca);
        const lista = this.fuentesPorFinca.get(idFinca) || [];
        lista.push({
          id: Number(x.id), id_finca: idFinca, tipo: x.tipo, nombre: x.nombre, permanente: x.permanente !== false,
          latitud: x.latitud != null ? Number(x.latitud) : null, longitud: x.longitud != null ? Number(x.longitud) : null
        });
        this.fuentesPorFinca.set(idFinca, lista);
      });
      this.capasVersion.update(v => v + 1);
      if (this.vistaInicializada) this.dibujarMarcadores(this.fincasConUbicacion());
    } catch { /* el mapa funciona sin las capas */ }
  }

  /** Dibuja potreros y fuentes de las fincas mostradas (respeta el filtro). */
  private dibujarCapas(fincas: FincaMapa[]): void {
    this.capaPotreros.clearLayers();
    this.poligonosPotrero = [];
    this.capaFuentes.clearLayers();
    for (const f of fincas) {
      for (const p of this.potrerosPorFinca.get(f.id_finca) || []) {
        if (p.puntos.length < 3) continue;
        const capaPot = L.polygon(p.puntos, { color: p.color, weight: 3, fillColor: p.color, fillOpacity: 0.35 });
        this.poligonosPotrero.push(capaPot);
        capaPot
          .bindTooltip(`${esc(p.nombre)} · ${esc(p.pasto)}${p.estado ? ' · ' + esc(p.estado) : ''}`,
            { permanent: true, direction: 'center', className: 'mf-etiqueta-potrero' })
          .bindPopup(() => `
            <div style="min-width:180px">
              <b>🌿 ${esc(p.nombre)}</b><br>
              Finca: ${esc(f.nombre_finca)}<br>
              Pasto: ${esc(p.pasto)}<br>
              📐 ${p.hectareas} ha<br>
              ${p.estado ? 'Estado: ' + esc(p.estado) + '<br>' : ''}
              Descanso requerido: ${p.dias_descanso} días
              ${this.miUbicacion() ? `<br>📏 A ${this.textoDistancia(this.distanciaPuntoKm(this.centroPotrero(p)))} de usted (en línea recta)` : ''}
              <div class="mf-popup-acciones">
                <a href="https://www.google.com/maps?q=${this.centroPotrero(p).join(',')}" target="_blank" rel="noopener">📍 Google Maps</a>
                <a href="${this.urlRuta(this.centroPotrero(p))}" target="_blank" rel="noopener">🚗 Cómo llegar</a>
                <button type="button" class="mf-compartir" data-potrero="${p.id_potrero}">📤 Compartir</button>
              </div>
            </div>`)
          .addTo(this.capaPotreros);
      }
      for (const x of this.fuentesPorFinca.get(f.id_finca) || []) {
        if (x.latitud == null || x.longitud == null) continue;
        L.marker([x.latitud, x.longitud], {
          icon: L.divIcon({ className: 'mf-icono-agua' + (x.permanente ? '' : ' temporal'), html: '💧', iconSize: [26, 26], iconAnchor: [13, 13] }),
          title: x.nombre || TIPOS_FUENTE[x.tipo] || 'Fuente de agua'
        })
          .bindPopup(`
            <div style="min-width:160px">
              <b>💧 ${esc(TIPOS_FUENTE[x.tipo] || x.tipo)}${x.nombre ? ': ' + esc(x.nombre) : ''}</b><br>
              Finca: ${esc(f.nombre_finca)}<br>
              ${x.permanente ? 'Permanente' : 'Solo en invierno'}
            </div>`)
          .addTo(this.capaFuentes);
      }
    }
  }

  /**
   * Pastilla de la finca en el mapa. El color del borde indica el estado de
   * sus potreros: ámbar con ganado, azul en descanso, verde listos, gris sin datos.
   */
  private iconoPastilla(f: FincaMapa): L.DivIcon {
    const potreros = this.potrerosPorFinca.get(f.id_finca) || [];
    const fuentes = this.fuentesPorFinca.get(f.id_finca) || [];
    const ocupados = potreros.filter(p => p.tipoEstado === 'ocupado').length;
    const listos = potreros.filter(p => p.tipoEstado === 'listo').length;
    const descanso = potreros.filter(p => p.tipoEstado === 'descanso').length;
    const color = ocupados ? '#d97706' : listos ? '#059669' : descanso ? '#2563eb' : '#0d9488';

    const chips: string[] = [];
    if (f.tamano) chips.push(`<span class="mf-chip">${Number(f.tamano).toLocaleString('es-PA', { maximumFractionDigits: 2 })} ha</span>`);
    if (potreros.length) chips.push(`<span class="mf-chip" title="Potreros">🌿 ${potreros.length}</span>`);
    if (fuentes.length) {
      const perm = fuentes.some(x => x.permanente);
      chips.push(`<span class="mf-chip" title="${perm ? 'Agua permanente' : 'Agua solo en invierno'}">💧${perm ? '' : ' inv.'}</span>`);
    }
    if (ocupados) chips.push(`<span class="mf-chip mf-chip-ocupado" title="Potreros con ganado">🐄 ${ocupados}</span>`);
    if (listos) chips.push(`<span class="mf-chip mf-chip-listo" title="Potreros listos">✅ ${listos}</span>`);
    else if (descanso) chips.push(`<span class="mf-chip mf-chip-descanso" title="Potreros en descanso">⏳ ${descanso}</span>`);

    return L.divIcon({
      className: 'mf-pin',
      html: `<div class="mf-pastilla" style="--mf-color:${color}">
                <span class="mf-punto"></span><b>${esc(f.nombre_finca)}</b>${chips.join('')}
              </div><div class="mf-cola" style="--mf-color:${color}"></div>`,
      iconSize: [0, 0],
      iconAnchor: [0, 0]
    });
  }

  /** Resumen de potreros y agua para el popup de la finca. */
  private resumenManejo(f: FincaMapa): string {
    const potreros = this.potrerosPorFinca.get(f.id_finca) || [];
    const fuentes = this.fuentesPorFinca.get(f.id_finca) || [];
    let html = '';
    if (potreros.length) {
      html += `<div style="margin-top:4px"><b>🌿 Potreros (${potreros.length})</b><br>` + potreros.map(p =>
        `<span style="display:inline-block;width:9px;height:9px;border-radius:2px;background:${p.color};margin-right:4px"></span>${esc(p.nombre)}: ${esc(p.pasto)} · ${p.hectareas} ha${p.estado ? ' · ' + esc(p.estado) : ''}`
      ).join('<br>') + '</div>';
    }
    if (fuentes.length) {
      html += `<div style="margin-top:4px"><b>💧 Agua</b><br>` + fuentes.map(x =>
        `${esc(TIPOS_FUENTE[x.tipo] || x.tipo)}${x.nombre ? ' ' + esc(x.nombre) : ''} · ${x.permanente ? 'permanente' : 'solo invierno'}`
      ).join('<br>') + '</div>';
    }
    return html;
  }

  ngAfterViewInit(): void {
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
      attribution: '&copy; OpenStreetMap contributors'
    });

    this.map = L.map('mapa-fincas-container', {
      center: [8.5, -80.5],
      zoom: 7,
      layers: [mapaCalles]
    });

    // Calles con tráfico en tiempo real (Google); se refresca cada 2 minutos mientras está activa
    this.capaTrafico = L.tileLayer('https://{s}.google.com/vt/lyrs=m,traffic&x={x}&y={y}&z={z}', {
      maxZoom: 20,
      subdomains: ['mt0', 'mt1', 'mt2', 'mt3'],
      attribution: 'Tráfico &copy; Google Maps'
    });
    this.capaTrafico.on('add', () => {
      this.detenerRefrescoTrafico();
      this.refrescoTrafico = setInterval(() => this.capaTrafico?.redraw(), 120000);
    });
    this.capaTrafico.on('remove', () => this.detenerRefrescoTrafico());

    const baseMaps = {
      '🗺️ Vista Mapa de Calles': mapaCalles,
      '🚦 Calles con tráfico en tiempo real': this.capaTrafico,
      '🛰️ Vista Satelital (Google)': mapaSatelitalGoogle,
      '🌍 Vista Satelital (Esri)': mapaSatelitalEsri
    };

    this.capaPotreros.addTo(this.map);
    this.capaFuentes.addTo(this.map);
    L.control.layers(baseMaps, { '🌿 Potreros y pastos': this.capaPotreros, '💧 Fuentes de agua': this.capaFuentes }).addTo(this.map);

    // Nombres de potreros solo con suficiente zoom (si no, se amontonan)
    const actualizarEtiquetas = () => {
      this.map?.getContainer().classList.toggle('mf-sin-etiquetas', (this.map?.getZoom() ?? 0) < ZOOM_ETIQUETAS);
      this.ajustarEtiquetasPotreros();
    };
    this.map.on('zoomend', actualizarEtiquetas);
    actualizarEtiquetas();

    // Botón "Compartir" dentro de la ficha de cada finca
    this.map.on('popupopen', (e: L.PopupEvent) => {
      const boton = e.popup.getElement()?.querySelector<HTMLButtonElement>('.mf-compartir');
      if (!boton) return;
      if (boton.dataset['potrero']) {
        const idPot = Number(boton.dataset['potrero']);
        const potrero = [...this.potrerosPorFinca.values()].flat().find(p => p.id_potrero === idPot);
        if (potrero) boton.onclick = () => this.compartirPotrero(potrero);
        return;
      }
      const finca = this.fincas().find(x => x.id_finca === Number(boton.dataset['id']));
      if (finca) boton.onclick = () => this.compartirFinca(finca);
    });

    this.vistaInicializada = true;
    this.dibujarMarcadores(this.fincasConUbicacion());
  }

  ngOnDestroy(): void {
    this.detenerRefrescoTrafico();
    document.body.classList.remove('pa-mapa-abierto');
    if (document.fullscreenElement === this.cajaMapaRef?.nativeElement) document.exitFullscreen().catch(() => {});
    this.map?.remove();
    this.map = null;
  }

  /**
   * El nombre de un potrero solo se muestra si el potrero es más grande que la
   * etiqueta en pantalla; si no, taparía el área (se ve al pasar el mouse).
   */
  private ajustarEtiquetasPotreros(): void {
    const mapa = this.map;
    if (!mapa) return;
    for (const capa of this.poligonosPotrero) {
      const tip = capa.getTooltip();
      if (!tip) continue;
      const b = capa.getBounds();
      const a = mapa.latLngToContainerPoint(b.getNorthWest());
      const z = mapa.latLngToContainerPoint(b.getSouthEast());
      const cabe = this.etiquetasVisibles() && Math.abs(z.x - a.x) > 140 && Math.abs(z.y - a.y) > 50;
      const permanente = !!tip.options.permanent;
      if (cabe === permanente) continue;
      const contenido = tip.getContent() as string;
      capa.unbindTooltip();
      capa.bindTooltip(contenido, { permanent: cabe, direction: cabe ? 'center' : 'top', sticky: !cabe, className: 'mf-etiqueta-potrero mf-etiqueta-siempre' });
      if (cabe && mapa.hasLayer(capa)) capa.openTooltip();
    }
  }

  alternarEtiquetas(): void {
    this.etiquetasVisibles.set(!this.etiquetasVisibles());
    this.map?.getContainer().classList.toggle('mf-sin-leyendas', !this.etiquetasVisibles());
    this.ajustarEtiquetasPotreros();
  }

  private detenerRefrescoTrafico(): void {
    if (this.refrescoTrafico) clearInterval(this.refrescoTrafico);
    this.refrescoTrafico = null;
  }

  // ---------------------------------------------------------------------------
  // Maximizar / minimizar
  // ---------------------------------------------------------------------------

  /** Pantalla completa del navegador; si no existe (iPhone), se extiende con CSS. */
  async alternarMaximizado(): Promise<void> {
    const caja = this.cajaMapaRef?.nativeElement;
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => {});
      return;
    }
    if (!this.maximizado() && caja?.requestFullscreen) {
      try {
        await caja.requestFullscreen();
        return;
      } catch { /* respaldo CSS */ }
    }
    this.fijarMaximizado(!this.maximizado());
  }

  private fijarMaximizado(valor: boolean): void {
    this.maximizado.set(valor);
    document.body.classList.toggle('pa-mapa-abierto', valor && !document.fullscreenElement);
    setTimeout(() => this.map?.invalidateSize(), 80);
  }

  @HostListener('document:fullscreenchange')
  alCambiarPantallaCompleta(): void {
    const caja = this.cajaMapaRef?.nativeElement;
    if (caja) this.fijarMaximizado(document.fullscreenElement === caja);
  }

  @HostListener('document:keydown.escape')
  alEscape(): void {
    if (this.maximizado() && !document.fullscreenElement) this.fijarMaximizado(false);
  }

  // ---------------------------------------------------------------------------
  // Mi ubicación y distancias
  // ---------------------------------------------------------------------------

  ubicarme(): void {
    if (!navigator.geolocation) {
      avisar('Este navegador no permite obtener su ubicación.', 'error');
      return;
    }
    this.ubicando.set(true);
    navigator.geolocation.getCurrentPosition(
      pos => {
        this.ubicando.set(false);
        const yo = { lat: pos.coords.latitude, lng: pos.coords.longitude, precision: pos.coords.accuracy };
        this.miUbicacion.set(yo);
        this.dibujarYo();
        this.orden.set({ col: 'distancia', dir: 1 });
        const cercana = this.lista().find(r => Number.isFinite(r.distancia));
        avisar(cercana ? `Finca más cercana: ${cercana.f.nombre_finca} (${this.textoDistancia(cercana.distancia)}).` : 'Ubicación encontrada.', 'exito', 5000);
      },
      err => {
        this.ubicando.set(false);
        avisar(err.code === err.PERMISSION_DENIED
          ? 'Permita el acceso a la ubicación en el navegador para ver las distancias.'
          : 'No se pudo obtener su ubicación.', 'error', 6000);
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 }
    );
  }

  private dibujarYo(): void {
    const yo = this.miUbicacion();
    if (!this.map || !yo) return;
    this.marcadorYo?.remove();
    this.marcadorYo = L.layerGroup([
      L.circle([yo.lat, yo.lng], { radius: Math.min(yo.precision, 2000), color: '#2563eb', weight: 1, fillOpacity: 0.12, interactive: false }),
      L.circleMarker([yo.lat, yo.lng], { radius: 8, color: '#fff', weight: 3, fillColor: '#2563eb', fillOpacity: 1 })
        .bindTooltip('Usted está aquí', { direction: 'top', offset: [0, -8] })
    ]).addTo(this.map);
    const puntos: L.LatLngTuple[] = [[yo.lat, yo.lng], ...this.fincasConUbicacion().map(f => [Number(f.mapa_latitud), Number(f.mapa_logitud)] as L.LatLngTuple)];
    this.map.fitBounds(L.latLngBounds(puntos), { padding: [40, 40], maxZoom: 15 });
  }

  /** Distancia en línea recta (km) desde el usuario hasta la finca. */
  distanciaKm(f: FincaMapa): number | null {
    const yo = this.miUbicacion();
    if (!yo || f.mapa_latitud == null || f.mapa_logitud == null) return null;
    const R = 6371;
    const rad = (g: number) => (g * Math.PI) / 180;
    const dLat = rad(Number(f.mapa_latitud) - yo.lat);
    const dLon = rad(Number(f.mapa_logitud) - yo.lng);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(yo.lat)) * Math.cos(rad(Number(f.mapa_latitud))) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(a));
  }

  textoDistancia(km: number | null | undefined): string {
    if (km == null || !Number.isFinite(km)) return '—';
    return km < 1 ? `${Math.round(km * 1000)} m` : `${km.toLocaleString('es-PA', { maximumFractionDigits: km < 10 ? 1 : 0 })} km`;
  }

  /** Enlace a Google Maps con la ruta (incluye el tráfico en tiempo real). */
  private urlComoLlegar(f: FincaMapa): string {
    return this.urlRuta([Number(f.mapa_latitud), Number(f.mapa_logitud)]);
  }

  private urlRuta([lat, lng]: [number, number]): string {
    const yo = this.miUbicacion();
    const origen = yo ? `&origin=${yo.lat},${yo.lng}` : '';
    return `https://www.google.com/maps/dir/?api=1${origen}&destination=${lat},${lng}&travelmode=driving`;
  }

  /** Centro (centroide) del polígono del potrero, redondeado a 6 decimales. */
  centroPotrero(p: PotreroCapa): [number, number] {
    const pts = p.puntos;
    let a = 0, cx = 0, cy = 0;
    for (let i = 0; i < pts.length; i++) {
      const [y1, x1] = pts[i];
      const [y2, x2] = pts[(i + 1) % pts.length];
      const k = x1 * y2 - x2 * y1;
      a += k; cx += (x1 + x2) * k; cy += (y1 + y2) * k;
    }
    const [lat, lng] = Math.abs(a) < 1e-12
      ? [pts.reduce((s, q) => s + q[0], 0) / pts.length, pts.reduce((s, q) => s + q[1], 0) / pts.length]
      : [cy / (3 * a), cx / (3 * a)];
    return [Number(lat.toFixed(6)), Number(lng.toFixed(6))];
  }

  private distanciaPuntoKm([lat, lng]: [number, number]): number | null {
    return this.distanciaKm({ mapa_latitud: lat, mapa_logitud: lng } as FincaMapa);
  }

  compartirPotrero(p: PotreroCapa): void {
    const finca = this.fincas().find(x => x.id_finca === p.id_finca);
    const [lat, lng] = this.centroPotrero(p);
    const lineas = [
      `🌿 Potrero ${p.nombre}${finca ? ' · ' + finca.nombre_finca : ''}`,
      `Pasto: ${p.pasto} · ${p.hectareas} ha${p.estado ? ' · ' + p.estado : ''}`,
      `📍 https://www.google.com/maps?q=${lat},${lng}`
    ];
    this.compartirTexto(`Potrero ${p.nombre}`, lineas.join('\n'));
  }

  // ---------------------------------------------------------------------------
  // Compartir
  // ---------------------------------------------------------------------------

  /** Celular o tableta (pantalla táctil): ahí sí conviene el menú de compartir del sistema. */
  private esMovil(): boolean {
    return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || window.matchMedia?.('(pointer: coarse)').matches;
  }

  /**
   * Celular: menú de compartir del teléfono. Computadora: abre WhatsApp Web con
   * el mensaje. La ventana se abre en el mismo clic (antes de cualquier await);
   * si no, el navegador la bloquea como ventana emergente.
   */
  private async compartirTexto(titulo: string, texto: string): Promise<void> {
    const nav = navigator as Navigator & { share?: (d: ShareData) => Promise<void> };
    if (this.esMovil() && nav.share) {
      try {
        await nav.share({ title: titulo, text: texto });
        return;
      } catch (e: any) {
        if (e?.name === 'AbortError') return; // el usuario canceló
      }
    }
    const url = this.esMovil()
      ? `https://wa.me/?text=${encodeURIComponent(texto)}`
      : `https://web.whatsapp.com/send?text=${encodeURIComponent(texto)}`;
    const ventana = window.open(url, '_blank');
    if (ventana) ventana.opener = null;
    let copiado = false;
    try {
      await navigator.clipboard.writeText(texto);
      copiado = true;
    } catch { /* sin portapapeles */ }
    if (ventana) {
      avisar(`Se abrió WhatsApp con el mensaje.${copiado ? ' También quedó copiado por si prefiere pegarlo.' : ''}`, 'exito', 5000);
    } else {
      avisar(copiado
        ? 'El navegador bloqueó la ventana de WhatsApp. El mensaje quedó copiado: péguelo en WhatsApp (o permita ventanas emergentes para este sitio).'
        : 'El navegador bloqueó la ventana de WhatsApp. Permita ventanas emergentes para este sitio.', 'error', 8000);
    }
  }

  compartirFinca(f: FincaMapa): void {
    const potreros = this.potrerosPorFinca.get(f.id_finca) || [];
    const lineas = [
      `🏡 ${f.nombre_finca}${f.tamano ? ' · ' + f.tamano + ' ha' : ''}`,
      potreros.length ? `🌿 ${potreros.length} potrero(s): ${[...new Set(potreros.map(p => p.pasto))].join(', ')}` : '',
      `📍 https://www.google.com/maps?q=${f.mapa_latitud},${f.mapa_logitud}`
    ].filter(Boolean);
    this.compartirTexto(f.nombre_finca, lineas.join('\n'));
  }

  /** Comparte la finca elegida o, si no hay, las fincas visibles (máx. 15). */
  compartir(): void {
    const elegida = this.fincas().find(x => x.id_finca === this.fincaElegida());
    if (elegida && elegida.mapa_latitud != null) {
      this.compartirFinca(elegida);
      return;
    }
    const fincas = this.fincasConUbicacion();
    if (!fincas.length) {
      avisar('No hay fincas en el mapa para compartir.', 'error');
      return;
    }
    const lineas = fincas.slice(0, 15).map(x => `• ${x.nombre_finca}: https://www.google.com/maps?q=${x.mapa_latitud},${x.mapa_logitud}`);
    if (fincas.length > 15) lineas.push(`… y ${fincas.length - 15} más`);
    this.compartirTexto('Fincas', `🗺️ Fincas (${fincas.length})\n` + lineas.join('\n'));
  }

  private getAuthHeaders(): Record<string, string> {
    const token = localStorage.getItem('agro_session_token');
    return {
      'Content-Type': 'application/json',
      ...(token ? { 'Authorization': `Bearer ${token}` } : {})
    };
  }

  async cargarFincas(): Promise<void> {
    this.loading.set(true);
    this.errorMsg.set('');
    try {
      const res = await fetch(`${this.apiBaseUrl}/fincas?contexto=mapa`, { headers: this.getAuthHeaders() });
      if (!res.ok) throw new Error('Error al cargar las fincas.');
      const data = await res.json();

      const normalizadas: FincaMapa[] = Array.isArray(data) ? data.map((f: any) => ({
        id_finca: Number(f.id_finca),
        nombre_finca: f.nombre_finca,
        nombre_propietario: f.nombre_propietario,
        whatsapp_propietario: f.whatsapp_propietario || null,
        tamano: f.tamano != null ? Number(f.tamano) : 0,
        estado: f.estado,
        id_tipo_produccion: (f.id_tipo_produccion != null && f.id_tipo_produccion !== '') ? Number(f.id_tipo_produccion) : null,
        nombre_tipo_produccion: f.nombre_tipo_produccion,
        id_producto: (f.id_producto != null && f.id_producto !== '') ? Number(f.id_producto) : null,
        nombre_producto: f.nombre_producto,
        nombre_pais: f.nombre_pais,
        id_privincia: f.id_privincia || null,
        mapa_latitud: (f.mapa_latitud != null && f.mapa_latitud !== '') ? Number(f.mapa_latitud) : null,
        mapa_logitud: (f.mapa_logitud != null && f.mapa_logitud !== '') ? Number(f.mapa_logitud) : null,
        poligono: this.leerPoligono(f.ubicacion_mapa)
      })) : [];

      // Sin punto fijado pero con área dibujada: se ubica en el centro del área
      normalizadas.forEach(f => {
        if ((f.mapa_latitud == null || f.mapa_logitud == null) && f.poligono && f.poligono.length >= 3) {
          f.mapa_latitud = f.poligono.reduce((s, p) => s + p[0], 0) / f.poligono.length;
          f.mapa_logitud = f.poligono.reduce((s, p) => s + p[1], 0) / f.poligono.length;
        }
      });

      this.fincas.set(normalizadas);
    } catch (error: any) {
      this.errorMsg.set(error.message || 'Error de conexión al cargar las fincas.');
    } finally {
      this.loading.set(false);
    }
  }

  cambiarCriterio(nuevo: Criterio): void {
    this.criterio.set(nuevo);
    this.valorAsociado.set('');
    this.valorTipoProduccion.set('');
    this.valorSubproducto.set('');
    this.valorPais.set('');
    this.valorProvincia.set('');
    this.valorEstado.set('');
    this.tamanoMin.set(null);
    this.tamanoMax.set(null);
    this.valorPasto.set('');
    this.valorAgua.set('');
    this.valorDescanso.set('');
    this.valorProduccion.set('');
  }

  private dibujarMarcadores(fincas: FincaMapa[]): void {
    if (!this.map) return;

    this.markers.forEach(m => m.remove());
    this.markers = [];
    this.markersPorFinca.clear();
    this.poligonos.forEach(p => p.remove());
    this.poligonos = [];
    this.poligonosPorFinca.clear();

    if (fincas.length === 0) { this.dibujarCapas([]); return; }

    const puntos: L.LatLngTuple[] = [];

    fincas.forEach(f => {
      const lat = Number(f.mapa_latitud);
      const lng = Number(f.mapa_logitud);
      puntos.push([lat, lng]);

      // Área (polígono) de la finca, si fue dibujada
      if (f.poligono && f.poligono.length >= 3) {
        const poligono = L.polygon(f.poligono, {
          color: '#0d9488',
          weight: 2,
          fillColor: '#14b8a6',
          fillOpacity: 0.25
        })
          .bindPopup(() => this.crearPopup(f))
          .on('click', () => this.fincaElegida.set(f.id_finca))
          .addTo(this.map as L.Map);
        this.poligonos.push(poligono);
        this.poligonosPorFinca.set(f.id_finca, poligono);
        f.poligono.forEach(p => puntos.push(p));
      }

      // Pastilla con información (estilo ISE). Con área dibujada se pone en el borde
      // superior (la cola apunta al área) para no taparla.
      let posPastilla: L.LatLngTuple = [lat, lng];
      if (f.poligono && f.poligono.length >= 3) {
        const b = L.latLngBounds(f.poligono);
        posPastilla = [b.getNorth(), b.getCenter().lng];
      }
      const marker = L.marker(posPastilla, {
        icon: this.iconoPastilla(f),
        title: f.nombre_finca,
        riseOnHover: true
      })
        .bindPopup(() => this.crearPopup(f), { offset: [0, -34] })
        .on('click', () => this.fincaElegida.set(f.id_finca))
        .on('dblclick', () => this.abrirEnGoogleMaps(lat, lng));

      marker.addTo(this.map as L.Map);
      this.markers.push(marker);
      this.markersPorFinca.set(f.id_finca, marker);
    });

    // Después de las fincas para que los potreros queden encima y reciban los clics
    this.dibujarCapas(fincas);
    setTimeout(() => this.ajustarEtiquetasPotreros());

    const bounds = L.latLngBounds(puntos);
    this.map.fitBounds(bounds, { padding: [40, 40] });
    this.dibujarYoSinAjustar();
  }

  /** Vuelve a poner el punto del usuario tras redibujar (sin mover el mapa). */
  private dibujarYoSinAjustar(): void {
    const yo = this.miUbicacion();
    if (!this.map || !yo || !this.marcadorYo) return;
    if (!this.map.hasLayer(this.marcadorYo)) this.marcadorYo.addTo(this.map);
  }

  /** Lee fincas.ubicacion_mapa (GeoJSON Polygon) y devuelve el anillo como [lat, lng][]. */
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
    return puntos.length >= 3 ? puntos : [];
  }

  /** Centra el mapa en la finca del enlace, cuando ya están los marcadores. */
  private abrirFincaPedida(intentos = 20): void {
    const id = this.fincaPedida;
    if (!id) return;
    if (!this.vistaInicializada || !this.map) { if (intentos > 0) setTimeout(() => this.abrirFincaPedida(intentos - 1), 150); return; }
    this.fincaPedida = null;
    const f = this.fincas().find(x => x.id_finca === id);
    if (!f || f.mapa_latitud == null || f.mapa_logitud == null) { avisar('Esa finca no tiene su ubicación marcada en el mapa.', 'info'); return; }
    setTimeout(() => this.enfocarFinca(f), 200);
  }

  enfocarFinca(f: FincaMapa): void {
    this.fincaElegida.set(f.id_finca);
    if (!this.map || f.mapa_latitud == null || f.mapa_logitud == null) return;

    const poligono = this.poligonosPorFinca.get(f.id_finca);
    if (poligono) {
      this.map.fitBounds(poligono.getBounds(), { padding: [40, 40], maxZoom: 17 });
    } else {
      this.map.setView([Number(f.mapa_latitud), Number(f.mapa_logitud)], 15, { animate: true });
    }

    const marker = this.markersPorFinca.get(f.id_finca);
    if (marker) {
      marker.openPopup();
    }

    document.getElementById('mapa-fincas-container')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  paisProvinciaTexto(f: FincaMapa): string {
    const partes: string[] = [];
    if (f.nombre_pais) partes.push(f.nombre_pais);
    if (f.id_privincia) partes.push(f.id_privincia);
    return partes.length > 0 ? partes.join(', ') : '-';
  }

  /** Enlace de chat de WhatsApp con el dueño (null si no tiene celular con WhatsApp). */
  enlaceWhatsapp(f: FincaMapa): string | null {
    let d = String(f.whatsapp_propietario || '').replace(/\D/g, '');
    if (!d) return null;
    if (d.length <= 8) d = '507' + d; // número local de Panamá
    const texto = `Hola ${f.nombre_propietario || ''}, te escribo por la finca ${f.nombre_finca} (AgroAzuero).`;
    return this.esMovil()
      ? `https://wa.me/${d}?text=${encodeURIComponent(texto)}`
      : `https://web.whatsapp.com/send?phone=${d}&text=${encodeURIComponent(texto)}`;
  }

  private crearPopup(f: FincaMapa): string {
    const urlMaps = `https://www.google.com/maps?q=${f.mapa_latitud},${f.mapa_logitud}`;
    const ubicacionTexto = this.paisProvinciaTexto(f);
    return `
      <div style="min-width:190px">
        <b>${f.nombre_finca}</b><br>
        ${f.nombre_propietario ? `👤 ${f.nombre_propietario}${this.enlaceWhatsapp(f) ? ` <a href="${this.enlaceWhatsapp(f)}" target="_blank" rel="noopener" title="Escribir por WhatsApp" style="color:#25d366;font-weight:700;text-decoration:none">${ICONO_WA}</a>` : ''}<br>` : ''}
        📐 ${f.tamano} Ha<br>
        ${f.nombre_tipo_produccion ? `🌾 ${f.nombre_tipo_produccion}<br>` : ''}
        ${f.nombre_producto ? `🏷️ Subproducto: ${f.nombre_producto}<br>` : ''}
        ${ubicacionTexto !== '-' ? `🌎 ${ubicacionTexto}<br>` : ''}
        ${f.estado ? `📌 ${f.estado}<br>` : ''}
        ${this.resumenManejo(f)}
        ${this.miUbicacion() ? `📏 A ${this.textoDistancia(this.distanciaKm(f))} de usted (en línea recta)<br>` : ''}
        <div class="mf-popup-acciones">
          <a href="${urlMaps}" target="_blank" rel="noopener">📍 Google Maps</a>
          <a href="${this.urlComoLlegar(f)}" target="_blank" rel="noopener">🚗 Cómo llegar</a>
          <button type="button" class="mf-compartir" data-id="${f.id_finca}">📤 Compartir</button>
        </div>
      </div>
    `;
  }

  private abrirEnGoogleMaps(lat: number, lng: number): void {
    window.open(`https://www.google.com/maps?q=${lat},${lng}`, '_blank');
  }
}
