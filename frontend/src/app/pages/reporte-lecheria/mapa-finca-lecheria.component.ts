import { Component, ElementRef, EventEmitter, HostListener, Input, OnDestroy, OnInit, Output, ViewChild, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import * as L from 'leaflet';
import { environment } from '../../../environments/environment';
import { LatLng, leerPoligono } from '../../core/geo/potreros-geo';

/** Lo que el informe sabe de la fila tocada. */
export interface FincaMapaLecheria {
  id_finca: number;
  nombre_finca: string;
  lugar: string;
  lat: number | null;
  lng: number | null;
  /** Potrero de la fila (null = finca sin potreros). */
  id_potrero: number | null;
  potrero: string;
  /** Estado de lechería de cada potrero apto de la finca: id_potrero → {texto, color}. */
  estados: Record<number, { texto: string; color: string }>;
}

interface PotreroMapa { id_potrero: number; nombre: string; hectareas: number; poli: LatLng[]; pasto: string | null; apto_leche: boolean }

/**
 * Mapa emergente de una finca del informe de lechería: límite de la finca,
 * sus potreros (los aptos con el color de su estado) y botones para centrar,
 * etiquetas, maximizar, Waze, Google Maps y WhatsApp.
 */
@Component({
  selector: 'app-mapa-finca-lecheria',
  standalone: true,
  imports: [CommonModule],
  template: `
  <div class="mfl-fondo" (click)="cerrar.emit()">
    <div class="mfl-caja" [class.maxi]="maximizado()" (click)="$event.stopPropagation()" role="dialog" aria-modal="true" [attr.aria-label]="'Mapa de ' + finca.nombre_finca">
      <div class="mfl-cabeza">
        <div class="mfl-titulo">
          <strong>🏡 {{ finca.nombre_finca }}</strong>
          <span>{{ finca.lugar }}@if (finca.id_potrero) { · {{ finca.potrero }} }</span>
        </div>
        <button type="button" class="mfl-x" (click)="cerrar.emit()" title="Cerrar" aria-label="Cerrar">✕</button>
      </div>

      <div class="mfl-mapa-caja" [class.mf-sin-etiquetas]="!etiquetas()">
        <div #mapaEl class="mfl-mapa"></div>
        @if (cargando()) { <div class="mfl-aviso">Cargando el mapa…</div> }
        @else if (error()) { <div class="mfl-aviso error">{{ error() }}</div> }
        @else if (sinDibujo()) { <div class="mfl-aviso suave">La finca no tiene su límite dibujado; se muestra su punto.</div> }
      </div>

      <div class="mfl-botones">
        <button type="button" (click)="centrar()" title="Ver toda la finca">🎯 Centrar</button>
        @if (finca.id_potrero && potreroDibujado()) {
          <button type="button" (click)="verPotrero()" title="Acercar al potrero de la fila">🔍 Potrero</button>
        }
        <button type="button" [class.activo]="etiquetas()" (click)="alternarEtiquetas()" title="Mostrar u ocultar los nombres">🏷️ Etiquetas</button>
        <button type="button" (click)="alternarMaximizado()" [title]="maximizado() ? 'Volver al tamaño normal' : 'Pantalla completa'">{{ maximizado() ? '🗗 Reducir' : '⛶ Maximizar' }}</button>
        <span class="mfl-sep"></span>
        <button type="button" class="waze" [disabled]="!punto()" (click)="abrirWaze()" title="Abrir en Waze para llegar">🚗 Waze</button>
        <button type="button" [disabled]="!punto()" (click)="abrirGoogle()" title="Cómo llegar con Google Maps">📍 Google Maps</button>
        <button type="button" class="wa" [disabled]="!punto()" (click)="enviarWhatsApp()" title="Enviar la ubicación por WhatsApp">💬 WhatsApp</button>
      </div>

      @if (leyenda().length) {
        <div class="mfl-leyenda">
          @for (e of leyenda(); track e.texto) { <span><i [style.background]="e.color"></i>{{ e.texto }}</span> }
        </div>
      }
    </div>
  </div>
  `,
  styles: [`
    .mfl-fondo { position: fixed; inset: 0; z-index: 2000; background: rgba(2, 6, 23, .6); display: grid; place-items: center; padding: 16px; }
    .mfl-caja { width: min(920px, 100%); max-height: calc(100vh - 32px); display: flex; flex-direction: column; gap: 10px;
      background: var(--surface-color, #fff); color: var(--text-main); border: 1px solid var(--border-color); border-radius: 16px; padding: 14px; box-shadow: var(--shadow-xl); }
    .mfl-caja.maxi { width: 100%; height: 100%; max-height: none; border-radius: 0; }
    .mfl-fondo:has(.maxi) { padding: 0; }
    .mfl-cabeza { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
    .mfl-titulo { display: flex; flex-direction: column; gap: 2px; }
    .mfl-titulo strong { font-size: 1.05rem; }
    .mfl-titulo span { font-size: .82rem; color: var(--text-muted); }
    .mfl-x { border: 1px solid var(--border-color); background: transparent; color: inherit; border-radius: 10px; width: 34px; height: 34px; cursor: pointer; font-size: 1rem; }
    .mfl-mapa-caja { position: relative; flex: 1; min-height: 0; }
    .mfl-mapa { height: min(60vh, 520px); border-radius: 12px; overflow: hidden; }
    .maxi .mfl-mapa { height: 100%; min-height: 300px; }
    .maxi .mfl-mapa-caja { display: flex; flex-direction: column; } .maxi .mfl-mapa-caja > .mfl-mapa { flex: 1; }
    .mfl-aviso { position: absolute; left: 50%; top: 12px; transform: translateX(-50%); z-index: 500; background: rgba(15, 23, 42, .88); color: #fff;
      padding: 6px 12px; border-radius: 999px; font-size: .82rem; pointer-events: none; white-space: nowrap; }
    .mfl-aviso.error { background: #b91c1c; }
    .mfl-aviso.suave { top: auto; bottom: 12px; }
    .mfl-botones { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
    .mfl-botones button { border: 1px solid var(--border-color); background: var(--surface-raised, transparent); color: inherit; border-radius: 10px;
      padding: 7px 11px; font: inherit; font-size: .85rem; font-weight: 600; cursor: pointer; }
    .mfl-botones button:disabled { opacity: .45; cursor: not-allowed; }
    .mfl-botones button.activo { border-color: var(--primary-color); box-shadow: 0 0 0 1px var(--primary-color) inset; }
    .mfl-botones .waze { background: #33ccff; border-color: #33ccff; color: #0b2533; }
    .mfl-botones .wa { background: #25d366; border-color: #25d366; color: #06301a; }
    .mfl-sep { flex: 1; }
    .mfl-leyenda { display: flex; flex-wrap: wrap; gap: 12px; font-size: .78rem; color: var(--text-muted); }
    .mfl-leyenda i { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 5px; vertical-align: -1px; }
    @media (max-width: 600px) { .mfl-sep { display: none; } .mfl-mapa { height: 55vh; } }
  `]
})
export class MapaFincaLecheriaComponent implements OnInit, OnDestroy {
  @Input({ required: true }) finca!: FincaMapaLecheria;
  @Output() cerrar = new EventEmitter<void>();
  @ViewChild('mapaEl', { static: true }) mapaEl!: ElementRef<HTMLElement>;

  cargando = signal(true);
  error = signal('');
  sinDibujo = signal(false);
  maximizado = signal(false);
  etiquetas = signal(localStorage.getItem('mfl_etiquetas') !== '0');
  potreroDibujado = signal(false);
  /** Punto para llegar: el de la finca, o el centro de su límite. */
  punto = signal<LatLng | null>(null);
  leyenda = signal<{ texto: string; color: string }[]>([]);

  private mapa?: L.Map;
  private readonly host = inject(ElementRef<HTMLElement>);
  private limiteFinca: LatLng[] = [];
  private poliPotrero: LatLng[] = [];
  private todos: LatLng[] = [];

  async ngOnInit(): Promise<void> {
    // Encima de todo: fuera de contenedores con animación o transform
    document.body.appendChild(this.host.nativeElement);
    document.body.classList.add('pa-mapa-abierto');
    const calles = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '&copy; OpenStreetMap', maxZoom: 20, maxNativeZoom: 19 });
    const satelite = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { attribution: '&copy; Esri', maxZoom: 20, maxNativeZoom: 18 });
    const f = this.finca;
    this.mapa = L.map(this.mapaEl.nativeElement, { layers: [satelite] })
      .setView(f.lat != null && f.lng != null ? [f.lat, f.lng] : [8.4, -80.2], f.lat != null ? 15 : 7);
    this.mapa.attributionControl.setPrefix(false);
    L.control.layers({ '🛰️ Satélite': satelite, '🗺️ Calles': calles }).addTo(this.mapa);
    setTimeout(() => this.mapa?.invalidateSize(), 120);
    if (f.lat != null && f.lng != null) this.punto.set([f.lat, f.lng]);

    try {
      const token = localStorage.getItem('agro_session_token');
      const r = await fetch(`${environment.apiUrl}/reportes/lecheria/fincas/${f.id_finca}/mapa`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.message || 'No se pudo cargar el mapa de la finca.');
      this.dibujar(d.finca, (d.potreros || []).map((p: any) => ({ ...p, poli: leerPoligono(p.poligono) })));
    } catch (e: any) {
      this.error.set(e.message);
      if (this.punto()) L.marker(this.punto()!).addTo(this.mapa);
    } finally {
      this.cargando.set(false);
    }
  }

  ngOnDestroy(): void {
    document.body.classList.remove('pa-mapa-abierto');
    this.mapa?.remove();
  }

  private dibujar(fd: any, potreros: PotreroMapa[]): void {
    if (!this.mapa) return;
    const f = this.finca;
    this.limiteFinca = leerPoligono(fd?.poligono);
    if (this.limiteFinca.length >= 3) {
      L.polygon(this.limiteFinca, { color: '#ffffff', weight: 3, dashArray: '8 5', fill: false, interactive: false }).addTo(this.mapa);
      this.todos.push(...this.limiteFinca);
    }
    const usados = new Map<string, string>();
    for (const p of potreros.filter(x => x.poli.length >= 3)) {
      const est = f.estados[p.id_potrero];
      const color = est?.color || '#9ca3af';
      usados.set(est ? est.texto : 'No apto para leche', color);
      const elegido = p.id_potrero === f.id_potrero;
      const etiqueta = `${p.nombre}${est ? ' · ' + est.texto : ''}`;
      L.polygon(p.poli, { color: elegido ? '#ffffff' : color, weight: elegido ? 4 : 2, fillColor: color, fillOpacity: est ? 0.45 : 0.2 })
        .bindTooltip(etiqueta, { permanent: true, direction: 'center', className: 'mf-etiqueta-potrero', opacity: 1 })
        .bindPopup(`<b>${this.esc(p.nombre)}</b><br>${this.esc(p.pasto || 'Sin pasto')}${p.hectareas ? ' · ' + p.hectareas.toLocaleString('es-PA', { maximumFractionDigits: 2 }) + ' ha' : ''}` +
          `<br>${est ? this.esc(est.texto) : 'Pasto no apto para leche'}`)
        .addTo(this.mapa);
      this.todos.push(...p.poli);
      if (elegido) this.poliPotrero = p.poli;
    }
    this.potreroDibujado.set(this.poliPotrero.length >= 3);
    this.leyenda.set([...usados].map(([texto, color]) => ({ texto, color })));

    const base = this.limiteFinca.length >= 3 ? this.limiteFinca : this.todos;
    if (!this.punto() && base.length) {
      this.punto.set([base.reduce((s, x) => s + x[0], 0) / base.length, base.reduce((s, x) => s + x[1], 0) / base.length]);
    }
    if (!this.todos.length) {
      this.sinDibujo.set(!!this.punto());
      if (!this.punto()) this.error.set('Esta finca no tiene ubicación en el mapa.');
    }
    if (this.punto()) {
      L.marker(this.punto()!, { title: f.nombre_finca }).addTo(this.mapa);
    }
    if (this.potreroDibujado()) this.verPotrero(); else this.centrar();
  }

  centrar(): void {
    if (!this.mapa) return;
    if (this.todos.length) this.mapa.fitBounds(L.latLngBounds(this.todos), { padding: [30, 30], maxZoom: 17 });
    else if (this.punto()) this.mapa.setView(this.punto()!, 15);
  }

  verPotrero(): void {
    if (this.mapa && this.poliPotrero.length >= 3) this.mapa.fitBounds(L.latLngBounds(this.poliPotrero), { padding: [40, 40], maxZoom: 18 });
  }

  alternarEtiquetas(): void {
    this.etiquetas.set(!this.etiquetas());
    localStorage.setItem('mfl_etiquetas', this.etiquetas() ? '1' : '0');
  }

  alternarMaximizado(): void {
    this.maximizado.set(!this.maximizado());
    setTimeout(() => this.mapa?.invalidateSize(), 150);
  }

  @HostListener('document:keydown.escape')
  alEscape(): void {
    if (this.maximizado()) { this.maximizado.set(false); setTimeout(() => this.mapa?.invalidateSize(), 150); }
    else this.cerrar.emit();
  }

  private ll(): string { const p = this.punto()!; return `${p[0].toFixed(6)},${p[1].toFixed(6)}`; }
  private waze(): string { return `https://waze.com/ul?ll=${this.ll()}&navigate=yes`; }
  private google(): string { return `https://www.google.com/maps/dir/?api=1&destination=${this.ll()}`; }

  abrirWaze(): void { if (this.punto()) window.open(this.waze(), '_blank', 'noopener'); }
  abrirGoogle(): void { if (this.punto()) window.open(this.google(), '_blank', 'noopener'); }

  enviarWhatsApp(): void {
    if (!this.punto()) return;
    const f = this.finca;
    const texto = `🏡 ${f.nombre_finca} (${f.lugar})` + (f.id_potrero ? `\n🌱 ${f.potrero}` : '') +
      `\n🚗 Waze: ${this.waze()}\n📍 Google Maps: https://www.google.com/maps?q=${this.ll()}`;
    const movil = /Android|iPhone|iPad/i.test(navigator.userAgent);
    window.open((movil ? 'https://wa.me/?text=' : 'https://web.whatsapp.com/send?text=') + encodeURIComponent(texto), '_blank', 'noopener');
  }

  private esc(t: string): string {
    return String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
  }
}
