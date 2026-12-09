import { Injectable, inject, signal } from '@angular/core';
import { environment } from '../../../environments/environment';
import { SessionService } from '../services/session.service';
import { Identidad } from '../avisos/avisos';

export type TipoAnuncio = 'info' | 'aviso' | 'urgente' | 'celebracion' | 'votacion';
export interface Anuncio {
  id: number; mensaje: string; tipo: TipoAnuncio; enlace: string | null; creado_por: number;
  inicio: string; fin: string; creado_en: string; desactivado_en: string | null; editado_en?: string | null;
  remitente: string; rol_remitente: string | null; desactivado_por_nombre: string | null;
  /** Teléfono del remitente si tiene WhatsApp (no viene en los anuncios propios de la cinta). */
  whatsapp_remitente?: string | null;
  /** Teléfono del remitente (para «Llamar»). */
  telefono_remitente?: string | null;
  estado: 'activo' | 'programado' | 'vencido' | 'desactivado';
  /** Solo en la cinta: el usuario es el creador o la administración del capítulo. */
  puede_desactivar?: boolean;
  // Votación (voto secreto: solo el conteo y el voto propio)
  opciones?: string[] | null;
  conteo?: number[];
  total_votos?: number;
  /** Índice de la opción que eligió el usuario (null = no ha votado). */
  mi_voto?: number | null;
  /** Solo en la cinta: el usuario es asociado del capítulo y puede votar. */
  puede_votar?: boolean;
  /** Quórum: usuarios del capítulo (padrón), % que votó, % mínimo y si se alcanzó. */
  miembros?: number; participacion?: number; quorum?: number; votos_necesarios?: number; quorum_alcanzado?: boolean; faltan_votos?: number;
}
/** Línea del registro de moderación (rechazados y publicados sin revisión de la IA). */
export interface RegistroModeracion {
  id: number; accion: 'crear' | 'editar'; resultado: 'rechazado' | 'sin_ia'; fuente: 'lista' | 'ia' | null; motivo: string | null;
  texto: string; id_anuncio: number | null; fecha: string; usuario: string; capitulo: string | null;
  id_usuario: number | null; id_capitulo: number | null;
}
/** Bloqueo de un usuario para publicar anuncios. */
export interface BloqueoAnuncios {
  id: number; id_usuario: number; id_capitulo: number | null; motivo: string; automatico: boolean;
  desde: string; hasta: string | null; levantado: string | null; estado: 'vigente' | 'vencido' | 'levantado';
  usuario: string; bloqueado_por: string; levantado_por: string; capitulo: string | null; puede_levantar: boolean;
}
/** Resultado del banco de pruebas de la IA (solo superadmin). */
export interface PruebaModeracion {
  umbral: number;
  filas: { grupo: 'normal' | 'ofensiva'; texto: string; lista: string | null; flagged: boolean; marcadas: string[]; categoria: string | null; maximo: number; bloqueada: boolean; correcta: boolean }[];
  umbrales: { umbral: number; normalesBloqueadas: number; ofensivasQuePasan: number }[];
}
export type UnidadDuracion = 'minutos' | 'horas' | 'dias';
export interface NuevoAnuncio { mensaje: string; tipo: TipoAnuncio; enlace: string; duracion: { cantidad: number; unidad: UnidadDuracion }; inicio: string; opciones?: string[]; quorum?: number; }

export const TIPOS_ANUNCIO: { v: TipoAnuncio; t: string; icono: string }[] = [
  { v: 'info', t: 'Información', icono: '📢' },
  { v: 'aviso', t: 'Aviso', icono: '⚠️' },
  { v: 'urgente', t: 'Urgente', icono: '🚨' },
  { v: 'celebracion', t: 'Celebración', icono: '🎉' },
  { v: 'votacion', t: 'Votación', icono: '🗳️' }
];
/** Opciones de una votación si no se escriben otras. */
export const OPCIONES_VOTACION = ['Sí', 'No', 'Me abstengo'];
export const iconoAnuncio = (t: TipoAnuncio) => TIPOS_ANUNCIO.find(x => x.v === t)?.icono || '📢';

/** "hace 5 min", "hace 2 d"… */
export function haceCuanto(iso: string): string {
  const ms = Date.now() - Date.parse(iso.length <= 16 ? iso + ':00-05:00' : iso);
  const min = Math.max(0, Math.round(ms / 60000));
  if (min < 1) return 'ahora';
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `hace ${h} h`;
  return `hace ${Math.round(h / 24)} d`;
}

/**
 * Anuncios del dashboard: los activos para la cinta (se refrescan cada 5 min)
 * y las acciones crear / desactivar. También abre la ventana rápida
 * "＋ Anunciar" de la barra superior.
 */
@Injectable({ providedIn: 'root' })
export class AnunciosService {
  private readonly api = `${environment.apiUrl}/anuncios`;
  readonly activos = signal<Anuncio[]>([]);
  readonly formularioAbierto = signal(false);
  /** Datos para precargar la ventana rápida (Duplicar). */
  readonly borrador = signal<{ mensaje: string; tipo: TipoAnuncio; enlace: string } | null>(null);
  /** Sube cuando cambia algo (para que la pantalla Anuncios recargue su lista). */
  readonly version = signal(0);
  private temporizador?: ReturnType<typeof setInterval>;
  private alVencer?: ReturnType<typeof setTimeout>;

