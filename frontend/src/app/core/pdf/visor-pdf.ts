import { signal } from '@angular/core';

/**
 * Visor de PDF de la app: muestra un PDF generado en memoria (comprobantes,
 * recibos) en una ventana sobre la pantalla, con Descargar, Imprimir y Cerrar.
 * Lo muestra <app-visor-pdf>, montado una vez en AppComponent.
 */
export interface PdfAbierto { titulo: string; nombreArchivo: string; url: string; blob: Blob; }

export const pdfAbierto = signal<PdfAbierto | null>(null);

export function abrirVisorPdf(o: { titulo: string; nombreArchivo: string; blob: Blob }): void {
  cerrarVisorPdf();
  pdfAbierto.set({ titulo: o.titulo, nombreArchivo: o.nombreArchivo, url: URL.createObjectURL(o.blob), blob: o.blob });
}

export function cerrarVisorPdf(): void {
  const actual = pdfAbierto();
  if (actual) URL.revokeObjectURL(actual.url);
  pdfAbierto.set(null);
}
