import { signal } from '@angular/core';

/**
 * Avisos de la aplicación (reemplazan confirm() y alert() del navegador).
 *  - confirmar(msg): toast con Cancelar / Aceptar; devuelve Promise<boolean>.
 *  - avisar(msg, tipo): toast informativo que se cierra solo.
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
  confirmaciones.update(l => l.filter(x => x.id !== c.id));
  c.resolver(valor);
}

export function avisar(mensaje: string, tipo: TipoAviso = 'info', duracionMs = 4500): void {
  const id = ++secuencia;
  toasts.update(l => [...l, { id, mensaje, tipo }]);
  setTimeout(() => cerrarToast(id), duracionMs);
}

export function cerrarToast(id: number): void {
  toasts.update(l => l.filter(t => t.id !== id));
}
