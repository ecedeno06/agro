import type { DatosRecibo } from '../../core/pdf/recibo-pago-pdf';
/** Tipos y utilidades compartidas entre Mis Cuotas y Tesorería. */

export interface MesCuota {
  anio: number;
  mes: number;
  cuota: number;
  mora: number;
  total: number;
  pagado: number;
  saldo: number;
  vencimiento: string;
  estado: 'pagado' | 'adelantado' | 'parcial' | 'parcial_vencido' | 'vencido' | 'por_vencer' | 'futuro' | 'sin_cuota';
  /** Pagos aplicados a este mes: id del pago y monto tomado de él. */
  aplicaciones?: { id_pago: number | string; monto: number }[];
}

export interface PagoCuota {
  id_pago: number;
  id_usuario: number;
  id_capitulo: number;
  monto: number;
  /** Monto que reportó el asociado, si tesorería lo corrigió al aprobar. */
  monto_reportado?: number | null;
  fecha_pago: string;
  metodo: string;
  referencia: string | null;
  canal: 'manual' | 'tesoreria' | 'pasarela';
  estado: 'por_verificar' | 'aprobado' | 'rechazado' | 'anulado';
  motivo_rechazo: string | null;
  observaciones: string | null;
  tiene_comprobante: boolean;
  tiene_recibo?: boolean;
  recibo_generado_en?: string | null;
  comprobante_tipo: string | null;
  nombre_asociado?: string;
  email_asociado?: string;
  nombre_revisor?: string | null;
  nombre_capitulo?: string;
  aplicacion?: { aplicado: { anio: number; mes: number; monto: number }[]; a_favor: number } | null;
}

export interface ResumenCuenta {
  deuda_vencida: number;
  meses_vencidos: number;
  mora_total: number;
  saldo_favor: number;
  total_pagado: number;
  por_verificar: number;
  proximo: { anio: number; mes: number; vencimiento: string; monto: number } | null;
  /** Último mes pagado sin huecos desde el inicio. */
  cubierto_hasta?: { anio: number; mes: number } | null;
  meses_adelantados?: number;
}

export interface EstadoCuenta {
  inicio: string | null;
  sin_cuota: boolean;
  motivo?: string;
  /** false mientras solo Tesorería aplica pagos (sin pasarela). */
  puede_reportar?: boolean;
  aviso_pagos?: string | null;
  config: { monto_mensual: number; dia_vencimiento: number; mora_tipo: string; mora_valor: number; dias_gracia: number } | null;
  meses: MesCuota[];
  pagos_detalle: PagoCuota[];
  resumen: ResumenCuenta;
  opciones: { clave: string; etiqueta: string; monto: number }[];
}

export const METODOS_PAGO = [
  { v: 'transferencia', t: 'Transferencia bancaria' },
  { v: 'ach', t: 'ACH' },
  { v: 'yappy', t: 'Yappy' },
  { v: 'deposito', t: 'Depósito' },
  { v: 'efectivo', t: 'Efectivo' },
  { v: 'cheque', t: 'Cheque' },
  { v: 'otro', t: 'Otro' }
];

export const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
export const MESES_LARGO = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

export const ESTADO_MES: Record<string, { t: string; c: string }> = {
  pagado: { t: 'Pagado', c: 'ok' },
  adelantado: { t: 'Adelantado', c: 'adelantado' },
  parcial: { t: 'Parcial', c: 'parcial' },
  parcial_vencido: { t: 'Parcial vencido', c: 'vencido' },
  vencido: { t: 'Vencido', c: 'vencido' },
  por_vencer: { t: 'Por vencer', c: 'pendiente' },
  futuro: { t: 'Futuro', c: 'futuro' },
  sin_cuota: { t: 'Sin cuota', c: 'futuro' }
};

export const ESTADO_PAGO: Record<string, { t: string; b: string }> = {
  por_verificar: { t: 'Por verificar', b: 'b-amber' },
  aprobado: { t: 'Aprobado', b: 'b-emerald' },
  rechazado: { t: 'Rechazado', b: 'b-slate' },
  anulado: { t: 'Anulado', b: 'b-slate' }
};

export const metodoTexto = (v: string) => METODOS_PAGO.find(m => m.v === String(v || '').toLowerCase())?.t || v;
export const mesTexto = (anio: number, mes: number) => `${MESES[mes - 1]} ${anio}`;

export function authHeaders(): Record<string, string> {
  const token = localStorage.getItem('agro_session_token');
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

/** Lee un archivo como data URL (base64), validando tipo y tamaño. */
export function leerArchivo(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!/^(image\/(png|jpe?g|webp|gif)|application\/pdf)$/i.test(file.type)) {
      reject(new Error('El comprobante debe ser una imagen (PNG, JPG, WEBP) o un PDF.'));
      return;
    }
    if (file.size > 3 * 1024 * 1024) {
      reject(new Error('El comprobante no puede pesar más de 3 MB.'));
      return;
    }
    const lector = new FileReader();
    lector.onload = () => resolve(String(lector.result));
    lector.onerror = () => reject(new Error('No se pudo leer el archivo.'));
    lector.readAsDataURL(file);
  });
}

/** Abre un comprobante (data URL) en una pestaña nueva. */
export function abrirComprobante(dataUrl: string): void {
  const [cab, b64] = dataUrl.split(',');
  const tipo = cab.match(/data:([^;]+)/)?.[1] || 'application/octet-stream';
  const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: tipo }));
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/** Datos del recibo PDF a partir de un pago (con su aplicación a cuotas). */
export function datosRecibo(p: PagoCuota, aplicacion = p.aplicacion): DatosRecibo {
  const canal = p.canal === 'tesoreria' ? 'Registrado por tesorería' : p.canal === 'pasarela' ? 'Pasarela de pago' : 'Reportado por el asociado';
  return {
    id_pago: p.id_pago, monto: p.monto, fecha_pago: p.fecha_pago, metodo: metodoTexto(p.metodo), referencia: p.referencia,
    canal, estado: p.estado, estadoTexto: ESTADO_PAGO[p.estado]?.t || p.estado, observaciones: p.observaciones,
    motivo: p.estado === 'aprobado' ? null : p.motivo_rechazo, asociado: p.nombre_asociado || '', email: p.email_asociado || null,
    capitulo: p.nombre_capitulo || '', revisor: p.nombre_revisor || null,
    aplicado: (aplicacion?.aplicado || []).map(a => ({ periodo: `${MESES_LARGO[a.mes - 1]} ${a.anio}`, monto: a.monto })),
    a_favor: aplicacion?.a_favor || 0
  };
}
