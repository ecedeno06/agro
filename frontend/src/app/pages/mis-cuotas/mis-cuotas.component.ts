import { Component, HostListener, OnInit, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { environment } from '../../../environments/environment';
import { confirmar } from '../../core/avisos/avisos';
import { AdjuntoComprobanteComponent, Adjunto } from '../../core/adjuntos/adjunto-comprobante.component';
import {
  ESTADO_MES, ESTADO_PAGO, EstadoCuenta, MESES, MESES_LARGO, METODOS_PAGO, MesCuota, PagoCuota,
  abrirComprobante, authHeaders, leerArchivo, mesTexto, metodoTexto,
  datosRecibo
} from './cuotas.shared';

interface CapituloAso { id_capitulo: number; nombre_capitulo: string; inicio: string; }

/**
 * Mis Cuotas (asociado): estado de cuenta, meses con su estado, pagos
 * parciales y por adelantado, vista previa de cómo se aplica un pago y
 * reporte de pagos con comprobante (quedan por verificar del tesorero).
 */
import { MontoDirective } from '../../core/directives/monto.directive';
import { numeroRecibo, verDataUrlPdf, verReciboPago } from '../../core/pdf/recibo-pago-pdf';
@Component({
  selector: 'app-mis-cuotas',
  standalone: true,
  imports: [MontoDirective, CommonModule, FormsModule, RouterLink, AdjuntoComprobanteComponent],
  templateUrl: './mis-cuotas.component.html',
  styleUrls: ['./mis-cuotas.component.scss']
})
export class MisCuotasComponent implements OnInit {
  private readonly api = `${environment.apiUrl}/mis-cuotas`;
  readonly metodos = METODOS_PAGO;
  readonly estadoMes = ESTADO_MES;
  readonly estadoPago = ESTADO_PAGO;
  readonly mesTexto = mesTexto;
  readonly metodoTexto = metodoTexto;
  readonly mesesLargo = MESES_LARGO;
  readonly mesesCortos = MESES;

  capitulos = signal<CapituloAso[]>([]);
  idCapitulo = signal<number | null>(null);
  estado = signal<EstadoCuenta | null>(null);
  cargando = signal(false);
  error = signal('');
  exito = signal('');
  anio = signal(new Date().getFullYear());

  // Filtros por columna del historial
  fFecha = signal('');
  fMetodo = signal('');
  fEstado = signal('');
  fReferencia = signal('');

  // Panel de pago
  panelPago = signal(false);
  monto = signal<number | null>(null);
  metodo = signal('transferencia');
  fechaPago = signal(new Date().toISOString().slice(0, 10));
  referencia = signal('');
  observaciones = signal('');
  comprobante = signal<string | null>(null);
  comprobanteNombre = signal('');
  adjunto = computed<Adjunto | null>(() => (this.comprobante() ? { dataUrl: this.comprobante()!, nombre: this.comprobanteNombre() || 'Comprobante' } : null));
  fijarAdjunto(a: Adjunto | null): void {
    this.comprobante.set(a?.dataUrl ?? null);
    this.comprobanteNombre.set(a?.nombre ?? '');
  }
  enviando = signal(false);
  errorPago = signal('');
  vistaPrevia = signal<{ aplicado: { anio: number; mes: number; monto: number }[]; a_favor: number; deuda_despues: number } | null>(null);
  private temporizador: any = null;
  hoy = new Date().toISOString().slice(0, 10);

  aniosDisponibles = computed(() => [...new Set((this.estado()?.meses || []).map(m => m.anio))]);
  mesesDelAnio = computed(() => (this.estado()?.meses || []).filter(m => m.anio === this.anio()));
  capituloActual = computed(() => this.capitulos().find(c => c.id_capitulo === this.idCapitulo()) || null);

  pagosFiltrados = computed(() => {
    const f = this.fFecha(), m = this.fMetodo(), e = this.fEstado(), r = this.fReferencia().toLowerCase().trim();
    return (this.estado()?.pagos_detalle || []).filter(p =>
      (!f || p.fecha_pago.includes(f)) && (!m || p.metodo === m) && (!e || p.estado === e) &&
      (!r || (p.referencia || '').toLowerCase().includes(r))
    );
  });

  ngOnInit(): void {
    this.cargarCapitulos();
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.panelPago()) this.cerrarPago();
    else if (this.mesDetalle()) this.mesDetalle.set(null);
  }

  // ---------- Detalle de un mes ----------
  mesDetalle = signal<MesCuota | null>(null);

  /** Pagos que cubrieron el mes, con el monto aplicado de cada uno. */
  pagosDelMes = computed(() => {
    const m = this.mesDetalle();
    const pagos = this.estado()?.pagos_detalle || [];
    return (m?.aplicaciones || []).map(a => ({
      aplicado: a.monto,
      pago: pagos.find(p => String(p.id_pago) === String(a.id_pago)) || null
    }));
  });

  verMes(m: MesCuota): void {
    this.mesDetalle.set(m);
  }

  /** Carga inicial en una sola petición: el estado de cuenta trae también los capítulos. */
  private async cargarCapitulos(): Promise<void> {
    this.cargando.set(true);
    try {
      const res = await fetch(`${this.api}/estado`, { headers: authHeaders(), cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo cargar el estado de cuenta.');
      this.capitulos.set(Array.isArray(data?.capitulos) ? data.capitulos : []);
      if (this.capitulos().length && data?.id_capitulo) {
        this.idCapitulo.set(Number(data.id_capitulo));
        this.estado.set(data);
        const anios = this.aniosDisponibles();
        if (!anios.includes(this.anio())) this.anio.set(anios.includes(new Date().getFullYear()) ? new Date().getFullYear() : anios[0]);
      }
    } catch (e: any) {
      this.error.set(e.message || 'Error de conexión.');
    } finally {
      this.cargando.set(false);
    }
  }

  async cambiarCapitulo(id: number): Promise<void> {
    this.idCapitulo.set(Number(id));
    await this.cargar();
  }

  async cargar(): Promise<void> {
    const id = this.idCapitulo();
    if (!id) return;
    this.cargando.set(true);
    this.error.set('');
    try {
      const res = await fetch(`${this.api}/estado?capitulo=${id}`, { headers: authHeaders(), cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo cargar el estado de cuenta.');
      this.estado.set(data);
      const anios = this.aniosDisponibles();
      if (!anios.includes(this.anio())) this.anio.set(anios.includes(new Date().getFullYear()) ? new Date().getFullYear() : anios[0]);
    } catch (e: any) {
      this.error.set(e.message || 'Error de conexión.');
    } finally {
      this.cargando.set(false);
    }
  }

  estadoMesInfo(m: MesCuota) {
    return this.estadoMes[m.estado] || { t: m.estado, c: 'futuro' };
  }

  porcentaje(m: MesCuota): number {
    return m.total > 0 ? Math.min(100, Math.round((m.pagado / m.total) * 100)) : 0;
  }

  // ---------- Pago ----------

  async descargarRecibo(p: PagoCuota): Promise<void> {
    try {
      if (p.tiene_recibo) {
        const res = await fetch(`${this.api}/pagos/${p.id_pago}/recibo`, { headers: authHeaders(), cache: 'no-store' });
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error(data?.message || 'No se pudo obtener el recibo.');
        verDataUrlPdf(data.recibo, `Recibo-${numeroRecibo(p.id_pago)}.pdf`);
      } else {
        await verReciboPago(datosRecibo(p));
      }
    }
    catch (e: any) { this.error.set(e?.message || 'No se pudo generar el recibo.'); }
  }

  abrirPago(monto?: number): void {
    if (!this.estado()?.puede_reportar) return;
    this.monto.set(monto ?? this.estado()?.opciones?.[0]?.monto ?? this.estado()?.config?.monto_mensual ?? null);
    this.metodo.set('transferencia');
    this.fechaPago.set(this.hoy);
    this.referencia.set('');
    this.observaciones.set('');
    this.comprobante.set(null);
    this.comprobanteNombre.set('');
    this.errorPago.set('');
    this.exito.set('');
    this.panelPago.set(true);
    this.simular();
  }

  /** Pagar un mes concreto: monto necesario para cubrirlo (incluye los anteriores pendientes). */
  pagarHasta(m: MesCuota): void {
    const meses = this.estado()?.meses || [];
    const hasta = meses.indexOf(m);
    const monto = meses.slice(0, hasta + 1).reduce((s, x) => s + x.saldo, 0);
    if (monto > 0) this.abrirPago(Math.round(monto * 100) / 100);
  }

  cerrarPago(): void {
    if (this.enviando()) return;
    this.panelPago.set(false);
  }

  cambiarMonto(v: number | null): void {
    this.monto.set(v);
    clearTimeout(this.temporizador);
    this.temporizador = setTimeout(() => this.simular(), 300);
  }

  private async simular(): Promise<void> {
    const monto = Number(this.monto());
    if (!monto || monto <= 0) { this.vistaPrevia.set(null); return; }
    try {
      const res = await fetch(`${this.api}/simular`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ id_capitulo: this.idCapitulo(), monto })
      });
      const data = await res.json().catch(() => null);
      if (res.ok && Number(this.monto()) === monto) this.vistaPrevia.set(data);
    } catch { /* la vista previa es opcional */ }
  }

  async elegirArchivo(ev: Event): Promise<void> {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    try {
      this.comprobante.set(await leerArchivo(file));
      this.comprobanteNombre.set(file.name);
      this.errorPago.set('');
    } catch (e: any) {
      this.comprobante.set(null);
      this.comprobanteNombre.set('');
      this.errorPago.set(e.message);
    }
    input.value = '';
  }

  requiereComprobante = computed(() => this.metodo() !== 'efectivo');

  async enviarPago(): Promise<void> {
    const monto = Number(this.monto());
    if (!monto || monto <= 0) { this.errorPago.set('Indique el monto pagado.'); return; }
    if (this.requiereComprobante() && !this.comprobante() && !this.referencia().trim()) {
      this.errorPago.set('Adjunte el comprobante o indique el número de referencia.');
      return;
    }
    this.enviando.set(true);
    this.errorPago.set('');
    try {
      const res = await fetch(`${this.api}/pagos`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          id_capitulo: this.idCapitulo(),
          monto,
          metodo: this.metodo(),
          fecha_pago: this.fechaPago(),
          referencia: this.referencia(),
          observaciones: this.observaciones(),
          comprobante: this.comprobante()
        })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo reportar el pago.');
      this.enviando.set(false);
      this.panelPago.set(false);
      this.exito.set(data?.message || 'Pago reportado.');
      await this.cargar();
    } catch (e: any) {
      this.errorPago.set(e.message || 'Error de conexión.');
      this.enviando.set(false);
    }
  }

  async anular(p: PagoCuota): Promise<void> {
    if (!await confirmar(`¿Anular el pago de ${p.monto.toFixed(2)} del ${p.fecha_pago}?`)) return;
    try {
      const res = await fetch(`${this.api}/pagos/${p.id_pago}/anular`, { method: 'PUT', headers: authHeaders() });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo anular.');
      this.exito.set('Pago anulado.');
      await this.cargar();
    } catch (e: any) {
      this.error.set(e.message || 'Error de conexión.');
    }
  }

  async verComprobante(p: PagoCuota): Promise<void> {
    try {
      const res = await fetch(`${this.api}/pagos/${p.id_pago}/comprobante`, { headers: authHeaders() });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo abrir el comprobante.');
      abrirComprobante(data.comprobante);
    } catch (e: any) {
      this.error.set(e.message || 'Error de conexión.');
    }
  }

  limpiarFiltros(): void {
    this.fFecha.set(''); this.fMetodo.set(''); this.fEstado.set(''); this.fReferencia.set('');
  }

  aplicacionTexto(p: PagoCuota): string {
    const a = p.aplicacion;
    if (!a || !a.aplicado.length) return a?.a_favor ? `Saldo a favor ${a.a_favor.toFixed(2)}` : '';
    const partes = a.aplicado.map(x => `${mesTexto(x.anio, x.mes)}${x.monto ? ' ' + x.monto.toFixed(2) : ''}`);
    return partes.join(', ') + (a.a_favor ? ` · a favor ${a.a_favor.toFixed(2)}` : '');
  }
}
