import { Component, HostListener, OnInit, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { confirmar } from '../../core/avisos/avisos';

export interface Pasto {
  id: number;
  nombre: string;
  carga_ua_ha: number;
  dias_descanso: number;
  calidad: number;
  apto_leche: boolean;
  activo: boolean;
  total_fincas?: number;
}

type FormPasto = Omit<Pasto, 'id' | 'total_fincas'>;

/** Catálogo de pastos (Configuración). Escritura exclusiva de SUPERADMIN. */
@Component({
  selector: 'app-pastos',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './pastos.component.html',
  styleUrls: ['../capitulos/capitulos.component.scss']
})
export class PastosComponent implements OnInit {
  private readonly apiUrl = `${environment.apiUrl}/pastos`;

  pastos = signal<Pasto[]>([]);
  loading = signal(false);
  guardando = signal(false);
  errorMsg = signal('');
  successMsg = signal('');

  // Filtros por columna
  fNombre = signal('');
  fCalidad = signal<number | null>(null);
  fLeche = signal<'' | 'si' | 'no'>('');
  fEstado = signal<'' | 'activo' | 'inactivo'>('');

  panelAbierto = signal(false);
  editandoId = signal<number | null>(null);
  form = signal<FormPasto>(this.formVacio());

  pastosFiltrados = computed(() => {
    const t = this.fNombre().toLowerCase().trim();
    const cal = this.fCalidad();
    const leche = this.fLeche();
    const est = this.fEstado();
    return this.pastos().filter(p =>
      (!t || p.nombre.toLowerCase().includes(t)) &&
      (cal == null || p.calidad === cal) &&
      (!leche || (leche === 'si') === p.apto_leche) &&
      (!est || (est === 'activo') === p.activo)
    );
  });

  ngOnInit(): void {
    this.cargar();
  }

  private headers(): Record<string, string> {
    const token = localStorage.getItem('agro_session_token');
    return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  }

  private formVacio(): FormPasto {
    return { nombre: '', carga_ua_ha: 2, dias_descanso: 30, calidad: 2, apto_leche: false, activo: true };
  }

  calidadTexto(c: number): string {
    return c === 3 ? 'Alta' : c === 2 ? 'Media' : 'Baja';
  }

  async cargar(): Promise<void> {
    this.loading.set(true);
    try {
      const res = await fetch(this.apiUrl, { headers: this.headers(), cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudieron cargar los pastos.');
      this.pastos.set((Array.isArray(data) ? data : []).map((p: any) => ({
        ...p, id: Number(p.id), carga_ua_ha: Number(p.carga_ua_ha), dias_descanso: Number(p.dias_descanso),
        calidad: Number(p.calidad), total_fincas: Number(p.total_fincas || 0)
      })));
    } catch (e: any) {
      this.errorMsg.set(e.message || 'Error de conexión.');
    } finally {
      this.loading.set(false);
    }
  }

  limpiarFiltros(): void {
    this.fNombre.set(''); this.fCalidad.set(null); this.fLeche.set(''); this.fEstado.set('');
  }

  abrir(p?: Pasto): void {
    this.editandoId.set(p ? p.id : null);
    this.form.set(p
      ? { nombre: p.nombre, carga_ua_ha: p.carga_ua_ha, dias_descanso: p.dias_descanso, calidad: p.calidad, apto_leche: p.apto_leche, activo: p.activo }
      : this.formVacio());
    this.errorMsg.set('');
    this.successMsg.set('');
    this.panelAbierto.set(true);
  }

  cerrarPanel(): void {
    if (this.guardando()) return;
    this.panelAbierto.set(false);
    this.editandoId.set(null);
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.panelAbierto()) this.cerrarPanel();
  }

  campo<K extends keyof FormPasto>(k: K, v: FormPasto[K]): void {
    this.form.set({ ...this.form(), [k]: v });
  }

  async guardar(): Promise<void> {
    const f = this.form();
    if (!f.nombre.trim()) { this.errorMsg.set('El nombre es obligatorio.'); return; }
    this.guardando.set(true);
    this.errorMsg.set('');
    const id = this.editandoId();
    try {
      const res = await fetch(id == null ? this.apiUrl : `${this.apiUrl}/${id}`, {
        method: id == null ? 'POST' : 'PUT',
        headers: this.headers(),
        body: JSON.stringify({ ...f, carga_ua_ha: Number(f.carga_ua_ha), dias_descanso: Number(f.dias_descanso), calidad: Number(f.calidad) })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo guardar el pasto.');
      await this.cargar();
      this.successMsg.set(data?.message || 'Pasto guardado.');
      this.guardando.set(false);
      this.cerrarPanel();
    } catch (e: any) {
      this.errorMsg.set(e.message || 'Error de conexión.');
      this.guardando.set(false);
    }
  }

  async eliminar(p: Pasto): Promise<void> {
    if (!await confirmar(`¿Eliminar el pasto "${p.nombre}"?`)) return;
    this.errorMsg.set('');
    this.successMsg.set('');
    try {
      const res = await fetch(`${this.apiUrl}/${p.id}`, { method: 'DELETE', headers: this.headers() });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo eliminar el pasto.');
      await this.cargar();
      this.successMsg.set('Pasto eliminado.');
    } catch (e: any) {
      this.errorMsg.set(e.message || 'Error de conexión.');
    }
  }
}
