import { Component, HostListener, OnInit, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { confirmar } from '../../core/avisos/avisos';

export interface Raza {
  id: number;
  nombre: string;
  activo: boolean;
  total_reses?: number;
}

/** Catálogo de razas bovinas (Configuración). Escritura exclusiva de SUPERADMIN. */
@Component({
  selector: 'app-razas',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './razas.component.html',
  styleUrls: ['../capitulos/capitulos.component.scss']
})
export class RazasComponent implements OnInit {
  private readonly apiUrl = `${environment.apiUrl}/razas`;

  razas = signal<Raza[]>([]);
  loading = signal(false);
  guardando = signal(false);
  errorMsg = signal('');
  successMsg = signal('');
  filtroTexto = signal('');

  panelAbierto = signal(false);
  editandoId = signal<number | null>(null);
  nombre = signal('');
  activo = signal(true);

  razasFiltradas = computed(() => {
    const t = this.filtroTexto().toLowerCase().trim();
    return this.razas().filter(r => !t || r.nombre.toLowerCase().includes(t));
  });

  ngOnInit(): void {
    this.cargar();
  }

  private headers(): Record<string, string> {
    const token = localStorage.getItem('agro_session_token');
    return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  }

  async cargar(): Promise<void> {
    this.loading.set(true);
    try {
      const res = await fetch(this.apiUrl, { headers: this.headers() });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudieron cargar las razas.');
      this.razas.set((Array.isArray(data) ? data : []).map((r: any) => ({ ...r, id: Number(r.id), total_reses: Number(r.total_reses || 0) })));
    } catch (e: any) {
      this.errorMsg.set(e.message || 'Error de conexión.');
    } finally {
      this.loading.set(false);
    }
  }

  abrir(r?: Raza): void {
    this.editandoId.set(r ? r.id : null);
    this.nombre.set(r?.nombre || '');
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
  onEscape(): void {
    if (this.panelAbierto()) this.cerrarPanel();
  }

  async guardar(): Promise<void> {
    if (!this.nombre().trim()) { this.errorMsg.set('El nombre es obligatorio.'); return; }
    this.guardando.set(true);
    this.errorMsg.set('');
    const id = this.editandoId();
    try {
      const res = await fetch(id == null ? this.apiUrl : `${this.apiUrl}/${id}`, {
        method: id == null ? 'POST' : 'PUT',
        headers: this.headers(),
        body: JSON.stringify({ nombre: this.nombre(), activo: this.activo() })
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

  async eliminar(r: Raza): Promise<void> {
    if (!await confirmar(`¿Eliminar la raza "${r.nombre}"?`)) return;
    this.errorMsg.set('');
    this.successMsg.set('');
    try {
      const res = await fetch(`${this.apiUrl}/${r.id}`, { method: 'DELETE', headers: this.headers() });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo eliminar la raza.');
      await this.cargar();
      this.successMsg.set('Raza eliminada.');
    } catch (e: any) {
      this.errorMsg.set(e.message || 'Error de conexión.');
    }
  }
}
