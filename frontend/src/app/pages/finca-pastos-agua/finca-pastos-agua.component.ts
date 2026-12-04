import { Component, Input, OnChanges, SimpleChanges, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';

interface PastoCatalogo { id: number; nombre: string; carga_ua_ha: number; dias_descanso: number; calidad: number; apto_leche: boolean; }
interface FilaPasto { id_pasto: number | null; hectareas: number | null; }
interface FilaFuente { tipo: string; nombre: string; permanente: boolean; latitud: number | null; longitud: number | null; }

/**
 * Pastos, fuentes hídricas y descanso de una finca (sub-pestaña de Mis Fincas).
 * Son los datos que usa la recomendación de "Mover hato".
 * Nota: se renderiza dentro del <form> de la finca, por eso no usa <form> propio
 * y bloquea Enter para no enviar el formulario padre.
 */
@Component({
  selector: 'app-finca-pastos-agua',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './finca-pastos-agua.component.html',
  styleUrls: ['./finca-pastos-agua.component.scss']
})
export class FincaPastosAguaComponent implements OnChanges {
  @Input() idFinca!: number;
  @Input() readOnly = false;

  readonly tiposFuente = [
    { v: 'rio', t: 'Río' }, { v: 'quebrada', t: 'Quebrada' }, { v: 'pozo', t: 'Pozo' },
    { v: 'ojo_de_agua', t: 'Ojo de agua' }, { v: 'reservorio', t: 'Reservorio / represa' },
    { v: 'acueducto', t: 'Acueducto' }, { v: 'otro', t: 'Otro' }
  ];

  catalogo = signal<PastoCatalogo[]>([]);
  pastos = signal<FilaPasto[]>([]);
  fuentes = signal<FilaFuente[]>([]);
  descansoDesde = signal('');
  resesActuales = signal(0);
  uaActuales = signal(0);
  tamano = signal<number | null>(null);
  puedeEditar = signal(false);

  cargando = signal(false);
  guardando = signal(false);
  error = signal('');
  exito = signal('');
  cambios = signal(false);

  bloqueado = computed(() => this.readOnly || !this.puedeEditar() || this.guardando());

  totalHectareas = computed(() => this.pastos().reduce((s, p) => s + (Number(p.hectareas) || 0), 0));
  /** Capacidad en UA (invierno) y verano (×0.7). */
  capacidad = computed(() => this.pastos().reduce((s, p) => {
    const c = this.catalogo().find(x => x.id === p.id_pasto);
    return s + (c ? c.carga_ua_ha * (Number(p.hectareas) || 0) : 0);
  }, 0));
  diasRequeridos = computed(() => {
    const ha = this.totalHectareas();
    if (!ha) return 0;
    return Math.round(this.pastos().reduce((s, p) => {
      const c = this.catalogo().find(x => x.id === p.id_pasto);
      return s + (c ? c.dias_descanso * (Number(p.hectareas) || 0) : 0);
    }, 0) / ha);
  });
  diasDescanso = computed(() => {
    const d = this.descansoDesde();
    if (!d || this.resesActuales() > 0) return null;
    return Math.floor((Date.now() - Date.parse(d + 'T00:00:00')) / 86400000);
  });
  hoy = new Date().toISOString().slice(0, 10);

  ngOnChanges(ch: SimpleChanges): void {
    if (ch['idFinca'] && this.idFinca) {
      this.cargarCatalogo();
      this.cargar();
    }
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
      if (!res.ok) throw new Error(data?.message || 'No se pudieron cargar los pastos de la finca.');
      this.aplicar(data);
    } catch (e: any) {
      this.error.set(e.message || 'Error de conexión.');
    } finally {
      this.cargando.set(false);
    }
  }

  private aplicar(data: any): void {
    this.pastos.set((data.pastos || []).map((p: any) => ({ id_pasto: Number(p.id_pasto), hectareas: Number(p.hectareas) })));
    this.fuentes.set((data.fuentes || []).map((f: any) => ({
      tipo: f.tipo, nombre: f.nombre || '', permanente: f.permanente !== false,
      latitud: f.latitud != null ? Number(f.latitud) : null, longitud: f.longitud != null ? Number(f.longitud) : null
    })));
    this.descansoDesde.set(data.descanso_desde || '');
    this.resesActuales.set(Number(data.reses_actuales || 0));
    this.uaActuales.set(Number(data.ua_actuales || 0));
    this.tamano.set(data.tamano != null ? Number(data.tamano) : null);
    if (data.puede_editar !== undefined) this.puedeEditar.set(!!data.puede_editar);
    this.cambios.set(false);
  }

  nombrePasto(id: number | null): PastoCatalogo | undefined {
    return this.catalogo().find(x => x.id === id);
  }

  /** Pastos aún no usados en otras filas (más el de la fila actual). */
  opcionesPasto(fila: FilaPasto): PastoCatalogo[] {
    const usados = new Set(this.pastos().filter(p => p !== fila).map(p => p.id_pasto));
    return this.catalogo().filter(c => !usados.has(c.id));
  }

  agregarPasto(): void {
    this.pastos.set([...this.pastos(), { id_pasto: null, hectareas: null }]);
    this.cambios.set(true);
  }
  quitarPasto(i: number): void {
    this.pastos.set(this.pastos().filter((_, j) => j !== i));
    this.cambios.set(true);
  }
  editarPasto(i: number, campo: keyof FilaPasto, valor: any): void {
    this.pastos.set(this.pastos().map((p, j) => (j === i ? { ...p, [campo]: valor } : p)));
    this.cambios.set(true);
  }

  agregarFuente(): void {
    this.fuentes.set([...this.fuentes(), { tipo: 'quebrada', nombre: '', permanente: true, latitud: null, longitud: null }]);
    this.cambios.set(true);
  }
  quitarFuente(i: number): void {
    this.fuentes.set(this.fuentes().filter((_, j) => j !== i));
    this.cambios.set(true);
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
    if (this.pastos().some(p => !p.id_pasto || !(Number(p.hectareas) > 0))) {
      this.error.set('Complete el tipo de pasto y las hectáreas (> 0) en todas las filas.');
      return;
    }
    this.guardando.set(true);
    this.error.set('');
    this.exito.set('');
    try {
      const res = await fetch(`${environment.apiUrl}/manejo-hato/fincas/${this.idFinca}`, {
        method: 'PUT',
        headers: this.headers(),
        body: JSON.stringify({ pastos: this.pastos(), fuentes: this.fuentes(), descanso_desde: this.descansoDesde() || null })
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
