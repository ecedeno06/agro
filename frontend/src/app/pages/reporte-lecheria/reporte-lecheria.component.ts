import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { UaAyudaComponent } from '../../core/components/ua-ayuda.component';
import { IaBotonComponent } from '../../core/ia/ia-boton.component';
import { IaService } from '../../core/ia/ia.service';
import { LecheriaResultadosComponent } from './lecheria-resultados.component';
import { FincaMapaLecheria, MapaFincaLecheriaComponent } from './mapa-finca-lecheria.component';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { fechaCorta, hoyLocal } from '../../core/geo/potrero-estado';

export type EstadoLeche = 'disponible' | 'descanso' | 'ocupado' | 'no_disponible';

interface Fila {
  id_finca: number; nombre_finca: string; propietario: string;
  provincia: string; distrito: string; corregimiento: string; lat: number | null; lng: number | null; con_limite?: boolean;
  estado_finca: string; en_alquiler: boolean;
  id_potrero: number | null; potrero: string; pasto: string; calidad: number | null;
  hectareas: number; capacidad_ua: number; dias_descanso: number; cabezas: number;
  ocupado_desde: string | null; descanso_desde: string | null;
  estado: EstadoLeche; dias: number | null; faltan: number | null; listo_el: string | null;
}

/** Estados en orden fijo (color de la paleta categórica de los informes). */
export const ESTADOS_LECHE: { clave: EstadoLeche; texto: string; color: string; icono: string }[] = [
  { clave: 'disponible', texto: 'Disponible', color: '#00b894', icono: '✅' },
  { clave: 'descanso', texto: 'En descanso', color: '#f2a600', icono: '⏳' },
  { clave: 'ocupado', texto: 'Ocupado', color: '#257de0', icono: '🐄' },
  { clave: 'no_disponible', texto: 'No disponible', color: '#9ca3af', icono: '⛔' }
];
const ORDEN: Record<EstadoLeche, number> = { disponible: 0, descanso: 1, ocupado: 2, no_disponible: 3 };

/**
 * Informe de lechería: fincas y potreros con pasto apto para lechería y su
 * estado (disponible, en descanso, ocupado, no disponible). Todos los usuarios
 * ven las fincas de su capítulo; el superadmin, todas o un capítulo.
 */
@Component({
  selector: 'app-reporte-lecheria',
  standalone: true,
  imports: [CommonModule, FormsModule, IaBotonComponent, LecheriaResultadosComponent, MapaFincaLecheriaComponent, UaAyudaComponent],
  templateUrl: './reporte-lecheria.component.html',
  styleUrls: ['../reporte-produccion/reporte-produccion.component.scss', './reporte-lecheria.component.scss']
})
export class ReporteLecheriaComponent implements OnInit {
  private readonly api = environment.apiUrl;
  readonly hoy = hoyLocal();
  readonly estados = ESTADOS_LECHE;

  /** Pestaña: resultados de la leche (primero) o estado de los potreros. */
  pestana = signal<'resultados' | 'potreros'>('resultados');
  cargando = signal(true);
  error = signal('');
  modo = signal<'global' | 'capitulo'>('capitulo');
  capitulos = signal<{ id_capitulo: number; nombre_capitulo: string }[]>([]);
  private filas = signal<Fila[]>([]);

  // ---------- Filtros ----------
  fCapitulo = signal('');
  fEstado = signal<EstadoLeche | ''>('');
  fProvincia = signal('');
  fPasto = signal('');
  fAlquiler = signal(false);
  buscar = signal('');

  provincias = computed(() => [...new Set(this.filas().map(f => f.provincia))].sort());
  // pasto puede venir vacío (finca sin pasto registrado): no debe romper la pantalla
  pastos = computed(() => [...new Set(this.filas().flatMap(f => (f.pasto || '').split(', ').filter(Boolean)))].sort());

  /** Filas con todos los filtros salvo el estado (para los indicadores). */
  private base = computed(() => {
    const q = this.buscar().trim().toLowerCase();
    return this.filas().filter(f =>
      (!this.fProvincia() || f.provincia === this.fProvincia()) &&
      (!this.fPasto() || (f.pasto || '').split(', ').includes(this.fPasto())) &&
      (!this.fAlquiler() || f.en_alquiler) &&
      (!q || `${f.nombre_finca} ${f.propietario} ${f.potrero} ${f.distrito} ${f.corregimiento}`.toLowerCase().includes(q))
    );
  });

  lista = computed(() => this.base()
    .filter(f => !this.fEstado() || f.estado === this.fEstado())
    .sort((a, b) => ORDEN[a.estado] - ORDEN[b.estado]
      || (a.estado === 'descanso' ? (a.faltan ?? 9999) - (b.faltan ?? 9999) : 0)
      || a.nombre_finca.localeCompare(b.nombre_finca) || a.potrero.localeCompare(b.potrero)));

  kpis = computed(() => {
    const b = this.base();
    const de = (e: EstadoLeche) => b.filter(f => f.estado === e);
    const ha = (l: Fila[]) => l.reduce((s, f) => s + f.hectareas, 0);
    const descanso = de('descanso').filter(f => f.listo_el).sort((x, y) => (x.listo_el! < y.listo_el! ? -1 : 1));
    return {
      total: b.length, fincas: new Set(b.map(f => f.id_finca)).size, ha: ha(b),
      porEstado: this.estados.map(e => ({ ...e, n: de(e.clave).length, ha: ha(de(e.clave)) })),
      reses: de('ocupado').reduce((s, f) => s + f.cabezas, 0),
      capacidadLibre: de('disponible').reduce((s, f) => s + f.capacidad_ua, 0),
      proximo: descanso[0] || null,
      alquiler: new Set(b.filter(f => f.en_alquiler).map(f => f.id_finca)).size
    };
  });

