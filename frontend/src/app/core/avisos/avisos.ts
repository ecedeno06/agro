import { signal } from '@angular/core';

/**
 * Avisos de la aplicación (reemplazan confirm() y alert() del navegador).
 *  - confirmar(msg): toast con Cancelar / Aceptar; devuelve Promise<boolean>.
 *  - avisar(msg, tipo): toast informativo que se cierra solo.
 *  - pedirMonto(msg): diálogo con un campo de dinero tipo cajero; Promise<number | null>.
 *  - pedirContrasena(msg): diálogo que pide la contraseña de la sesión; Promise<string | null>.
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
  /** Si existe, el diálogo pide la contraseña de la sesión. */
  clave?: { valor: string; error: string };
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
  if (valor && c.clave && !c.clave.valor) {
    c.clave.error = 'Escriba su contraseña.';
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

export interface OpcionesContrasena { titulo?: string; aceptar?: string; peligro?: boolean; }

/** Pide la contraseña de la sesión para confirmar una acción delicada (la verifica el servidor). null si cancela. */
export function pedirContrasena(mensaje: string, opciones: OpcionesContrasena = {}): Promise<string | null> {
  return new Promise<string | null>(resolver => {
    const clave = { valor: '', error: '' };
    confirmaciones.update(l => [...l, {
      id: ++secuencia,
      mensaje,
      titulo: opciones.titulo ?? 'Confirme con su contraseña',
      aceptar: opciones.aceptar ?? 'Confirmar',
      peligro: opciones.peligro ?? true,
      clave,
      resolver: ok => resolver(ok ? clave.valor : null)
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