  private headers(json = false): Record<string, string> {
    const token = localStorage.getItem('agro_session_token');
    return { ...(json ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  }
  private async pedir<T>(ruta: string, opciones: RequestInit = {}): Promise<T> {
    const r = await fetch(`${this.api}${ruta}`, { ...opciones, headers: this.headers(!!opciones.body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.message || 'No se pudo completar.');
    return d as T;
  }

  iniciar(): void {
    this.cargarActivos();
    clearInterval(this.temporizador);
    this.temporizador = setInterval(() => { if (!document.hidden) this.cargarActivos(); }, 5 * 60000);
  }
  detener(): void { clearInterval(this.temporizador); clearTimeout(this.alVencer); this.activos.set([]); }

  async cargarActivos(): Promise<void> {
    try {
      const lista = await this.pedir<Anuncio[]>('/activos');
      this.activos.set(lista);
      this.programarVencimiento(lista);
    } catch { /* la cinta es opcional */ }
  }
  /** Recarga la cinta justo cuando vence el anuncio más próximo (las fechas vienen en hora de Panamá). */
  private programarVencimiento(lista: Anuncio[]): void {
    clearTimeout(this.alVencer);
    const fines = lista.map(a => Date.parse(a.fin + ':00-05:00')).filter(t => Number.isFinite(t) && t > Date.now());
    if (!fines.length) return;
    const espera = Math.min(...fines) - Date.now() + 2000;
    if (espera < 5 * 60000) this.alVencer = setTimeout(() => this.cargarActivos(), espera);
  }
  lista(): Promise<{ anuncios: Anuncio[]; moderador: boolean; yo: number; puedeCrear: boolean; maxActivos: number; puedeVotacion?: boolean; bloqueo: { mensaje: string; hasta: string | null; automatico: boolean } | null }> {
    return this.pedir<any>('').then(d => { this.puedeVotacion.set(!!d.puedeVotacion); return d; });
  }

  moderacion(): Promise<{ registros: RegistroModeracion[]; global: boolean; iaConfigurada: boolean }> { return this.pedir('/moderacion'); }

  /** Vota (o cambia su voto) en una votación de la cinta. */
  async votar(id: number, opcion: number): Promise<{ message: string } & Partial<Anuncio>> {
    const r = await this.pedir<{ message: string } & Partial<Anuncio>>(`/${id}/votar`, { method: 'POST', body: JSON.stringify({ opcion }) });
    const { message, ...datos } = r;
    this.activos.update(l => l.map(a => a.id === id ? { ...a, ...datos } : a));
    this.version.update(v => v + 1);
    return r;
  }
  /** ¿El usuario puede crear votaciones? (administración, tesorería, superadmin). null = todavía no se sabe. */
  readonly puedeVotacion = signal<boolean | null>(null);

  bloqueos(): Promise<BloqueoAnuncios[]> { return this.pedir('/bloqueos'); }
  /** Usuarios para bloquear (su capítulo; superadmin, todos). */
  buscarUsuarios(q: string): Promise<{ id_usuario: number; nombre: string; id_capitulo: number | null; capitulos: string | null }[]> {
    return this.pedir(`/bloqueos/usuarios?q=${encodeURIComponent(q)}`);
  }
  async bloquear(d: { id_usuario: number; duracion: '7' | '30' | 'indefinido'; motivo: string; id_capitulo?: number | null; todos?: boolean }): Promise<string> {
    const r = await this.pedir<{ message: string }>('/bloqueos', { method: 'POST', body: JSON.stringify(d) });
    this.cambio();
    return r.message;
  }
  async levantarBloqueo(id: number): Promise<string> {
    const r = await this.pedir<{ message: string }>(`/bloqueos/${id}/levantar`, { method: 'POST', body: '{}' });
    this.cambio();
    return r.message;
  }

  probarIA(): Promise<PruebaModeracion> { return this.pedir('/moderacion/prueba', { method: 'POST', body: '{}' }); }

  async crear(a: NuevoAnuncio): Promise<string> {
    const d = await this.pedir<{ message: string }>('', { method: 'POST', body: JSON.stringify(a) });
    this.cambio();
    return d.message;
  }
  async editar(id: number, a: { mensaje: string; tipo: TipoAnuncio; enlace: string }): Promise<string> {
    const d = await this.pedir<{ message: string }>(`/${id}`, { method: 'PUT', body: JSON.stringify(a) });
    this.cambio();
    return d.message;
  }
  private readonly session = inject(SessionService);
  /** El usuario tiene la verificación en dos pasos: puede confirmar con el código del autenticador. */
  con2FA(): boolean { return !!this.session.user()?.twoFactorEnabled; }

  /** Requiere confirmar la identidad (contraseña o código del autenticador; lo verifica el servidor). */
  async desactivar(id: number, identidad: Identidad): Promise<string> {
    const d = await this.pedir<{ message: string }>(`/${id}/desactivar`, { method: 'POST', body: JSON.stringify(identidad) });
    this.cambio();
    return d.message;
  }
  private cambio(): void { this.version.update(v => v + 1); this.cargarActivos(); }
  /** Otro usuario publicó, editó o desactivó un anuncio del capítulo (aviso en tiempo real): recarga la cinta y la pantalla Anuncios. */
  refrescar(): void { this.cambio(); }
}
