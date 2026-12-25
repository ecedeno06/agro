import {
  AfterViewChecked, Component, EventEmitter, HostListener, Input, OnDestroy, OnInit, Output, computed, signal
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import * as L from 'leaflet';
import { environment } from '../../../environments/environment';
import { UaAyudaComponent } from '../../core/components/ua-ayuda.component';
import { confirmar } from '../../core/avisos/avisos';
import { pedirMonto } from '../../core/avisos/avisos';
import { MontoDirective } from '../../core/directives/monto.directive';

export interface ResHato {
  id_res: number;
  arete?: string | null;
  nombre?: string | null;
  peso_actual?: number | null;
  nombre_finca?: string | null;
}

interface Requisito { clave: string; estado: 'ok' | 'warn' | 'fail'; detalle: string; }

export interface PotreroCandidato {
  id_potrero: number;
  nombre: string;
  pasto: string;
  hectareas: number;
  color: string | null;
  reses_actuales: number;
  cumple: boolean;
  requisitos: Requisito[];
  dias_descanso: number | null;
  dias_requeridos: number;
  capacidad_ua: number;
  disponible_ua: number;
}

export interface Candidata {
  id_finca: number;
  nombre_finca: string;
  nombre_propietario?: string | null;
  propia: boolean;
  /** La finca de origen: el movimiento es entre sus potreros. */
  misma?: boolean;
  /** Potreros a los que puede entrar el hato (vacío = la finca es el potrero). */
  potreros: PotreroCandidato[];
  requisitos_finca: Requisito[];
  /** Potrero recomendado. */
  id_potrero: number | null;
  lat: number | null;
  lng: number | null;
  cumple: boolean;
  requisitos: Requisito[];
  hectareas_pasto: number;
  capacidad_ua: number;
  ua_actuales: number;
  disponible_ua: number;
  dias_descanso: number | null;
  dias_requeridos: number;
  calidad: number;
  distancia_recta_km: number | null;
  distancia_km: number | null;
  horas: number | null;
  jornadas: number | null;
  viajes: number | null;
  paradas_agua: number | null;
  puntaje: number;
  desglose?: { cercania: number; holgura: number; descanso: number; calidad: number };
}

interface Movimiento {
  id_movimiento: number;
  fecha: string;
  medio: 'pie' | 'camion';
  epoca: string;
  total_reses: number;
  total_ua: number;
  distancia_km: number;
  horas: number;
  jornadas: number | null;
  viajes: number | null;
  puntaje: number | null;
  costo_transporte: number | null;
  notas: string | null;
  creado_por?: number | null;
  finca_origen: string;
  finca_destino: string;
  potrero_origen?: string | null;
  potrero_destino?: string | null;
  nombre_usuario: string;
  reses: string | null;
}

type Vista = 'mover' | 'historial';

/**
 * Panel "Mover hato": recomienda la finca destino que cumple los requisitos
 * (pasto, agua, descanso, capacidad), calcula distancia y tiempo de recorrido,
 * ejecuta el movimiento y muestra el historial.
 */
@Component({
  selector: 'app-mover-hato',
  standalone: true,
  imports: [CommonModule, FormsModule, MontoDirective, UaAyudaComponent],
  templateUrl: './mover-hato.component.html',
  styleUrls: ['./mover-hato.component.scss']
})
export class MoverHatoComponent implements OnInit, AfterViewChecked, OnDestroy {
  /** Reses seleccionadas (vacío = solo historial). */
  @Input() reses: ResHato[] = [];
  @Input() vistaInicial: Vista = 'mover';
  @Output() cerrar = new EventEmitter<void>();
  /** Se emite tras mover el hato para que la lista se recargue. */
  @Output() movido = new EventEmitter<string>();
  /** Se emite cuando cambian datos que afectan la lista de reses (p. ej. gastos). */
  @Output() actualizado = new EventEmitter<void>();

  vista = signal<Vista>('mover');
  medio = signal<'pie' | 'camion'>('pie');
  epoca = signal<'verano' | 'invierno'>(this.epocaActual());

  cargando = signal(false);
  error = signal('');
  hato = signal<{ total: number; ua: number; proposito: string } | null>(null);
  origen = signal<{ id_finca: number; nombre_finca: string; lat: number | null; lng: number | null } | null>(null);
  parametros = signal<any>(null);
  candidatas = signal<Candidata[]>([]);
  seleccionada = signal<Candidata | null>(null);
  /** Potrero destino elegido dentro de la finca seleccionada. */
  idPotrero = signal<number | null>(null);
  potreroElegido = computed(() => {
    const c = this.seleccionada();
    return c?.potreros?.find(p => p.id_potrero === this.idPotrero()) || null;
  });
  /** Requisitos con el potrero elegido: los del potrero + los de la finca (agua, ubicación). */
  requisitosVista = computed(() => {
    const c = this.seleccionada();
    if (!c) return [];
    const p = this.potreroElegido();
    return p ? [...p.requisitos, ...(c.requisitos_finca || [])] : c.requisitos;
  });
  cumpleVista = computed(() => this.requisitosVista().every(r => r.estado !== 'fail'));
  faltaPotrero = computed(() => !!this.seleccionada()?.potreros?.length && !this.potreroElegido());

  // Filtros por columna (tabla de candidatas)
  fNombre = signal('');
  fCumple = signal<'' | 'si' | 'no'>('');
  fPropiedad = signal<'' | 'propia' | 'tercero'>('');
  fKm = signal('');

  candidatasFiltradas = computed(() => {
    const t = this.normalizar(this.fNombre());
    const cumple = this.fCumple();
    const prop = this.fPropiedad();
    const km = this.rango(this.fKm());
    return this.candidatas().filter(c => {
      if (t && !this.normalizar(`${c.nombre_finca} ${c.nombre_propietario || ''}`).includes(t)) return false;
      if (cumple === 'si' && !c.cumple) return false;
      if (cumple === 'no' && c.cumple) return false;
      if (prop === 'propia' && !c.propia) return false;
      if (prop === 'tercero' && c.propia) return false;
      if (km && (c.distancia_km == null || c.distancia_km < km.min || c.distancia_km > km.max)) return false;
      return true;
    });
  });
  totalCumplen = computed(() => this.candidatas().filter(c => c.cumple).length);

  // Confirmación
  fecha = signal(new Date().toISOString().slice(0, 10));
  costo = signal<number | null>(null);
  notas = signal('');
  ejecutando = signal(false);
  hoy = new Date().toISOString().slice(0, 10);

  // Historial
  movimientos = signal<Movimiento[]>([]);
  cargandoHistorial = signal(false);
  hFecha = signal('');
  hOrigen = signal('');
  hDestino = signal('');
  hMedio = signal<'' | 'pie' | 'camion'>('');
  hReses = signal('');
  movimientosFiltrados = computed(() => {
    const f = this.hFecha();
    const o = this.normalizar(this.hOrigen());
    const d = this.normalizar(this.hDestino());
    const m = this.hMedio();
    const r = this.normalizar(this.hReses());
    return this.movimientos().filter(x =>
      (!f || x.fecha.includes(f)) &&
      (!o || this.normalizar(x.finca_origen + ' ' + (x.potrero_origen || '')).includes(o)) &&
      (!d || this.normalizar(x.finca_destino + ' ' + (x.potrero_destino || '')).includes(d)) &&
      (!m || x.medio === m) &&
      (!r || this.normalizar(x.reses || '').includes(r))
    );
  });

  private mapa: L.Map | null = null;
  private capa: L.LayerGroup | null = null;
  private mapaPendiente = false;

  ngOnInit(): void {
    this.vista.set(this.reses.length ? this.vistaInicial : 'historial');
    if (this.reses.length) this.recomendar();
    if (this.vista() === 'historial') this.cargarHistorial();
  }

  ngAfterViewChecked(): void {
    if (this.mapaPendiente) {
      this.mapaPendiente = false;
      this.dibujarMapa();
    }
  }

  ngOnDestroy(): void {
    this.destruirMapa();
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.seleccionada()) { this.seleccionada.set(null); return; }
    if (!this.ejecutando()) this.cerrar.emit();
  }

  private headers(): Record<string, string> {
    const token = localStorage.getItem('agro_session_token');
    return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  }

  private normalizar(v: string): string {
    return (v || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
  }

  /** "10", ">10", "<10", "5-20" (km). */
  private rango(v: string): { min: number; max: number } | null {
    const s = (v || '').replace(/\s|km/gi, '').replace(',', '.');
    if (!s) return null;
    let m = s.match(/^(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/);
    if (m) return { min: Math.min(+m[1], +m[2]), max: Math.max(+m[1], +m[2]) };
    m = s.match(/^(>=|<=|>|<)?(\d+(?:\.\d+)?)$/);
    if (!m) return null;
    const n = +m[2];
    if (m[1] === '>' || m[1] === '>=') return { min: n, max: Infinity };
    if (m[1] === '<' || m[1] === '<=') return { min: -Infinity, max: n };
    return { min: n - 0.5, max: n + 0.5 };
  }

  /** En Panamá: verano (seco) de diciembre a abril. */
  private epocaActual(): 'verano' | 'invierno' {
    const mes = new Date().getMonth();
    return mes === 11 || mes <= 3 ? 'verano' : 'invierno';
  }

  cambiarVista(v: Vista): void {
    this.vista.set(v);
    if (v === 'historial') this.cargarHistorial();
    if (v === 'mover') this.mapaPendiente = true;
    else this.destruirMapa();
  }

  cambiarMedio(m: 'pie' | 'camion'): void {
    if (this.medio() === m) return;
    this.medio.set(m);
    this.recomendar();
  }

  cambiarEpoca(e: 'verano' | 'invierno'): void {
    if (this.epoca() === e) return;
    this.epoca.set(e);
    this.recomendar();
  }

  async recomendar(): Promise<void> {
    if (!this.reses.length) return;
    this.cargando.set(true);
    this.error.set('');
    const idSel = this.seleccionada()?.id_finca;
    try {
      const res = await fetch(`${environment.apiUrl}/manejo-hato/recomendar`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({ reses: this.reses.map(r => r.id_res), medio: this.medio(), epoca: this.epoca() })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo calcular la recomendación.');
      this.hato.set(data.hato);
      this.origen.set(data.origen ? { ...data.origen, id_finca: Number(data.origen.id_finca) } : null);
      this.parametros.set(data.parametros);
      this.candidatas.set(data.candidatas || []);
      const sel = idSel != null ? this.candidatas().find(c => c.id_finca === idSel) || null : null;
      const idPot = this.idPotrero();
      this.seleccionada.set(sel);
      this.idPotrero.set(sel ? (sel.potreros.some(p => p.id_potrero === idPot) ? idPot : sel.id_potrero) : null);
      this.mapaPendiente = true;
    } catch (e: any) {
      this.error.set(e.message || 'Error de conexión.');
    } finally {
      this.cargando.set(false);
    }
  }

  // ---------- Presentación ----------

  horasTexto(h: number | null): string {
    if (h == null) return '—';
    const hh = Math.floor(h);
    const mm = Math.round((h - hh) * 60);
    return hh ? `${hh} h${mm ? ` ${mm} min` : ''}` : `${mm} min`;
  }

  icono(estado: string): string {
    return estado === 'ok' ? '✅' : estado === 'warn' ? '⚠️' : '❌';
  }

  req(c: Candidata, clave: string): Requisito | undefined {
    return c.requisitos.find(r => r.clave === clave);
  }

  ranking(c: Candidata): number | null {
    if (!c.cumple) return null;
    return this.candidatas().filter(x => x.cumple).indexOf(c) + 1;
  }

  identificador(r: ResHato): string {
    return r.arete || r.nombre || `#${r.id_res}`;
  }

  elegir(c: Candidata): void {
    const sel = this.seleccionada()?.id_finca === c.id_finca ? null : c;
    this.seleccionada.set(sel);
    this.idPotrero.set(sel?.id_potrero ?? null);
    this.mapaPendiente = true;
  }

  nombrePotrero(c: Candidata): string {
    return c.potreros.find(p => p.id_potrero === c.id_potrero)?.nombre || '';
  }

  /** "Finca · potrero X" (o solo la finca si no tiene potreros). */
  lugar(finca: string, potrero?: string | null): string {
    return potrero ? `${finca} · potrero ${potrero}` : finca;
  }

  limpiarFiltros(): void {
    this.fNombre.set(''); this.fCumple.set(''); this.fPropiedad.set(''); this.fKm.set('');
  }

  // ---------- Mapa ----------

  private destruirMapa(): void {
    if (this.mapa) {
      this.mapa.remove();
      this.mapa = null;
      this.capa = null;
    }
  }

  private dibujarMapa(): void {
    const el = document.getElementById('mover-hato-mapa');
    const o = this.origen();
    if (!el || !o || o.lat == null || o.lng == null) return;

    if (!this.mapa || this.mapa.getContainer() !== el) {
      this.destruirMapa();
      this.mapa = L.map(el, { zoomControl: true, attributionControl: true });
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; OpenStreetMap contributors'
      }).addTo(this.mapa);
      this.capa = L.layerGroup().addTo(this.mapa);
    }
    this.capa!.clearLayers();

    const puntos: L.LatLngExpression[] = [[o.lat, o.lng]];
    const sel = this.seleccionada();
    const top = this.candidatas().filter(c => c.cumple).slice(0, 4);

    for (const c of this.candidatas()) {
      if (c.lat == null || c.lng == null) continue;
      const esSel = sel?.id_finca === c.id_finca;
      const esTop = top.includes(c);
      if (!esSel && !esTop && !c.cumple) {
        L.circleMarker([c.lat, c.lng], { radius: 5, color: '#94a3b8', weight: 1, fillColor: '#cbd5e1', fillOpacity: 0.7 })
          .bindTooltip(`${c.nombre_finca} (no cumple)`)
          .addTo(this.capa!);
        continue;
      }
      if (esTop || esSel) {
        L.polyline([[o.lat, o.lng], [c.lat, c.lng]], {
          color: esSel ? '#0f766e' : '#14b8a6', weight: esSel ? 4 : 2, opacity: esSel ? 0.95 : 0.6, dashArray: esSel ? undefined : '6 6'
        }).addTo(this.capa!);
        puntos.push([c.lat, c.lng]);
      }
      const rk = this.ranking(c);
      L.circleMarker([c.lat, c.lng], {
        radius: esSel ? 11 : 8,
        color: '#fff',
        weight: 2,
        fillColor: c.cumple ? (esSel ? '#0f766e' : '#14b8a6') : '#f59e0b',
        fillOpacity: 0.95
      })
        .bindTooltip(`${rk ? '#' + rk + ' · ' : ''}${c.nombre_finca} · ${c.distancia_km ?? '—'} km · ${this.horasTexto(c.horas)}`, { permanent: esSel || (rk != null && rk <= 4), direction: 'top', offset: [0, -8] })
        .on('click', () => this.elegir(c))
        .addTo(this.capa!);
    }

    L.circleMarker([o.lat, o.lng], { radius: 10, color: '#fff', weight: 2, fillColor: '#4f46e5', fillOpacity: 1 })
      .bindTooltip(`Origen: ${o.nombre_finca}`, { permanent: true, direction: 'bottom', offset: [0, 8] })
      .addTo(this.capa!);

    setTimeout(() => {
      if (!this.mapa) return;
      this.mapa.invalidateSize();
      if (puntos.length > 1) this.mapa.fitBounds(L.latLngBounds(puntos), { padding: [40, 40], maxZoom: 13 });
      else this.mapa.setView([o.lat!, o.lng!], 11);
    }, 0);
  }

  // ---------- Ejecutar ----------

  async confirmarMovimiento(): Promise<void> {
    const c = this.seleccionada();
    if (!c || this.faltaPotrero()) return;
    const p = this.potreroElegido();
    const destino = p ? (c.misma ? `el potrero ${p.nombre}` : `${c.nombre_finca}, potrero ${p.nombre}`) : c.nombre_finca;
    let forzar = false;
    if (!this.cumpleVista()) {
      const fallas = this.requisitosVista().filter(r => r.estado === 'fail').map(r => `• ${r.detalle}`).join('\n');
      if (!await confirmar(`${destino} NO cumple todos los requisitos:\n\n${fallas}\n\n¿Mover el hato de todas formas?`)) return;
      forzar = true;
    } else if (!await confirmar(`¿Mover ${this.reses.length} res(es) a ${destino}?` + (c.misma ? '' : `\n${c.distancia_km} km · ${this.horasTexto(c.horas)}`) +
      (this.costo() ? `\nCosto de transporte: ${Number(this.costo()).toFixed(2)} (se registrará como gasto en cada res)` : '\nSin costo de transporte: no se registrará gasto (podrá agregarlo luego desde el historial).'))) {
      return;
    }

    this.ejecutando.set(true);
    this.error.set('');
    try {
      const res = await fetch(`${environment.apiUrl}/manejo-hato/movimientos`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({
          reses: this.reses.map(r => r.id_res),
          id_finca_destino: c.id_finca,
          id_potrero_destino: p?.id_potrero ?? null,
          medio: this.medio(),
          epoca: this.epoca(),
          fecha: this.fecha(),
          costo_transporte: this.costo(),
          notas: this.notas(),
          forzar
        })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo mover el hato.');
      this.movido.emit(data?.message || 'Hato movido.');
    } catch (e: any) {
      this.error.set(e.message || 'Error de conexión.');
    } finally {
      this.ejecutando.set(false);
    }
  }

  // ---------- Historial ----------

  async cargarHistorial(): Promise<void> {
    this.cargandoHistorial.set(true);
    try {
      const res = await fetch(`${environment.apiUrl}/manejo-hato/movimientos`, { headers: this.headers(), cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo cargar el historial.');
      this.movimientos.set(Array.isArray(data) ? data : []);
    } catch (e: any) {
      this.error.set(e.message || 'Error de conexión.');
    } finally {
      this.cargandoHistorial.set(false);
    }
  }

  /** Registrar el costo de un traslado hecho sin costo: se reparte como gasto entre sus reses. */
  async agregarCosto(m: Movimiento): Promise<void> {
    const costo = await pedirMonto(
      `Traslado ${this.lugar(m.finca_origen, m.potrero_origen)} → ${this.lugar(m.finca_destino, m.potrero_destino)} (${m.fecha}).\nSe repartirá como gasto entre sus ${m.total_reses} res(es).`,
      { titulo: 'Costo de transporte', etiqueta: 'Costo total', aceptar: 'Registrar costo' }
    );
    if (costo == null) return;
    this.error.set('');
    try {
      const res = await fetch(`${environment.apiUrl}/manejo-hato/movimientos/${m.id_movimiento}/costo`, {
        method: 'PUT',
        headers: this.headers(),
        body: JSON.stringify({ costo_transporte: costo })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo registrar el costo.');
      await this.cargarHistorial();
      this.actualizado.emit();
    } catch (e: any) {
      this.error.set(e.message || 'Error de conexión.');
    }
  }
}
