import { signal } from '@angular/core';

/**
 * Avisos de la aplicación (reemplazan confirm() y alert() del navegador).
 *  - confirmar(msg): toast con Cancelar / Aceptar; devuelve Promise<boolean>.
 *  - avisar(msg, tipo): toast informativo que se cierra solo.
 *  - pedirMonto(msg): diálogo con un campo de dinero tipo cajero; Promise<number | null>.
 *  - pedirIdentidad(msg): confirma con la contraseña o el código del autenticador (si tiene 2FA);
 *    Promise<{ password } | { codigo } | null>.
 * Los muestra <app-avisos>, montado una vez en AppComponent.
 */
export type TipoAviso = 'info' | 'exito' | 'error';

export interface Confirmacion {
  id: number;
  mensaje: string;
  titulo: string;
  aceptar: string;
  peligro: boolean;
  resolver: (v: boolean) => void;
  /** Si existe, el diálogo pide un monto (reemplaza a prompt()). */
  monto?: { valor: number | null; etiqueta: string; minimo: number; error: string };
  /** Si existe, el diálogo confirma la identidad: contraseña o código del autenticador. */
  clave?: { metodo: 'password' | 'codigo'; valor: string; codigo: string; con2FA: boolean; error: string };
}

export interface Toast { id: number; mensaje: string; tipo: TipoAviso; }

export interface OpcionesConfirmar { titulo?: string; aceptar?: string; peligro?: boolean; }

let secuencia = 0;
export const confirmaciones = signal<Confirmacion[]>([]);
export const toasts = signal<Toast[]>([]);

const PELIGRO = /\b(eliminar|anular|bloquear|quitar|revocar|remover|desasociar|cerrar)\b/i;

export function confirmar(mensaje: string, opciones: OpcionesConfirmar = {}): Promise<boolean> {
  return new Promise<boolean>(resolver => {
    const peligro = opciones.peligro ?? PELIGRO.test(mensaje);
    confirmaciones.update(l => [...l, {
      id: ++secuencia,
      mensaje,
      titulo: opciones.titulo ?? (peligro ? 'Confirmar acción' : 'Confirmar'),
      aceptar: opciones.aceptar ?? 'Aceptar',
      peligro,
      resolver
    }]);
  });
}

export function responder(c: Confirmacion, valor: boolean): void {
  if (valor && c.monto) {
    const v = Number(c.monto.valor);
    if (!Number.isFinite(v) || v < c.monto.minimo || v <= 0) {
      c.monto.error = `Indique un monto mayor que ${c.monto.minimo > 0 ? c.monto.minimo.toFixed(2) : '0'}.`;
      confirmaciones.update(l => [...l]); // repinta el error
      return;
    }
  }
  const k = c.clave;
  if (valor && k && (k.metodo === 'password' ? !k.valor : !/^\d{6}$/.test(k.codigo.replace(/\s+/g, '')))) {
    k.error = k.metodo === 'password' ? 'Escriba su contraseña.' : 'Escriba los 6 dígitos del autenticador.';
    confirmaciones.update(l => [...l]);
    return;
  }
  confirmaciones.update(l => l.filter(x => x.id !== c.id));
  c.resolver(valor);
}

export interface OpcionesMonto { titulo?: string; aceptar?: string; etiqueta?: string; valorInicial?: number | null; minimo?: number; }

/** Pide un monto con un campo tipo cajero (8 → 0.08, 87 → 0.87, 875 → 8.75). null si cancela. */
export function pedirMonto(mensaje: string, opciones: OpcionesMonto = {}): Promise<number | null> {
  return new Promise<number | null>(resolver => {
    const monto = { valor: opciones.valorInicial ?? null, etiqueta: opciones.etiqueta ?? 'Monto', minimo: opciones.minimo ?? 0, error: '' };
    confirmaciones.update(l => [...l, {
      id: ++secuencia,
      mensaje,
      titulo: opciones.titulo ?? 'Ingrese el monto',
      aceptar: opciones.aceptar ?? 'Aceptar',
      peligro: false,
      monto,
      resolver: ok => resolver(ok ? Number(monto.valor) : null)
    }]);
  });
}

export interface OpcionesIdentidad { titulo?: string; aceptar?: string; peligro?: boolean; /** El usuario tiene la verificación en dos pasos activa. */ con2FA?: boolean; }
export type Identidad = { password: string } | { codigo: string };

/**
 * Confirma una acción delicada con la contraseña de la sesión o, si el usuario tiene
 * el 2FA activo, con el código de su autenticador (lo verifica el servidor). null si cancela.
 */
export function pedirIdentidad(mensaje: string, opciones: OpcionesIdentidad = {}): Promise<Identidad | null> {
  return new Promise<Identidad | null>(resolver => {
    const clave = { metodo: 'password' as 'password' | 'codigo', valor: '', codigo: '', con2FA: !!opciones.con2FA, error: '' };
    confirmaciones.update(l => [...l, {
      id: ++secuencia,
      mensaje,
      titulo: opciones.titulo ?? 'Confirme que es usted',
      aceptar: opciones.aceptar ?? 'Confirmar',
      peligro: opciones.peligro ?? true,
      clave,
      resolver: ok => resolver(!ok ? null : clave.metodo === 'codigo' ? { codigo: clave.codigo.replace(/\s+/g, '') } : { password: clave.valor })
    }]);
  });
}

export function avisar(mensaje: string, tipo: TipoAviso = 'info', duracionMs = 4500): void {
  const id = ++secuencia;
  toasts.update(l => [...l, { id, mensaje, tipo }]);
  setTimeout(() => cerrarToast(id), duracionMs);
}

export function cerrarToast(id: number): void {
  toasts.update(l => l.filter(t => t.id !== id));
}
