import { Component, HostListener, OnInit, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { confirmar } from '../../core/avisos/avisos';

type TipoRaza = 'engorde' | 'postura' | 'ambos';
interface Referencia { clave: string; nombre: string; valor: number; inicial: number; grupo: string }
export interface RazaAve { id_raza: number; nombre: string; tipo: TipoRaza; descripcion: string | null; activo: boolean; lotes?: number }

/** Catálogo de razas o líneas de aves (Configuración). Escritura exclusiva de SUPERADMIN. */
@Component({
  selector: 'app-razas-aves',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './razas-aves.component.html',
  styleUrls: ['../capitulos/capitulos.component.scss'],
  styles: ['.ui-toolbar { display: flex; gap: .75rem; flex-wrap: wrap; align-items: center; } .ui-select { padding: .55rem .75rem; border-radius: 10px; border: 1px solid var(--border-color, rgba(148,163,184,.3)); background: var(--bg-input, transparent); color: inherit; font: inherit; }']
})
export class RazasAvesComponent implements OnInit {
  private readonly apiUrl = `${environment.apiUrl}/aves/razas`;
  readonly tipos: { v: TipoRaza; t: string }[] = [
    { v: 'engorde', t: '🍗 Engorde' }, { v: 'postura', t: '🥚 Postura (huevos)' }, { v: 'ambos', t: '🔁 Ambos (doble propósito)' }
  ];

  razas = signal<RazaAve[]>([]);
  loading = signal(false);
  guardando = signal(false);
  errorMsg = signal('');
  successMsg = signal('');
  filtroTexto = signal('');
  filtroTipo = signal<'' | TipoRaza>('');

  panelAbierto = signal(false);
  editandoId = signal<number | null>(null);
  nombre = signal('');
  tipo = signal<TipoRaza>('engorde');
  descripcion = signal('');
  activo = signal(true);

  razasFiltradas = computed(() => {
    const t = this.filtroTexto().toLowerCase().trim();
    const tipo = this.filtroTipo();
    return this.razas().filter(r => (!t || r.nombre.toLowerCase().includes(t)) && (!tipo || r.tipo === tipo));
  });

  // Referencias de aves (densidad, vacío sanitario, días a la venta)
  referencias = signal<Referencia[]>([]);
  refsEdit: Record<string, number | null> = {};
  refsMsg = signal('');
  refsError = signal('');
  guardandoRefs = signal(false);
  readonly gruposRefs = [{ g: 'galpones', t: 'Galeras' }, { g: 'engorde', t: 'Engorde' }, { g: 'mortalidad', t: 'Mortalidad' }];

  ngOnInit(): void { this.cargar(); this.cargarReferencias(); }

  refsGrupo(g: string): Referencia[] { return this.referencias().filter(r => r.grupo === g); }
  async cargarReferencias(): Promise<void> {
    try {
      const res = await fetch(`${environment.apiUrl}/aves/referencias`, { headers: this.headers(), cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudieron cargar las referencias.');
      this.referencias.set(Array.isArray(data) ? data : []);
      this.refsEdit = Object.fromEntries(this.referencias().map(r => [r.clave, r.valor]));
    } catch (e: any) { this.refsError.set(e.message || 'Error de conexión.'); }
  }
  refsIniciales(): void { this.refsEdit = Object.fromEntries(this.referencias().map(r => [r.clave, r.inicial])); }
  async guardarReferencias(): Promise<void> {
    this.guardandoRefs.set(true); this.refsError.set(''); this.refsMsg.set('');
    try {
      const res = await fetch(`${environment.apiUrl}/aves/referencias`, { method: 'PUT', headers: this.headers(), body: JSON.stringify(this.refsEdit) });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudieron guardar las referencias.');
      this.refsMsg.set(data?.message || 'Referencias guardadas.');
      await this.cargarReferencias();
    } catch (e: any) { this.refsError.set(e.message || 'Error de conexión.'); } finally { this.guardandoRefs.set(false); }
  }

  tipoTxt(t: TipoRaza): string { return this.tipos.find(x => x.v === t)?.t.replace(/ \(.*\)/, '') || t; }

  private headers(): Record<string, string> {
    const token = localStorage.getItem('agro_session_token');
    return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  }

  async cargar(): Promise<void> {
    this.loading.set(true);
    try {
      const res = await fetch(this.apiUrl, { headers: this.headers(), cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudieron cargar las razas.');
      this.razas.set(Array.isArray(data) ? data : []);
    } catch (e: any) {
      this.errorMsg.set(e.message || 'Error de conexión.');
    } finally {
      this.loading.set(false);
    }
  }

  abrir(r?: RazaAve): void {
    this.editandoId.set(r ? r.id_raza : null);
    this.nombre.set(r?.nombre || '');
    this.tipo.set(r?.tipo || 'engorde');
    this.descripcion.set(r?.descripcion || '');
    this.activo.set(r ? r.activo : true);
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
  onEscape(): void { if (this.panelAbierto()) this.cerrarPanel(); }

  async guardar(): Promise<void> {
    if (!this.nombre().trim()) { this.errorMsg.set('El nombre es obligatorio.'); return; }
    this.guardando.set(true);
    this.errorMsg.set('');
    const id = this.editandoId();
    try {
      const res = await fetch(id == null ? this.apiUrl : `${this.apiUrl}/${id}`, {
        method: id == null ? 'POST' : 'PUT',
        headers: this.headers(),
        body: JSON.stringify({ nombre: this.nombre(), tipo: this.tipo(), descripcion: this.descripcion(), activo: this.activo() })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo guardar la raza.');
      await this.cargar();
      this.successMsg.set(data?.message || 'Raza guardada.');
      this.guardando.set(false);
      this.cerrarPanel();
    } catch (e: any) {
      this.errorMsg.set(e.message || 'Error de conexión.');
      this.guardando.set(false);
    }
  }

  async eliminar(r: RazaAve): Promise<void> {
    if (!await confirmar(`¿Eliminar la raza «${r.nombre}»? Solo se puede si ningún lote la usa.`, { titulo: 'Eliminar raza', aceptar: 'Eliminar', peligro: true })) return;
    this.errorMsg.set('');
    this.successMsg.set('');
    try {
      const res = await fetch(`${this.apiUrl}/${r.id_raza}`, { method: 'DELETE', headers: this.headers() });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo eliminar la raza.');
      await this.cargar();
      this.successMsg.set(data?.message || 'Raza eliminada.');
    } catch (e: any) {
      this.errorMsg.set(e.message || 'Error de conexión.');
    }
  }
}
