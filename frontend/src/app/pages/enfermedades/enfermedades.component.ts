import { Component, HostListener, OnInit, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { confirmar } from '../../core/avisos/avisos';

type Especie = 'ave' | 'cerdo' | 'res';
export interface Enfermedad { id_enfermedad: number; nombre: string; especies: Especie[]; sintomas: string | null; notificable: boolean; activo: boolean; usos?: number }

/** Catálogo de enfermedades (Configuración). Escritura exclusiva de SUPERADMIN. */
@Component({
  selector: 'app-enfermedades',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './enfermedades.component.html',
  styleUrls: ['../capitulos/capitulos.component.scss'],
  styles: ['.ui-toolbar { display: flex; gap: .75rem; flex-wrap: wrap; align-items: center; } .ui-select { padding: .55rem .75rem; border-radius: 10px; border: 1px solid var(--border-color, rgba(148,163,184,.3)); background: var(--bg-input, transparent); color: inherit; font: inherit; } .esp-checks { display: flex; gap: 1rem; flex-wrap: wrap; } .esp-checks label { display: flex; gap: .35rem; align-items: center; } .notif { color: #ef4444; font-weight: 700; }']
})
export class EnfermedadesComponent implements OnInit {
  private readonly apiUrl = `${environment.apiUrl}/enfermedades`;
  readonly especies: { v: Especie; t: string }[] = [{ v: 'ave', t: '🐔 Aves' }, { v: 'cerdo', t: '🐖 Cerdos' }, { v: 'res', t: '🐄 Reses' }];

  lista = signal<Enfermedad[]>([]);
  loading = signal(false);
  guardando = signal(false);
  errorMsg = signal('');
  successMsg = signal('');
  filtroTexto = signal('');
  filtroEspecie = signal<'' | Especie>('');
  soloNotificables = signal(false);

  panelAbierto = signal(false);
  editandoId = signal<number | null>(null);
  nombre = signal('');
  marcadas = signal<Record<Especie, boolean>>({ ave: false, cerdo: false, res: false });
  sintomas = signal('');
  notificable = signal(false);
  activo = signal(true);

  filtradas = computed(() => {
    const t = this.filtroTexto().toLowerCase().trim();
    const e = this.filtroEspecie();
    const n = this.soloNotificables();
    return this.lista().filter(x => (!t || x.nombre.toLowerCase().includes(t) || (x.sintomas || '').toLowerCase().includes(t)) && (!e || x.especies.includes(e)) && (!n || x.notificable));
  });

  ngOnInit(): void { this.cargar(); }

  especiesTxt(e: Especie[]): string { return this.especies.filter(x => e.includes(x.v)).map(x => x.t).join(' · '); }

  private headers(): Record<string, string> {
    const token = localStorage.getItem('agro_session_token');
    return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  }

  async cargar(): Promise<void> {
    this.loading.set(true);
    try {
      const res = await fetch(this.apiUrl, { headers: this.headers(), cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudieron cargar las enfermedades.');
      this.lista.set(Array.isArray(data) ? data : []);
    } catch (e: any) {
      this.errorMsg.set(e.message || 'Error de conexión.');
    } finally {
      this.loading.set(false);
    }
  }

  abrir(x?: Enfermedad): void {
    this.editandoId.set(x ? x.id_enfermedad : null);
    this.nombre.set(x?.nombre || '');
    this.marcadas.set({ ave: !!x?.especies.includes('ave'), cerdo: !!x?.especies.includes('cerdo'), res: !!x?.especies.includes('res') });
    this.sintomas.set(x?.sintomas || '');
    this.notificable.set(!!x?.notificable);
    this.activo.set(x ? x.activo : true);
    this.errorMsg.set('');
    this.successMsg.set('');
    this.panelAbierto.set(true);
  }
  marcar(e: Especie, v: boolean): void { this.marcadas.update(m => ({ ...m, [e]: v })); }
  hayEspecie(): boolean { const m = this.marcadas(); return m.ave || m.cerdo || m.res; }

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
    const m = this.marcadas();
    try {
      const res = await fetch(id == null ? this.apiUrl : `${this.apiUrl}/${id}`, {
        method: id == null ? 'POST' : 'PUT',
        headers: this.headers(),
        body: JSON.stringify({
          nombre: this.nombre(), especies: (Object.keys(m) as Especie[]).filter(k => m[k]), sintomas: this.sintomas(),
          notificable: this.notificable(), activo: this.activo()
        })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo guardar la enfermedad.');
      await this.cargar();
      this.successMsg.set(data?.message || 'Enfermedad guardada.');
      this.guardando.set(false);
      this.cerrarPanel();
    } catch (e: any) {
      this.errorMsg.set(e.message || 'Error de conexión.');
      this.guardando.set(false);
    }
  }

  async eliminar(x: Enfermedad): Promise<void> {
    if (!await confirmar(`¿Borrar «${x.nombre}»? Solo se puede si ningún registro la usa.`, { titulo: 'Borrar enfermedad', aceptar: 'Borrar', peligro: true })) return;
    this.errorMsg.set('');
    this.successMsg.set('');
    try {
      const res = await fetch(`${this.apiUrl}/${x.id_enfermedad}`, { method: 'DELETE', headers: this.headers() });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo borrar.');
      await this.cargar();
      this.successMsg.set(data?.message || 'Enfermedad borrada.');
    } catch (e: any) {
      this.errorMsg.set(e.message || 'Error de conexión.');
    }
  }
}