  private readonly ia = inject(IaService);
  /** Indicadores y potreros que se ven (sin nombres de propietarios) para que la IA los explique. */
  explicarIA = () => {
    const k = this.kpis();
    const r = (n: number) => Math.round((Number(n) || 0) * 10) / 10;
    return this.ia.resumen('lecheria', {
      indicadores: { terrenos: k.total, fincas: k.fincas, hectareas: r(k.ha), reses_en_ocupados: k.reses, capacidad_libre_ua: r(k.capacidadLibre), fincas_en_alquiler: k.alquiler,
        por_estado: k.porEstado.map(e => ({ estado: e.clave, terrenos: e.n, hectareas: r(e.ha) })),
        proximo_en_salir_de_descanso: k.proximo ? { finca: k.proximo.nombre_finca, potrero: k.proximo.potrero, listo_el: k.proximo.listo_el } : null },
      potreros: this.lista().slice(0, 60).map(f => ({ finca: f.nombre_finca, potrero: f.potrero, estado: f.estado, pasto: f.pasto, hectareas: f.hectareas,
        capacidad_ua: f.capacidad_ua, reses: f.cabezas, faltan_dias_descanso: f.faltan, listo_el: f.listo_el, en_alquiler: f.en_alquiler || undefined }))
    });
  };

  ngOnInit(): void {
    this.cargar();
  }

  async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set('');
    try {
      const q = new URLSearchParams();
      if (this.fCapitulo()) q.set('capitulo', this.fCapitulo());
      const token = localStorage.getItem('agro_session_token');
      const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
      const r = await fetch(`${this.api}/reportes/lecheria?${q}`, { headers });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.message || 'No se pudo cargar el informe.');
      this.modo.set(d.modo || 'capitulo');
      if (d.capitulos?.length) this.capitulos.set(d.capitulos);
      this.filas.set(d.filas || []);
    } catch (e: any) {
      this.error.set(e.message);
      this.filas.set([]);
    } finally {
      this.cargando.set(false);
    }
  }

  cambiarCapitulo(v: string): void {
    this.fCapitulo.set(v);
    this.cargar();
  }

  elegirEstado(e: EstadoLeche): void {
    this.fEstado.set(this.fEstado() === e ? '' : e);
  }

  limpiar(): void {
    this.fEstado.set(''); this.fProvincia.set(''); this.fPasto.set(''); this.fAlquiler.set(false); this.buscar.set('');
  }

  infoEstado(e: EstadoLeche) {
    return this.estados.find(x => x.clave === e)!;
  }

  /** Detalle del estado: días ocupado, días que faltan de descanso, etc. */
  detalle(f: Fila): string {
    switch (f.estado) {
      case 'ocupado':
        return `${f.cabezas} res${f.cabezas === 1 ? '' : 'es'}${f.ocupado_desde ? ' desde el ' + fechaCorta(f.ocupado_desde) : ''}`;
      case 'descanso':
        return f.faltan != null ? `faltan ${f.faltan} d · listo el ${fechaCorta(f.listo_el)}` : 'marcado En descanso';
      case 'disponible':
        return f.descanso_desde ? `descansó ${f.dias} d (pide ${f.dias_descanso})` : 'sin ganado registrado';
      default:
        return f.estado_finca === 'En venta' || f.estado_finca === 'Inutilizada' ? `finca ${f.estado_finca.toLowerCase()}` : 'potrero en venta o inutilizado';
    }
  }

  num(n: number, d = 1): string {
    return (Math.round(n * 10 ** d) / 10 ** d).toLocaleString('es-PA');
  }

  /** ¿La finca tiene punto o límite para abrir su mapa? */
  tieneMapa(f: Fila): boolean {
    return (f.lat != null && f.lng != null) || !!f.con_limite;
  }

  /** Finca abierta en el mapa emergente (null = cerrado). */
  mapaAbierto = signal<FincaMapaLecheria | null>(null);

  abrirMapa(f: Fila): void {
    const estados: FincaMapaLecheria['estados'] = {};
    for (const x of this.filas()) {
      if (x.id_finca === f.id_finca && x.id_potrero != null) {
        const e = this.infoEstado(x.estado);
        estados[x.id_potrero] = { texto: e.texto, color: e.color };
      }
    }
    this.mapaAbierto.set({
      id_finca: f.id_finca, nombre_finca: f.nombre_finca, lugar: `${f.distrito}, ${f.provincia}`,
      lat: f.lat, lng: f.lng, id_potrero: f.id_potrero, potrero: f.potrero, estados
    });
  }

  exportar(): void {
    const enc = ['Finca', 'Propietario', 'Provincia', 'Distrito', 'Corregimiento', 'Potrero', 'Pasto', 'Hectáreas', 'Capacidad (UA)', 'Reses', 'Estado', 'Detalle', 'Estado de la finca'];
    const filas = this.lista().map(f => [f.nombre_finca, f.propietario, f.provincia, f.distrito, f.corregimiento, f.potrero, f.pasto,
      this.num(f.hectareas, 2), this.num(f.capacidad_ua), f.cabezas, this.infoEstado(f.estado).texto, this.detalle(f), f.estado_finca]);
    const csv = [enc, ...filas].map(l => l.map(c => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = `informe-lecheria-${this.hoy}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
