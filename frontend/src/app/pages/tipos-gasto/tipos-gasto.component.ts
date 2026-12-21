import { Component, OnInit, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { avisar, confirmar } from '../../core/avisos/avisos';

type Ambito = 'res' | 'produccion' | 'cerdo' | 'ave';
interface TipoGasto {
  id: number; ambito: Ambito; codigo: string; nombre: string; icono: string | null; grupo: string;
  unidad_sugerida: string | null; reparto_sugerido: 'iguales' | 'peso' | 'ua' | null;
  usa_jornales: boolean; sistema: boolean; orden: number; activo: boolean;
}

/**
 * Configuración › Tipos de gasto (solo superadmin).
 * Catálogo global de los tipos que el asociado elige al anotar un gasto de res,
 * un gasto compartido o un gasto de producción. No se borran: se desactivan.
 */
@Component({
  selector: 'app-tipos-gasto',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './tipos-gasto.component.html',
  styleUrls: ['./tipos-gasto.component.scss']
})
export class TiposGastoComponent implements OnInit {
  readonly ambitos: { v: Ambito; t: string; d: string; titulo: string; para: string }[] = [
    { v: 'res', t: '🐄 Reses', d: 'Gastos de una res y gastos compartidos.', titulo: 'Gastos de reses', para: 'reses' },
    { v: 'produccion', t: '🌾 Producción', d: 'Gastos de producción por ciclo o siembra.', titulo: 'Gastos de producción', para: 'producción' },
    { v: 'cerdo', t: '🐖 Cerdos', d: 'Gastos de un lote de Mis Cerdos.', titulo: 'Gastos de cerdos', para: 'cerdos' },
    { v: 'ave', t: '🐔 Aves', d: 'Gastos de un lote de Mis Aves.', titulo: 'Gastos de aves', para: 'aves' }
  ];
  /** Datos del ámbito elegido (título, descripción). */
  readonly ambitoSel = computed(() => this.ambitos.find(a => a.v === this.ambito()) || this.ambitos[0]);
  readonly grupos = [
    { v: 'alimento', t: 'Alimento' }, { v: 'salud', t: 'Salud' }, { v: 'transporte', t: 'Transporte' },
    { v: 'labores', t: 'Labores' }, { v: 'insumos', t: 'Insumos' }, { v: 'otro', t: 'Otro' }
  ];
  readonly repartos = [
    { v: 'iguales', t: 'Partes iguales' }, { v: 'peso', t: 'Por peso' }, { v: 'ua', t: 'Por unidad animal' }
  ];

  ambito = signal<Ambito>('res');
  todos = signal<TipoGasto[]>([]);
  cargando = signal(false);
  guardando = signal(false);
  busqueda = signal('');
  verInactivos = signal(true);

  // Formulario (crear / editar)
  editando = signal<TipoGasto | null>(null);
  fNombre = signal('');
  fIcono = signal('');
  fGrupo = signal('otro');
  fUnidad = signal('');
  fReparto = signal<string>('');
  fJornales = signal(false);
  fOrden = signal<number | null>(null);
  error = signal('');

  readonly delAmbito = computed(() => this.todos().filter(t => t.ambito === this.ambito()));
  readonly lista = computed(() => {
    const q = this.busqueda().trim().toLowerCase();
    return this.delAmbito().filter(t =>
      (this.verInactivos() || t.activo) &&
      (!q || [t.nombre, t.codigo, this.grupoTexto(t.grupo)].some(v => (v || '').toLowerCase().includes(q))));
  });
  readonly kpi = computed(() => {
    const l = this.delAmbito();
    return { total: l.length, activos: l.filter(t => t.activo).length, inactivos: l.filter(t => !t.activo).length, sistema: l.filter(t => t.sistema).length };
  });
  readonly codigoPrevio = computed(() => this.editando()?.codigo || this.codigoDe(this.fNombre()));

  ngOnInit(): void {
    this.cargar();
  }

  private headers(): Record<string, string> {
    const token = localStorage.getItem('agro_session_token');
    return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  }

  async cargar(): Promise<void> {
    this.cargando.set(true);
    try {
      const res = await fetch(`${environment.apiUrl}/tipos-gasto?todos=1`, { headers: this.headers(), cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudieron cargar los tipos de gasto.');
      this.todos.set(Array.isArray(data) ? data : []);
    } catch (e: any) {
      avisar(e.message || 'Error de conexión.', 'error');
    } finally {
      this.cargando.set(false);
    }
  }

  cambiarAmbito(a: Ambito): void {
    this.ambito.set(a);
    this.nuevo();
  }

  grupoTexto(v: string): string {
    return this.grupos.find(g => g.v === v)?.t || v;
  }
  repartoTexto(v: string | null): string {
    return this.repartos.find(r => r.v === v)?.t || '';
  }

  /** Igual que el servidor: minúsculas, sin tildes, con guion bajo. */
  private codigoDe(nombre: string): string {
    return (nombre || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
  }

  nuevo(): void {
    this.editando.set(null);
    this.fNombre.set(''); this.fIcono.set(''); this.fGrupo.set('otro'); this.fUnidad.set('');
    this.fReparto.set(this.ambito() === 'res' ? 'iguales' : ''); this.fJornales.set(false); this.fOrden.set(null);
    this.error.set('');
  }

  editar(t: TipoGasto): void {
    this.editando.set(t);
    this.fNombre.set(t.nombre); this.fIcono.set(t.icono || ''); this.fGrupo.set(t.grupo);
    this.fUnidad.set(t.unidad_sugerida || ''); this.fReparto.set(t.reparto_sugerido || '');
    this.fJornales.set(t.usa_jornales); this.fOrden.set(t.orden);
    this.error.set('');
    setTimeout(() => document.querySelector('.tg-form')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 0);
  }

  async guardar(): Promise<void> {
    const e = this.editando();
    if (!this.fNombre().trim()) { this.error.set('Escriba el nombre del tipo de gasto.'); return; }
    const cuerpo = {
      ambito: this.ambito(),
      nombre: this.fNombre(), icono: this.fIcono(), grupo: this.fGrupo(),
      unidad_sugerida: this.fUnidad(), reparto_sugerido: this.fReparto() || null,
      usa_jornales: this.fJornales(), orden: this.fOrden()
    };
    this.guardando.set(true);
    this.error.set('');
    try {
      const res = await fetch(`${environment.apiUrl}/tipos-gasto${e ? '/' + e.id : ''}`, {
        method: e ? 'PUT' : 'POST', headers: this.headers(), body: JSON.stringify(cuerpo)
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo guardar.');
      avisar(data?.message || 'Guardado.', 'exito');
      await this.cargar();
      this.nuevo();
    } catch (err: any) {
      this.error.set(err.message || 'Error de conexión.');
    } finally {
      this.guardando.set(false);
    }
  }

  async alternar(t: TipoGasto): Promise<void> {
    if (t.sistema && t.activo) return;
    if (t.activo) {
      let detalle = '';
      try {
        const r = await fetch(`${environment.apiUrl}/tipos-gasto/${t.id}/uso`, { headers: this.headers() });
        const u = await r.json().catch(() => null);
        if (r.ok && u) {
          const n = (u.gastos || 0) + (u.compras || 0);
          detalle = n ? ` Hay ${u.gastos} gasto(s)${u.compras ? ' y ' + u.compras + ' compra(s) compartida(s)' : ''} con este tipo: no cambian y lo siguen mostrando.` : ' Ningún gasto lo usa todavía.';
        }
      } catch { /* sin detalle */ }
      const ok = await confirmar(`¿Desactivar «${t.nombre}»? Ya no aparecerá al anotar gastos nuevos.${detalle}`,
        { titulo: 'Desactivar tipo de gasto', aceptar: 'Desactivar', peligro: true });
      if (!ok) return;
    }
    try {
      const res = await fetch(`${environment.apiUrl}/tipos-gasto/${t.id}/estado`, {
        method: 'PATCH', headers: this.headers(), body: JSON.stringify({ activo: !t.activo })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo cambiar el estado.');
      avisar(data?.message || 'Listo.', 'exito');
      await this.cargar();
      if (this.editando()?.id === t.id) this.nuevo();
    } catch (e: any) {
      avisar(e.message || 'Error de conexión.', 'error');
    }
  }
}
