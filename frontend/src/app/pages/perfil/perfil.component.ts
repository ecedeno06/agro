import { Component, signal, computed, inject, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { AvisoPrivacidadComponent } from '../privacidad/aviso-privacidad.component';
import { FormsModule } from '@angular/forms';
import { SessionService } from '../../core/services/session.service';
import { DireccionesComponent } from './direcciones/direcciones.component';
import { SelectorFotoComponent } from '../../core/components/selector-foto/selector-foto.component';
import { environment } from '../../../environments/environment';
import { dividirTelefono, combinarTelefono, CODIGO_TELEFONO_DEFECTO } from '../../core/utils/telefono.util';
import { confirmar } from '../../core/avisos/avisos';

type PaisTelefonoOpcion = { codigo_iso2: string; nombre: string; codigo_telefono: string | null };
type CategoriaOcupacionOpcion = { id: number; nombre_es: string; activo: boolean };
type OcupacionOpcion = { id: number; categoria_id: number; nombre_es: string; requiere_detalle: boolean; activo: boolean };

@Component({
  selector: 'app-perfil',
  standalone: true,
  imports: [CommonModule, FormsModule, DireccionesComponent, SelectorFotoComponent, RouterLink, AvisoPrivacidadComponent],
  templateUrl: './perfil.component.html',
  styleUrls: ['./perfil.component.scss']
})
export class PerfilComponent implements OnInit {
  private readonly sessionService = inject(SessionService);
  // Antes llegaba por @Input desde el dashboard; ahora se lee directo del servicio central.
  readonly user = this.sessionService.user;

  private readonly apiBaseUrl = environment.apiUrl;

  // Estados de carga e información para cuotas
  loadingCuotas = signal(false);
  errorCuotasMsg = signal('');
  successCuotasMsg = signal('');

  // Sección Cuotas
  cuotas = signal<any[]>([]);
  capitulos = signal<any[]>([]);
  selectedYear = signal<number>(new Date().getFullYear());
  selectedCapitulo = signal<number | null>(null);
  readonly availableYears = [2026, 2025, 2024, 2023];
  readonly mesesAno = [
    { numero: 1, nombre: 'Enero' },
    { numero: 2, nombre: 'Febrero' },
    { numero: 3, nombre: 'Marzo' },
    { numero: 4, nombre: 'Abril' },
    { numero: 5, nombre: 'Mayo' },
    { numero: 6, nombre: 'Junio' },
    { numero: 7, nombre: 'Julio' },
    { numero: 8, nombre: 'Agosto' },
    { numero: 9, nombre: 'Septiembre' },
    { numero: 10, nombre: 'Octubre' },
    { numero: 11, nombre: 'Noviembre' },
    { numero: 12, nombre: 'Diciembre' }
  ];

  // Formulario registrar pago
  readonly showRegistrarPago = signal(false);
  readonly nuevoPago = {
    id_capitulo: null as number | null,
    monto: 10.00,
    mes_periodo: new Date().getMonth() + 1,
    anio_periodo: new Date().getFullYear(),
    metodo_pago: 'Transferencia',
    referencia_pago: '',
    observaciones: ''
  };

  // --- Pestañas de la página de perfil ---
  readonly activeTab = signal<'perfil' | 'direcciones' | 'cuotas' | 'privacidad'>('perfil');

  // ---------- Privacidad (Ley 81) ----------
  readonly privacidad = signal<{ version_vigente: string; aceptado: boolean; aceptado_en: string | null; historial: { version: string; aceptado_en: string; revocado_en: string | null }[] } | null>(null);
  readonly verAviso = signal(false);
  readonly revocando = signal(false);
  readonly privacidadError = signal('');

  async abrirPrivacidad(): Promise<void> {
    this.activeTab.set('privacidad');
    this.privacidadError.set('');
    try {
      const token = localStorage.getItem('agro_session_token');
      const res = await fetch(`${this.apiBaseUrl}/privacidad/estado`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo consultar el estado de privacidad.');
      this.privacidad.set(data);
    } catch (e: any) {
      this.privacidadError.set(e.message || 'Error de conexión.');
    }
  }

  async revocarConsentimiento(): Promise<void> {
    if (!await confirmar('¿Revocar su consentimiento al aviso de privacidad?\n\nSin consentimiento no podrá seguir usando la plataforma: se cerrará su sesión y deberá aceptarlo de nuevo para entrar. La revocación no borra los datos ya registrados; para pedir su eliminación contacte al administrador de su capítulo.')) return;
    this.revocando.set(true);
    this.privacidadError.set('');
    try {
      const token = localStorage.getItem('agro_session_token');
      const res = await fetch(`${this.apiBaseUrl}/privacidad/revocar`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo revocar.');
      ['agro_session_token', 'agro_session_user', 'agro_session_start_time', 'agro_session_expires_in', 'agro_session_expires_at']
        .forEach(k => localStorage.removeItem(k));
      location.href = '/login';
    } catch (e: any) {
      this.privacidadError.set(e.message || 'Error de conexión.');
      this.revocando.set(false);
    }
  }

  // --- Edición de datos personales (ahora inline en la pestaña "Perfil", sin modal) ---
  readonly editLoading = signal(false);
  readonly editError = signal('');
  readonly editSuccess = signal('');

  readonly pageToast = signal('');
  readonly pageToastError = signal(false);
  private pageToastTimer: any = null;

  readonly paisesTelefono = signal<PaisTelefonoOpcion[]>([]);
  readonly telefonoCodigoPais = signal(CODIGO_TELEFONO_DEFECTO);

  readonly categoriasOcupacion = signal<CategoriaOcupacionOpcion[]>([]);
  readonly ocupacionesTodas = signal<OcupacionOpcion[]>([]);
  readonly categoriaOcupacionId = signal<number | null>(null);
  readonly ocupacionSeleccionadaId = signal<number | null>(null);
  readonly ocupacionEsManual = signal(false);

  readonly ocupacionesFiltradas = computed(() => {
    const catId = this.categoriaOcupacionId();
    if (!catId) return [];
    return this.ocupacionesTodas().filter(o => o.categoria_id === catId && o.activo !== false);
  });

  readonly editForm = {
    nombre: '',
    telefono: '',
    telefono_whatsapp: false,
    ocupacion: '',
    fecha_nacimiento: '',
    tipo_persona: 'natural',
    dni: ''
  };


  /** Carga (o recarga) el formulario con los datos actuales de la sesión. */
  inicializarFormularioPerfil(): void {
    const u = this.user();
    const { codigo, numero } = dividirTelefono(u?.telefono);
    this.telefonoCodigoPais.set(codigo);
    this.editForm.nombre = u?.nombre || '';
    this.editForm.telefono = numero;
    this.editForm.telefono_whatsapp = !!u?.telefonoWhatsapp;
    this.editForm.ocupacion = u?.ocupacion || '';
    this.editForm.fecha_nacimiento = (u?.fechaNacimiento || '').toString().substring(0, 10);
    this.editForm.tipo_persona = u?.tipoPersona || 'natural';
    this.editForm.dni = u?.dni || '';
    this.sincronizarOcupacionForm();
    this.editError.set('');
    this.editSuccess.set('');
  }

  async guardarPerfil(): Promise<void> {
    if (!this.editForm.nombre.trim() || this.editLoading()) return;

    this.editLoading.set(true);
    this.editError.set('');
    this.editSuccess.set('');

    try {
      const payload = { ...this.editForm, telefono: combinarTelefono(this.telefonoCodigoPais(), this.editForm.telefono) };
      const response = await fetch(`${this.apiBaseUrl}/usuarios/perfil`, {
        method: 'PUT',
        headers: this.getAuthHeaders(),
        body: JSON.stringify(payload)
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.message || 'Error al actualizar el perfil.');
      }

      // Fusiona lo devuelto por el backend con el usuario en sesión (conserva
      // campos que este formulario no toca, ej. avatar, twoFactorEnabled).
      this.sessionService.setUser({ ...this.user(), ...data.usuario });
      this.editSuccess.set('Perfil actualizado exitosamente.');
      this.showToast('✅ Datos guardados satisfactoriamente.');
    } catch (error: any) {
      this.editError.set(error.message || 'Error de conexión.');
    } finally {
      this.editLoading.set(false);
    }
  }

  // Determinar si el usuario logueado tiene el rol de Asociado ('aso')
  readonly esAsociado = computed(() => {
    const activeUser = this.user();
    if (!activeUser) return false;

    const roleValues = [
      activeUser.rol,
      activeUser.rolCodigo,
      activeUser.codigo_rol,
      activeUser.codigo
    ].map(r => String(r || '').trim().toLowerCase());

    return roleValues.some(r => r === 'aso' || r === 'asociado');
  });

  // Mapear el estado mensual de cuotas (Pagado o Pendiente)
  readonly cuotasMensuales = computed(() => {
    const listaCuotas = this.cuotas();
    return this.mesesAno.map(mes => {
      const pago = listaCuotas.find(c => 
        c.mes_periodo === mes.numero && 
        Number(c.anio_periodo) === Number(this.selectedYear()) &&
        (this.selectedCapitulo() === null || Number(c.id_capitulo) === Number(this.selectedCapitulo()))
      );
      return {
        ...mes,
        pagado: !!pago,
        detalle: pago || null
      };
    });
  });

  async ngOnInit(): Promise<void> {
    // El dashboard puede haber montado este componente con el snapshot de
    // localStorage antes de que termine de llegar el refresco real del
    // backend (fetchFreshUserProfile es async) — sin esto, el formulario se
    // inicializa con datos desactualizados (ej. una ocupación vieja que ya
    // no hace match con el catálogo).
    await this.sessionService.fetchFreshUserProfile().catch(() => {});
    this.inicializarFormularioPerfil();
    this.cargarPaisesTelefono();
    await this.cargarCatalogoOcupaciones();
    if (this.esAsociado()) {
      this.cargarCapitulos();
    }
  }

  async cargarPaisesTelefono(): Promise<void> {
    try {
      const res = await fetch(`${this.apiBaseUrl}/paises`, { headers: this.getAuthHeaders() });
      if (res.ok) this.paisesTelefono.set(await res.json());
    } catch (e) {
      console.error('Error al cargar códigos telefónicos de países:', e);
    }
  }

  async cargarCatalogoOcupaciones(): Promise<void> {
    try {
      const [resCat, resOcu] = await Promise.all([
        fetch(`${this.apiBaseUrl}/categorias-ocupacion`, { headers: this.getAuthHeaders() }),
        fetch(`${this.apiBaseUrl}/ocupaciones`, { headers: this.getAuthHeaders() })
      ]);
      if (resCat.ok) this.categoriasOcupacion.set(await resCat.json());
      if (resOcu.ok) this.ocupacionesTodas.set(await resOcu.json());
      this.sincronizarOcupacionForm();
    } catch (e) {
      console.error('Error al cargar catálogo de ocupaciones:', e);
    }
  }

  /** Busca en el catálogo un match exacto por nombre para el valor de texto libre guardado antes. */
  private sincronizarOcupacionForm(): void {
    const valor = (this.editForm.ocupacion || '').trim();
    if (!valor) {
      this.ocupacionEsManual.set(false);
      this.categoriaOcupacionId.set(null);
      this.ocupacionSeleccionadaId.set(null);
      return;
    }
    const norm = valor.toLowerCase();
    const match = this.ocupacionesTodas().find(o => o.nombre_es.trim().toLowerCase() === norm);
    if (match) {
      this.categoriaOcupacionId.set(match.categoria_id);
      this.ocupacionSeleccionadaId.set(match.id);
      this.ocupacionEsManual.set(false);
    } else {
      this.ocupacionEsManual.set(true);
      this.categoriaOcupacionId.set(null);
      this.ocupacionSeleccionadaId.set(null);
    }
  }

  onCategoriaOcupacionChange(id: number | null): void {
    this.categoriaOcupacionId.set(id);
    this.ocupacionSeleccionadaId.set(null);
    this.editForm.ocupacion = '';
  }

  onOcupacionChange(id: number | null): void {
    if (id === -1) {
      this.activarOcupacionManual();
      return;
    }
    this.ocupacionSeleccionadaId.set(id);
    const match = id != null ? this.ocupacionesFiltradas().find(o => o.id === id) : undefined;
    if (match?.requiere_detalle) {
      this.activarOcupacionManual();
      return;
    }
    this.editForm.ocupacion = match ? match.nombre_es : '';
  }

  private activarOcupacionManual(): void {
    this.ocupacionEsManual.set(true);
    this.ocupacionSeleccionadaId.set(-1);
    this.editForm.ocupacion = '';
  }

  volverASeleccionarOcupacion(): void {
    this.ocupacionEsManual.set(false);
    this.categoriaOcupacionId.set(null);
    this.ocupacionSeleccionadaId.set(null);
    this.editForm.ocupacion = '';
  }

  private getAuthHeaders(): Record<string, string> {
    const token = localStorage.getItem('agro_session_token');
    return {
      'Content-Type': 'application/json',
      ...(token ? { 'Authorization': `Bearer ${token}` } : {})
    };
  }

  async cargarCapitulos(): Promise<void> {
    try {
      const response = await fetch(`${this.apiBaseUrl}/cuotas/capitulos`, {
        headers: this.getAuthHeaders()
      });
      if (response.ok) {
        const data = await response.json();
        this.capitulos.set(data);
        if (data.length > 0) {
          this.selectedCapitulo.set(data[0].id_capitulo);
          this.nuevoPago.id_capitulo = data[0].id_capitulo;
          this.cargarCuotas();
        }
      }
    } catch (error) {
      console.error('Error al cargar capítulos asociados:', error);
    }
  }

  async cargarCuotas(): Promise<void> {
    this.loadingCuotas.set(true);
    this.errorCuotasMsg.set('');
    
    let url = `${this.apiBaseUrl}/cuotas?anio=${this.selectedYear()}`;
    if (this.selectedCapitulo()) {
      url += `&capitulo=${this.selectedCapitulo()}`;
    }

    try {
      const response = await fetch(url, {
        headers: this.getAuthHeaders()
      });
      if (!response.ok) {
        throw new Error('Error al obtener el historial de cuotas');
      }
      const data = await response.json();
      this.cuotas.set(data);
    } catch (error: any) {
      this.errorCuotasMsg.set(error.message || 'Error de conexión');
    } finally {
      this.loadingCuotas.set(false);
    }
  }

  async registrarPago(): Promise<void> {
    if (!this.nuevoPago.id_capitulo || !this.nuevoPago.monto || this.loadingCuotas()) return;
    this.loadingCuotas.set(true);
    this.errorCuotasMsg.set('');
    this.successCuotasMsg.set('');

    try {
      const response = await fetch(`${this.apiBaseUrl}/cuotas`, {
        method: 'POST',
        headers: this.getAuthHeaders(),
        body: JSON.stringify(this.nuevoPago)
      });

      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.message || 'Error al registrar pago de cuota.');
      }

      this.successCuotasMsg.set('Pago de cuota registrado con éxito.');
      this.showRegistrarPago.set(false);
      await this.cargarCuotas();
    } catch (error: any) {
      this.errorCuotasMsg.set(error.message || 'Error de red');
    } finally {
      this.loadingCuotas.set(false);
    }
  }

  // ==============================================
  // AVATAR (mismo patrón que el dropdown del dashboard)
  // ==============================================

  getUserInitials(): string {
    const u = this.user();
    if (!u) return '?';
    const nombre = (u.nombre || '').trim();
    const apellidos = (u.apellidos || '').trim();
    const first = nombre.charAt(0).toUpperCase();
    const second = apellidos ? apellidos.charAt(0).toUpperCase() : (nombre.charAt(1) || '').toUpperCase();
    return `${first}${second}` || '?';
  }

  /** El selector ya redujo/comprimió la imagen (canvas, máx. 300px, JPEG) antes de emitirla. */
  async onFotoPerfilCambiada(base64: string): Promise<void> {
    await this.uploadAvatar(base64);
  }

  /** El selector ya pidió confirmación antes de emitir esto. */
  async onFotoPerfilEliminada(): Promise<void> {
    await this.removeAvatar();
  }

  async confirmarQuitarAvatar(): Promise<void> {
    if (!await confirmar('¿Eliminar tu foto de perfil?')) return;
    await this.removeAvatar();
  }

  private async uploadAvatar(base64: string): Promise<void> {
    try {
      const res = await fetch(`${this.apiBaseUrl}/usuarios/avatar`, {
        method: 'PUT',
        headers: this.getAuthHeaders(),
        body: JSON.stringify({ avatar: base64 })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Error al guardar avatar.');

      const currentUser = this.user();
      if (currentUser) {
        this.sessionService.setUser({ ...currentUser, avatar: base64 });
      }
      this.showToast('✅ Foto de perfil actualizada.');
    } catch (err: any) {
      this.showToast(err.message || 'Error al subir imagen.', true);
    }
  }

  private async removeAvatar(): Promise<void> {
    try {
      const res = await fetch(`${this.apiBaseUrl}/usuarios/avatar`, {
        method: 'DELETE',
        headers: this.getAuthHeaders()
      });
      if (!res.ok) throw new Error('Error al eliminar avatar.');

      const currentUser = this.user();
      if (currentUser) {
        this.sessionService.setUser({ ...currentUser, avatar: null });
      }
      this.showToast('✅ Foto de perfil eliminada.');
    } catch (err: any) {
      this.showToast(err.message || 'Error al eliminar avatar.', true);
    }
  }

  private showToast(msg: string, isError = false): void {
    if (this.pageToastTimer) clearTimeout(this.pageToastTimer);
    this.pageToast.set(msg);
    this.pageToastError.set(isError);
    this.pageToastTimer = setTimeout(() => this.pageToast.set(''), 3500);
  }
}
