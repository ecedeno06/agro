import { Component, HostListener, OnInit, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { environment } from '../../../environments/environment';
import { authHeaders } from '../mis-cuotas/cuotas.shared';

type Situacion = 'al_dia' | 'atraso' | 'mora' | 'sin_cuota';

interface AsociadoSituacion {
  id_usuario: number;
  nombre: string;
  email: string;
  id_capitulo: number;
  nombre_capitulo: string;
  situacion: Situacion;
  deuda_vencida: number;
  meses_vencidos: number;
  mora_pendiente: number;
  saldo_favor: number;
  ultimo_pago: string | null;
}

interface Resumen {
  capitulos: { id_capitulo: number; nombre_capitulo: string }[];
  capitulos_sin_config: string[];
  totales: Record<Situacion, number>;
  asociados: AsociadoSituacion[];
}

/**
 * Tarjeta del dashboard: estado general de las cuotas (al día / atraso / mora)
 * en barras horizontales. Clic en una barra → detalle con ese filtro aplicado.
 * Solo se muestra a quien puede ver Tesorería (tesorero o superadmin).
 */
@Component({
  selector: 'app-cuotas-resumen',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './cuotas-resumen.component.html',
  styleUrls: ['./cuotas-resumen.component.scss']
})
export class CuotasResumenComponent implements OnInit {
  /** Estados en orden fijo, con su color de estado, ícono y texto (nunca solo color). */
  readonly estados: { clave: Situacion; texto: string; icono: string; color: string; ayuda: string }[] = [
    { clave: 'al_dia', texto: 'Al día', icono: '✓', color: '#0aac23', ayuda: 'Sin deuda vencida' },
    { clave: 'atraso', texto: 'Atraso', icono: '!', color: '#fbb315', ayuda: 'Deuda vencida, aún sin mora (en días de gracia)' },
    { clave: 'mora', texto: 'Mora', icono: '✕', color: '#dc3c3d', ayuda: 'Deuda vencida con cargo por mora' }
  ];

  visible = signal(false);
  cargando = signal(true);
  resumen = signal<Resumen | null>(null);
  hover = signal<Situacion | null>(null);

  total = computed(() => {
    const t = this.resumen()?.totales;
    return t ? t.al_dia + t.atraso + t.mora : 0;
  });
  maximo = computed(() => {
    const t = this.resumen()?.totales;
    return t ? Math.max(1, t.al_dia, t.atraso, t.mora) : 1;
  });

  // Detalle
  detalleAbierto = signal(false);
  fSituacion = signal<'' | Situacion>('');
  fNombre = signal('');
  fCapitulo = signal<number | null>(null);
  fMeses = signal('');
  detalle = computed(() => {
    const s = this.fSituacion(), n = this.fNombre().toLowerCase().trim(), c = this.fCapitulo(), m = this.fMeses();
    return (this.resumen()?.asociados || []).filter(a =>
      (!s || a.situacion === s) &&
      (!n || `${a.nombre} ${a.email}`.toLowerCase().includes(n)) &&
      (c == null || a.id_capitulo === c) &&
      (!m || this.cumpleNumero(a.meses_vencidos, m))
    ).sort((a, b) => b.deuda_vencida - a.deuda_vencida || a.nombre.localeCompare(b.nombre));
  });
  deudaDetalle = computed(() => this.detalle().reduce((s, a) => s + a.deuda_vencida, 0));

  async ngOnInit(): Promise<void> {
    try {
      const res = await fetch(`${environment.apiUrl}/tesoreria/resumen`, { headers: authHeaders(), cache: 'no-store' });
      if (!res.ok) return; // sin acceso a Tesorería: la tarjeta no se muestra
      this.resumen.set(await res.json());
      this.visible.set(true);
    } catch { /* sin conexión: no se muestra */ } finally {
      this.cargando.set(false);
    }
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.detalleAbierto()) this.detalleAbierto.set(false);
  }

  cantidad(s: Situacion): number {
    return this.resumen()?.totales?.[s] || 0;
  }

  porcentaje(s: Situacion): number {
    return this.total() ? Math.round((this.cantidad(s) / this.total()) * 100) : 0;
  }

  /** Largo de la barra respecto al estado con más asociados. */
  ancho(s: Situacion): number {
    return (this.cantidad(s) / this.maximo()) * 100;
  }

  info(s: Situacion | '') {
    return this.estados.find(e => e.clave === s);
  }

  abrirDetalle(s: Situacion | ''): void {
    this.fSituacion.set(s);
    this.fNombre.set('');
    this.fCapitulo.set(null);
    this.fMeses.set('');
    this.detalleAbierto.set(true);
  }

  private cumpleNumero(valor: number, filtro: string): boolean {
    const m = filtro.replace(/\s/g, '').match(/^(>=|<=|>|<)?(\d+)$/);
    if (!m) return true;
    const n = +m[2];
    switch (m[1]) {
      case '>': return valor > n;
      case '>=': return valor >= n;
      case '<': return valor < n;
      case '<=': return valor <= n;
      default: return valor === n;
    }
  }

  limpiarFiltros(): void {
    this.fSituacion.set(''); this.fNombre.set(''); this.fCapitulo.set(null); this.fMeses.set('');
  }
}
