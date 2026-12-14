import { Component, HostListener, OnInit, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { confirmar } from '../../core/avisos/avisos';
import { TerminosAdminComponent } from './terminos-admin.component';

export interface Capitulo {
  id_capitulo: number;
  nombre_capitulo: string;
  fecha_registro?: string | null;
  activo: boolean;
  direccion?: string | null;
  pagina_web?: string | null;
  dominio?: string | null;
  telefono_oficina?: string | null;
  aviso_opracion?: string | null;
  fecha_aviso_operacion?: string | null;
  notas?: string | null;
  id_pais?: number | null;
  pais_nombre?: string | null;
  pais_iso2?: string | null;
  total_usuarios?: number;
}

interface Pais { id: number; nombre: string; codigo_iso2: string; activo?: boolean; }

type FormCapitulo = Omit<Capitulo, 'id_capitulo' | 'total_usuarios' | 'fecha_registro' | 'pais_nombre' | 'pais_iso2'>;

/**
 * CRUD de Capítulos (Configuración). Exclusivo de SUPERADMIN: la ruta usa
 * superadminGuard y el backend valida rol activo + identidad firmada.
 */
@Component({
  selector: 'app-capitulos',
  standalone: true,
  imports: [CommonModule, FormsModule, TerminosAdminComponent],
  templateUrl: './capitulos.component.html',
  styleUrls: ['./capitulos.component.scss']
})
export class CapitulosComponent implements OnInit {
  private readonly apiUrl = `${environment.apiUrl}/capitulos`;

  capitulos = signal<Capitulo[]>([]);
  loading = signal(false);
  guardando = signal(false);
  errorMsg = signal('');
  successMsg = signal('');

  filtroTexto = signal('');
  filtroEstado = signal<'' | 'activo' | 'inactivo'>('');

  panelAbierto = signal(false);
  editandoId = signal<number | null>(null);
  form = signal<FormCapitulo>(this.formVacio());
  paises = signal<Pais[]>([]);

  /** Países activos, más el del capítulo en edición aunque se haya desactivado. */
  paisesOpciones = computed(() => {
    const actual = this.form().id_pais;
    return this.paises().filter(p => p.activo !== false || p.id === actual);
  });

  kpiTotal = computed(() => this.capitulos().length);
  kpiActivos = computed(() => this.capitulos().filter(c => c.activo).length);
  kpiInactivos = computed(() => this.capitulos().filter(c => !c.activo).length);
  kpiUsuarios = computed(() => this.capitulos().reduce((s, c) => s + (c.total_usuarios || 0), 0));

  capitulosFiltrados = computed(() => {
    const t = this.filtroTexto().toLowerCase().trim();
    const est = this.filtroEstado();
    return this.capitulos().filter(c => {
      if (est === 'activo' && !c.activo) return false;
      if (est === 'inactivo' && c.activo) return false;
      if (!t) return true;
      return [c.nombre_capitulo, c.pais_nombre, c.direccion, c.dominio, c.telefono_oficina, c.pagina_web, c.aviso_opracion, String(c.id_capitulo)]
        .some(v => (v || '').toLowerCase().includes(t));
    });
  });

  capituloEditando = computed(() => {
    const id = this.editandoId();
    return id == null ? null : this.capitulos().find(c => c.id_capitulo === id) || null;
  });

  ngOnInit(): void {
    this.cargar();
    this.cargarPaises();
  }

  async cargarPaises(): Promise<void> {
    try {
      const res = await fetch(`${environment.apiUrl}/paises`, { headers: this.headers() });
      const data = await res.json().catch(() => null);
      if (res.ok && Array.isArray(data)) {
        this.paises.set(data.map((p: any) => ({ ...p, id: Number(p.id) })));
      }
    } catch { /* el formulario avisa si no hay países */ }
  }

  /** Panamá por defecto en un capítulo nuevo, si está en el catálogo. */
  private paisPorDefecto(): number | null {
    const pa = this.paises().find(p => p.activo !== false && (p.codigo_iso2 || '').toUpperCase() === 'PA');
    return pa ? pa.id : null;
  }

  private headers(): Record<string, string> {
    const token = localStorage.getItem('agro_session_token');
    return {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    };
  }

  private formVacio(): FormCapitulo {
    return {
      nombre_capitulo: '',
      activo: true,
      direccion: '',
      pagina_web: '',
      dominio: '',
      telefono_oficina: '',
      aviso_opracion: '',
      fecha_aviso_operacion: '',
      notas: '',
      id_pais: null
    };
  }

  async cargar(): Promise<void> {
    this.loading.set(true);
    this.errorMsg.set('');
    try {
      const res = await fetch(this.apiUrl, { headers: this.headers() });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudieron cargar los capítulos.');
      this.capitulos.set((Array.isArray(data) ? data : []).map((c: any) => ({
        ...c,
        id_capitulo: Number(c.id_capitulo),
        total_usuarios: Number(c.total_usuarios || 0),
        id_pais: c.id_pais == null ? null : Number(c.id_pais),
        activo: c.activo !== false
      })));
    } catch (e: any) {
      this.errorMsg.set(e.message || 'Error de conexión.');
    } finally {
      this.loading.set(false);
    }
  }

  abrirNuevo(): void {
    this.editandoId.set(null);
    this.form.set({ ...this.formVacio(), id_pais: this.paisPorDefecto() });
    this.errorMsg.set('');
    this.successMsg.set('');
    this.panelAbierto.set(true);
  }

  abrirEditar(c: Capitulo): void {
    this.editandoId.set(c.id_capitulo);
    this.form.set({
      nombre_capitulo: c.nombre_capitulo || '',
      activo: c.activo,
      direccion: c.direccion || '',
      pagina_web: c.pagina_web || '',
      dominio: c.dominio || '',
      telefono_oficina: c.telefono_oficina || '',
      aviso_opracion: c.aviso_opracion || '',
      fecha_aviso_operacion: c.fecha_aviso_operacion ? String(c.fecha_aviso_operacion).slice(0, 10) : '',
      notas: c.notas || '',
      id_pais: c.id_pais ?? null
    });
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

  actualizarCampo<K extends keyof FormCapitulo>(campo: K, valor: FormCapitulo[K]): void {
    this.form.set({ ...this.form(), [campo]: valor });
  }

  async guardar(): Promise<void> {
    const f = this.form();
    if (!f.nombre_capitulo.trim()) {
      this.errorMsg.set('El nombre del capítulo es obligatorio.');
      return;
    }
    if (!f.id_pais) {
      this.errorMsg.set('Seleccione el país del capítulo.');
      return;
    }
    this.guardando.set(true);
    this.errorMsg.set('');
    const id = this.editandoId();
    try {
      const res = await fetch(id == null ? this.apiUrl : `${this.apiUrl}/${id}`, {
        method: id == null ? 'POST' : 'PUT',
        headers: this.headers(),
        body: JSON.stringify(f)
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo guardar el capítulo.');
      await this.cargar();
      this.successMsg.set(data?.message || 'Capítulo guardado.');
      this.guardando.set(false);
      this.cerrarPanel();
    } catch (e: any) {
      this.errorMsg.set(e.message || 'Error de conexión.');
      this.guardando.set(false);
    }
  }

  async alternarEstado(c: Capitulo): Promise<void> {
    const accion = c.activo ? 'desactivar' : 'activar';
    const aviso = c.activo && (c.total_usuarios || 0) > 0
      ? `\n\nTiene ${c.total_usuarios} usuario(s) con roles en este capítulo; dejará de aparecer para asignar nuevos roles.`
      : '';
    if (!await confirmar(`¿Deseas ${accion} el capítulo "${c.nombre_capitulo}"?${aviso}`)) return;

    this.errorMsg.set('');
    this.successMsg.set('');
    try {
      const res = await fetch(`${this.apiUrl}/${c.id_capitulo}`, {
        method: 'PUT',
        headers: this.headers(),
        body: JSON.stringify({ ...c, activo: !c.activo })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || `No se pudo ${accion} el capítulo.`);
      await this.cargar();
      this.successMsg.set(`Capítulo ${c.activo ? 'desactivado' : 'activado'}.`);
    } catch (e: any) {
      this.errorMsg.set(e.message || 'Error de conexión.');
    }
  }

  async eliminar(c: Capitulo): Promise<void> {
    if (!await confirmar(`¿Eliminar definitivamente el capítulo "${c.nombre_capitulo}"?\n\nSolo es posible si no tiene usuarios, roles, cuotas ni sesiones asociadas.`)) return;
    this.errorMsg.set('');
    this.successMsg.set('');
    try {
      const res = await fetch(`${this.apiUrl}/${c.id_capitulo}`, { method: 'DELETE', headers: this.headers() });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo eliminar el capítulo.');
      await this.cargar();
      this.successMsg.set('Capítulo eliminado.');
    } catch (e: any) {
      this.errorMsg.set(e.message || 'Error de conexión.');
    }
  }

  /** Ventana de los términos y condiciones de uso (versiones, borrador, publicar). */
  verTerminos = signal(false);

  // ---------- Parámetros del capítulo ----------
  paramCap = signal<Capitulo | null>(null);
  parametros = signal<{ clave: string; titulo: string; descripcion: string; tipo: string; defecto: any; valor: any; guardado: boolean; actualizado_por: string | null; actualizado_en: string | null }[] | null>(null);
  guardandoParam = signal(false);

  async abrirParametros(c: Capitulo): Promise<void> {
    this.paramCap.set(c);
    this.parametros.set(null);
    try {
      const res = await fetch(`${this.apiUrl}/${c.id_capitulo}/parametros`, { headers: this.headers(), cache: 'no-store' });
      const d = await res.json().catch(() => null);
      if (!res.ok) throw new Error(d?.message || 'No se pudieron cargar los parámetros.');
      this.parametros.set(d);
    } catch (e: any) {
      this.paramCap.set(null);
      this.errorMsg.set(e.message);
    }
  }

  async cambiarParametro(c: Capitulo, x: { clave: string; titulo: string; valor: any }, valor: boolean): Promise<void> {
    const ok = await confirmar(
      x.clave === 'terminos_activos'
        ? (valor ? 'Al entrar, los usuarios de ' + c.nombre_capitulo + ' deberán aceptar el aviso de privacidad y los términos de uso, y firmar con su nombre.'
                 : 'Los usuarios de ' + c.nombre_capitulo + ' ya no tendrán que aceptar los términos de uso (solo el aviso de privacidad).')
        : '¿Cambiar «' + x.titulo + '»?',
      { titulo: x.titulo, aceptar: valor ? 'Encender' : 'Apagar' });
    if (!ok) { this.parametros.set([...(this.parametros() || [])]); return; }
    this.guardandoParam.set(true);
    try {
      const res = await fetch(`${this.apiUrl}/${c.id_capitulo}/parametros/${x.clave}`, { method: 'PUT', headers: this.headers(), body: JSON.stringify({ valor }) });
      const d = await res.json().catch(() => null);
      if (!res.ok) throw new Error(d?.message || 'No se pudo guardar.');
      this.parametros.set(d.parametros);
    } catch (e: any) {
      this.errorMsg.set(e.message);
      this.parametros.set([...(this.parametros() || [])]);
    } finally {
      this.guardandoParam.set(false);
    }
  }
}
